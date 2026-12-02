import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { DestinoS3, firmar } from './s3.ts';

// Casos de la suite oficial de SigV4 (aws4_testsuite, publicada por AWS en botocore, Apache-2.0).
const credenciales = { accesoId: 'AKIDEXAMPLE', secreto: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' };
const vacio = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const casos = [
  ['GET', 'https://example.amazonaws.com/', '5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31'],
  ['GET', 'https://example.amazonaws.com/?Param2=value2&Param1=value1', 'b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500'],
  ['POST', 'https://example.amazonaws.com/?Param1=value1', '28038455d6de14eafc1f9222cf5aa6f1a96197d7deb8263271d420d138af7f11'],
] as const;

test.each(casos)('SigV4 coincide con la suite oficial: %s %s', (metodo, url, firma) => {
  const { autorizacion } = firmar({
    metodo, url: new URL(url), encabezados: {}, hashCuerpo: vacio, region: 'us-east-1', servicio: 'service',
    credenciales, instante: new Date('2015-08-30T12:36:00Z'),
  });
  expect(autorizacion).toBe(`AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=${firma}`);
});

// Servidor S3 de juguete, solo para esta prueba: guarda en memoria y pagina el listado de a dos.
const objetos = new Map<string, Buffer>();
const pedidos: { metodo: string; ruta: string; autorizacion: string; hash: string; hashReal: string }[] = [];
let servidor: ReturnType<typeof createServer>;
let endpoint: string;
let carpeta: string;

function leer(pedido: IncomingMessage) {
  return new Promise<Buffer>((resolver) => {
    const partes: Buffer[] = [];
    pedido.on('data', (parte) => partes.push(parte));
    pedido.on('end', () => resolver(Buffer.concat(partes)));
  });
}

beforeAll(async () => {
  carpeta = await mkdtemp(join(tmpdir(), 'finperz-s3-'));
  servidor = createServer(async (pedido, respuesta) => {
    const url = new URL(pedido.url!, 'http://local');
    const cuerpo = await leer(pedido);
    pedidos.push({
      metodo: pedido.method!, ruta: url.pathname, autorizacion: String(pedido.headers.authorization),
      hash: String(pedido.headers['x-amz-content-sha256']), hashReal: createHash('sha256').update(cuerpo).digest('hex'),
    });
    const [, bucket, ...resto] = url.pathname.split('/');
    const clave = resto.join('/');
    if (bucket !== 'copias-de-prueba') return respuesta.writeHead(404).end('<Error><Code>NoSuchBucket</Code></Error>');
    if (pedido.method === 'PUT') objetos.set(clave, cuerpo);
    else if (pedido.method === 'DELETE') objetos.delete(clave);
    else if (clave) {
      if (!objetos.has(clave)) return respuesta.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
      return respuesta.end(objetos.get(clave));
    } else {
      const todas = [...objetos.keys()].filter((k) => k.startsWith(url.searchParams.get('prefix') ?? '')).sort();
      const desde = Number(url.searchParams.get('continuation-token') ?? 0);
      const pagina = todas.slice(desde, desde + 2);
      const sigue = desde + 2 < todas.length;
      return respuesta.end(`<ListBucketResult>${pagina.map((k) => `<Contents><Key>${k.replaceAll('&', '&amp;')}</Key></Contents>`).join('')}`
        + `<IsTruncated>${sigue}</IsTruncated>${sigue ? `<NextContinuationToken>${desde + 2}</NextContinuationToken>` : ''}</ListBucketResult>`);
    }
    respuesta.end();
  });
  await new Promise<void>((listo) => servidor.listen(0, '127.0.0.1', listo));
  endpoint = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((listo) => servidor.close(listo));
  await rm(carpeta, { recursive: true, force: true });
});

test('el destino S3 sube, lista paginado, baja y borra con pedidos firmados', async () => {
  const destino = new DestinoS3({
    endpoint, region: 'auto', bucket: 'copias-de-prueba', credenciales: { accesoId: 'PRUEBA', secreto: 'secreto-inventado' },
  });
  const archivo = join(carpeta, 'origen.bin');
  await writeFile(archivo, 'contenido inventado & cifrado');
  for (const clave of ['diarias/2026-11-30/a.age', 'diarias/2026-12-01/a.age', 'diarias/2026-12-01/b.age', 'mensuales/2026-12/a.age']) {
    await destino.subir(clave, archivo);
  }
  expect(await destino.listar('diarias/')).toEqual(['diarias/2026-11-30/a.age', 'diarias/2026-12-01/a.age', 'diarias/2026-12-01/b.age']);
  await destino.bajar('diarias/2026-12-01/b.age', join(carpeta, 'bajado.bin'));
  expect(await readFile(join(carpeta, 'bajado.bin'), 'utf8')).toBe('contenido inventado & cifrado');
  await destino.borrar('diarias/2026-11-30/a.age');
  await destino.borrar('diarias/2026-11-30/no-existe.age');
  expect(await destino.listar('')).toHaveLength(3);
  await expect(destino.bajar('diarias/2026-11-30/a.age', join(carpeta, 'x'))).rejects.toThrow('404 NoSuchKey');
  await expect(destino.subir('../fuera', archivo)).rejects.toThrow('Clave de copia inválida');

  expect(pedidos.length).toBeGreaterThan(8);
  for (const { autorizacion, hash, hashReal, ruta } of pedidos) {
    expect(ruta.startsWith('/copias-de-prueba/')).toBe(true);
    expect(autorizacion).toMatch(/^AWS4-HMAC-SHA256 Credential=PRUEBA\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    expect(hash).toBe(hashReal);
  }
});

test('el destino S3 exige https salvo en localhost', () => {
  expect(() => new DestinoS3({ endpoint: 'http://example.com', region: 'auto', bucket: 'b', credenciales: { accesoId: 'a', secreto: 'b' } }))
    .toThrow('https');
});
