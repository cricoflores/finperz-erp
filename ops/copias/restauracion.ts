// Restauración de prueba (D-004): baja la última copia, la descifra, la restaura en una base vacía y
// desechable, corre los controles y compara los saldos de todas las cuentas. Cada problema es un aviso.
import { fileURLToPath } from 'node:url';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres, { type Sql } from 'postgres';

import { archivoCopia, archivoManifiesto, huellaDe, type Manifiesto } from './copia.ts';
import { asientosQueNoCuadran, contarFilas, diferenciasDeSaldos, saldosDeBaseReal, saldosPorCuenta } from './datos.ts';
import type { Destino } from './destino.ts';
import { ejecutar, entornoLibpq, rutaPostgres, type Ejecutor } from './herramientas.ts';

export const chequeos = [
  'huella', 'descifrado', 'restauracion', 'conteos', 'cuadre', 'saldos_copia', 'saldos_base_real',
] as const;
export type Chequeo = (typeof chequeos)[number];
export type Aviso = { chequeo: Chequeo | 'copia'; detalle: string };

const prepararBase = fileURLToPath(new URL('./preparar-base.sql', import.meta.url));

function limitar(lista: string[]) {
  return lista.length > 10 ? [...lista.slice(0, 10), `y ${lista.length - 10} más`] : lista;
}

// Controles sobre una base ya restaurada, contra el manifiesto y, si está, contra la base real en el mismo instante.
export async function verificarRestaurada(opciones: {
  restaurada: Sql; manifiesto: Manifiesto; baseReal?: string; chequeos?: readonly Chequeo[];
}) {
  const activos = new Set(opciones.chequeos ?? chequeos);
  const avisos: Aviso[] = [];
  const avisar = (chequeo: Chequeo, detalles: string[]) => {
    if (activos.has(chequeo)) for (const detalle of limitar(detalles)) avisos.push({ chequeo, detalle });
  };
  const { restaurada, manifiesto } = opciones;

  const conteos = await contarFilas(restaurada);
  avisar('conteos', Object.entries(manifiesto.conteos)
    .filter(([tabla, filas]) => conteos[tabla] !== filas)
    .map(([tabla, filas]) => `${tabla}: la copia tenía ${filas} filas y la restauración ${conteos[tabla] ?? 'no la tiene'}`));
  avisar('cuadre', (await asientosQueNoCuadran(restaurada)).map((id) => `el asiento ${id} no cuadra`));
  const restaurados = await saldosPorCuenta(restaurada);
  avisar('saldos_copia', diferenciasDeSaldos(manifiesto.saldos, restaurados));

  if (activos.has('saldos_base_real')) {
    if (!opciones.baseReal) {
      avisar('saldos_base_real', ['no se configuró la base real para comparar los saldos']);
    } else {
      const real = postgres(opciones.baseReal, { max: 1, onnotice: () => undefined, connect_timeout: 10 });
      try {
        avisar('saldos_base_real', diferenciasDeSaldos(await saldosDeBaseReal(real, manifiesto.instante), restaurados));
      } finally {
        await real.end({ timeout: 5 });
      }
    }
  }
  return avisos;
}

export async function ultimaCopia(destino: Destino) {
  const fechas = (await destino.listar('diarias/'))
    .filter((clave) => clave.endsWith(`/${archivoManifiesto}`)).map((clave) => clave.split('/')[1]).sort();
  return fechas.at(-1);
}

