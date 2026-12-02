// Cliente mínimo de la API S3 (PutObject, GetObject, ListObjectsV2, DeleteObject) con firma AWS SigV4.
// Sirve para Cloudflare R2 y Backblaze B2 sin agregar dependencias: solo fetch y node:crypto.
import { createHash, createHmac } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

import { validarClave, type Destino } from './destino.ts';

export type CredencialesS3 = Readonly<{ accesoId: string; secreto: string }>;
export type ConfiguracionS3 = Readonly<{
  endpoint: string; region: string; bucket: string; credenciales: CredencialesS3;
}>;

const sha256 = (dato: string | Uint8Array) => createHash('sha256').update(dato).digest('hex');
const hmac = (llave: string | Buffer, dato: string) => createHmac('sha256', llave).update(dato).digest();

// Codificación de URI que pide SigV4: todo menos A-Z a-z 0-9 - _ . ~ (y "/" en la ruta).
export function codificar(texto: string, esRuta = false) {
  const codificado = encodeURIComponent(texto).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return esRuta ? codificado.replaceAll('%2F', '/') : codificado;
}

export function firmar(pedido: {
  metodo: string; url: URL; encabezados: Record<string, string>; hashCuerpo: string;
  region: string; servicio: string; credenciales: CredencialesS3; instante: Date;
}) {
  const fechaHora = pedido.instante.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const fecha = fechaHora.slice(0, 8);
  const encabezados: Record<string, string> = { host: pedido.url.host, 'x-amz-date': fechaHora };
  for (const [nombre, valor] of Object.entries(pedido.encabezados)) encabezados[nombre.toLowerCase()] = valor.trim().replace(/\s+/g, ' ');
  const nombres = Object.keys(encabezados).sort();
  const consulta = [...pedido.url.searchParams.entries()]
    .map(([clave, valor]) => [codificar(clave), codificar(valor)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([clave, valor]) => `${clave}=${valor}`).join('&');
  const canonico = [
    pedido.metodo, codificar(decodeURIComponent(pedido.url.pathname), true), consulta,
    ...nombres.map((nombre) => `${nombre}:${encabezados[nombre]}`), '', nombres.join(';'), pedido.hashCuerpo,
  ].join('\n');
  const alcance = `${fecha}/${pedido.region}/${pedido.servicio}/aws4_request`;
  const aFirmar = ['AWS4-HMAC-SHA256', fechaHora, alcance, sha256(canonico)].join('\n');
  const llaveFecha = hmac(`AWS4${pedido.credenciales.secreto}`, fecha);
  const llave = hmac(hmac(hmac(llaveFecha, pedido.region), pedido.servicio), 'aws4_request');
  const firma = createHmac('sha256', llave).update(aFirmar).digest('hex');
  return {
    encabezados,
    autorizacion: `AWS4-HMAC-SHA256 Credential=${pedido.credenciales.accesoId}/${alcance}, SignedHeaders=${nombres.join(';')}, Signature=${firma}`,
  };
}

function decodificarXml(texto: string) {
  return texto.replace(/&(lt|gt|quot|apos|amp);/g, (_, entidad: string) => (
    { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[entidad]);
}

export class DestinoS3 implements Destino {
  readonly #config: ConfiguracionS3;
  readonly #fetch: typeof fetch;

  constructor(config: ConfiguracionS3, cliente: typeof fetch = fetch) {
    const endpoint = new URL(config.endpoint);
    if (endpoint.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname)) {
      throw new Error('El destino S3 tiene que usar https.');
    }
    this.#config = config;
    this.#fetch = cliente;
  }

  async #pedir(metodo: string, clave: string | null, consulta: Record<string, string> = {}, cuerpo?: Uint8Array) {
    const url = new URL(this.#config.endpoint);
    url.pathname = `${url.pathname.replace(/\/$/, '')}/${this.#config.bucket}${clave === null ? '/' : `/${clave}`}`;
    for (const [nombre, valor] of Object.entries(consulta)) url.searchParams.set(nombre, valor);
    const hashCuerpo = sha256(cuerpo ?? '');
    const { encabezados, autorizacion } = firmar({
      metodo, url, encabezados: { 'x-amz-content-sha256': hashCuerpo }, hashCuerpo,
      region: this.#config.region, servicio: 's3', credenciales: this.#config.credenciales, instante: new Date(),
    });
    // fetch pone Host por su cuenta; el resto de lo firmado viaja tal cual.
    const enviados = Object.fromEntries(Object.entries(encabezados).filter(([nombre]) => nombre !== 'host'));
    const respuesta = await this.#fetch(url, {
      method: metodo, headers: { ...enviados, authorization: autorizacion }, body: cuerpo ? new Uint8Array(cuerpo) : undefined,
      redirect: 'error',
    });
    if (!respuesta.ok && !(metodo === 'DELETE' && respuesta.status === 404)) {
      const detalle = (await respuesta.text()).match(/<Code>([^<]+)<\/Code>/)?.[1] ?? '';
      throw new Error(`El destino S3 respondió ${respuesta.status} ${detalle} a ${metodo} ${clave ?? '(listado)'}.`);
    }
    return respuesta;
  }

  async subir(clave: string, archivo: string) {
    await this.#pedir('PUT', validarClave(clave), {}, await readFile(archivo));
  }

  async bajar(clave: string, archivo: string) {
    const respuesta = await this.#pedir('GET', validarClave(clave));
    await writeFile(archivo, Buffer.from(await respuesta.arrayBuffer()));
  }

  async listar(prefijo: string) {
    const claves: string[] = [];
    let continuacion: string | undefined;
    do {
      const consulta: Record<string, string> = { 'list-type': '2', prefix: prefijo };
      if (continuacion) consulta['continuation-token'] = continuacion;
      const xml = await (await this.#pedir('GET', null, consulta)).text();
      for (const [, clave] of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) claves.push(decodificarXml(clave));
      continuacion = /<IsTruncated>true<\/IsTruncated>/.test(xml)
        ? decodificarXml(xml.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/)?.[1] ?? '') || undefined
        : undefined;
    } while (continuacion);
    return claves.sort();
  }

  async borrar(clave: string) {
    await this.#pedir('DELETE', validarClave(clave));
  }
}
