// Copia diaria (D-004): pg_dump de la base en una foto consistente, cifrado con age y guardado fuera de
// Supabase, con un manifiesto cifrado que lleva la huella del archivo, los conteos y los saldos de esa foto.
import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';

import { contarFilas, esquemasPresentes, saldosPorCuenta, type Saldo } from './datos.ts';
import type { Destino } from './destino.ts';
import { ejecutar, entornoLibpq, rutaPostgres, type Ejecutor } from './herramientas.ts';
import { clavesVencidas, fechaArgentina } from './retencion.ts';

export type Manifiesto = {
  version: 1;
  fecha: string;
  creada_en: string;
  instante: string;
  servidor: string;
  esquemas: string[];
  huella: string;
  bytes: number;
  conteos: Record<string, number>;
  saldos: Saldo[];
};

export const archivoCopia = 'finperz.dump.age';
export const archivoManifiesto = 'manifiesto.json.age';

export async function huellaDe(archivo: string) {
  return createHash('sha256').update(await readFile(archivo)).digest('hex');
}

export function validarDestinatario(destinatario: string) {
  if (!/^age1[0-9a-z]{58,}$/.test(destinatario.trim())) {
    throw new Error('La llave pública de cifrado tiene que ser un destinatario de age (empieza con "age1").');
  }
  return destinatario.trim();
}

export async function crearCopia(opciones: {
  baseUrl: string; destino: Destino; destinatario: string; ahora?: Date; ejecutor?: Ejecutor;
}) {
  const destinatario = validarDestinatario(opciones.destinatario);
  const ejecutor = opciones.ejecutor ?? ejecutar;
  const ahora = opciones.ahora ?? new Date();
  const fecha = fechaArgentina(ahora);
  const carpeta = await mkdtemp(join(tmpdir(), 'finperz-copia-'));
  await chmod(carpeta, 0o700);
  const sql = postgres(opciones.baseUrl, { max: 1, onnotice: () => undefined, connect_timeout: 10 });
  try {
    const dump = join(carpeta, 'finperz.dump');
    const cifrado = join(carpeta, archivoCopia);
    const manifiestoPlano = join(carpeta, 'manifiesto.json');
    const manifiestoCifrado = join(carpeta, archivoManifiesto);

    // La foto exportada hace que pg_dump, los conteos y los saldos vean exactamente los mismos datos.
    const foto = await sql.reserve();
    let manifiesto: Omit<Manifiesto, 'huella' | 'bytes'>;
    try {
      await foto`begin isolation level repeatable read read only`;
      const [{ snapshot, instante, servidor }] = await foto<{ snapshot: string; instante: string; servidor: string }[]>`
        select pg_catalog.pg_export_snapshot() as snapshot, pg_catalog.pg_current_snapshot()::text as instante,
          current_setting('server_version') as servidor`;
      const esquemas = await esquemasPresentes(foto);
      manifiesto = {
        version: 1, fecha, creada_en: ahora.toISOString(), instante, servidor, esquemas,
        conteos: await contarFilas(foto), saldos: await saldosPorCuenta(foto),
      };
      await ejecutor(rutaPostgres('pg_dump'), [
        '--format=custom', '--no-owner', '--no-privileges', `--snapshot=${snapshot}`,
        ...esquemas.flatMap((esquema) => ['--schema', esquema]), '--file', dump,
      ], { entorno: entornoLibpq(opciones.baseUrl) });
      await foto`commit`;
    } finally {
      foto.release();
    }

    await ejecutor('age', ['--encrypt', '--recipient', destinatario, '--output', cifrado, dump]);
    await rm(dump);
    const completo: Manifiesto = { ...manifiesto, huella: await huellaDe(cifrado), bytes: (await stat(cifrado)).size };
    await writeFile(manifiestoPlano, JSON.stringify(completo), { mode: 0o600 });
    await ejecutor('age', ['--encrypt', '--recipient', destinatario, '--output', manifiestoCifrado, manifiestoPlano]);
    await rm(manifiestoPlano);

    const subidas: string[] = [];
    const subir = async (prefijo: string) => {
      for (const [nombre, archivo] of [[archivoCopia, cifrado], [archivoManifiesto, manifiestoCifrado]]) {
        await opciones.destino.subir(`${prefijo}/${nombre}`, archivo);
        subidas.push(`${prefijo}/${nombre}`);
      }
    };
    await subir(`diarias/${fecha}`);
    const mes = fecha.slice(0, 7);
    if ((await opciones.destino.listar(`mensuales/${mes}/`)).length === 0) await subir(`mensuales/${mes}`);

    const vencidas = clavesVencidas(await opciones.destino.listar(''));
    for (const clave of vencidas) await opciones.destino.borrar(clave);
    return { fecha, subidas, borradas: vencidas, huella: completo.huella, cuentas: completo.saldos.length };
  } finally {
    await sql.end({ timeout: 5 });
    await rm(carpeta, { recursive: true, force: true });
  }
}