export async function restaurarYVerificar(opciones: {
  destino: Destino; identidad: string; baseVacia: string; baseReal?: string; fecha?: string;
  chequeos?: readonly Chequeo[]; ejecutor?: Ejecutor; antesDeComparar?: (restaurada: Sql) => Promise<void>;
}) {
  const activos = new Set(opciones.chequeos ?? chequeos);
  const ejecutor = opciones.ejecutor ?? ejecutar;
  const avisos: Aviso[] = [];
  // Un paso que impide seguir siempre deja un aviso, aunque su chequeo no esté en la lista.
  const detener = (chequeo: Chequeo, detalle: string) => {
    avisos.push({ chequeo: activos.has(chequeo) ? chequeo : 'copia', detalle });
    return { fecha: opciones.fecha ?? null, ok: false, avisos };
  };

  const fecha = opciones.fecha ?? await ultimaCopia(opciones.destino);
  if (!fecha) {
    avisos.push({ chequeo: 'copia', detalle: 'No hay copias diarias en el destino.' });
    return { fecha: null, ok: false, avisos };
  }
  const carpeta = await mkdtemp(join(tmpdir(), 'finperz-restauracion-'));
  await chmod(carpeta, 0o700);
  try {
    const identidad = join(carpeta, 'identidad.txt');
    await writeFile(identidad, `${opciones.identidad.trim()}\n`, { mode: 0o600 });
    const cifrado = join(carpeta, archivoCopia);
    const dump = join(carpeta, 'finperz.dump');
    const manifiestoCifrado = join(carpeta, archivoManifiesto);
    const manifiestoPlano = join(carpeta, 'manifiesto.json');
    try {
      await opciones.destino.bajar(`diarias/${fecha}/${archivoCopia}`, cifrado);
      await opciones.destino.bajar(`diarias/${fecha}/${archivoManifiesto}`, manifiestoCifrado);
    } catch (error) {
      avisos.push({ chequeo: 'copia', detalle: `No se pudo bajar la copia del ${fecha}: ${(error as Error).message}` });
      return { fecha, ok: false, avisos };
    }

    let manifiesto: Manifiesto;
    try {
      await ejecutor('age', ['--decrypt', '--identity', identidad, '--output', manifiestoPlano, manifiestoCifrado]);
      manifiesto = JSON.parse(await readFile(manifiestoPlano, 'utf8'));
    } catch (error) {
      return { ...detener('descifrado', `No se pudo descifrar el manifiesto del ${fecha}: ${(error as Error).message}`), fecha };
    }

    const huella = await huellaDe(cifrado);
    if (activos.has('huella') && huella !== manifiesto.huella) {
      avisos.push({ chequeo: 'huella', detalle: `La copia del ${fecha} no coincide con su manifiesto: está corrupta o fue reemplazada.` });
      return { fecha, ok: false, avisos };
    }
    try {
      await ejecutor('age', ['--decrypt', '--identity', identidad, '--output', dump, cifrado]);
    } catch (error) {
      return { ...detener('descifrado', `No se pudo descifrar la copia del ${fecha}: ${(error as Error).message}`), fecha };
    }

    const entorno = entornoLibpq(opciones.baseVacia);
    await ejecutor(rutaPostgres('psql'), ['--no-psqlrc', '--quiet', '-v', 'ON_ERROR_STOP=1', '--file', prepararBase], { entorno });
    try {
      await ejecutor(rutaPostgres('pg_restore'), [
        '--exit-on-error', '--no-owner', '--no-privileges', '--single-transaction', '--dbname', entorno.PGDATABASE, dump,
      ], { entorno });
    } catch (error) {
      if (activos.has('restauracion')) {
        avisos.push({ chequeo: 'restauracion', detalle: `La copia del ${fecha} no se pudo restaurar: ${(error as Error).message}` });
        return { fecha, ok: false, avisos };
      }
    }

    const restaurada = postgres(opciones.baseVacia, { max: 1, onnotice: () => undefined, connect_timeout: 10 });
    try {
      await opciones.antesDeComparar?.(restaurada);
      avisos.push(...await verificarRestaurada({ restaurada, manifiesto, baseReal: opciones.baseReal, chequeos: opciones.chequeos }));
    } catch (error) {
      avisos.push({ chequeo: 'copia', detalle: `No se pudieron correr los controles: ${(error as Error).message}` });
    } finally {
      await restaurada.end({ timeout: 5 });
    }
    return { fecha, ok: avisos.length === 0, avisos, cuentas: manifiesto.saldos.length, instante: manifiesto.instante };
  } finally {
    await rm(carpeta, { recursive: true, force: true });
  }
}
