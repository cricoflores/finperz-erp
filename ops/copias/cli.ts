// Punto de entrada de las tareas de copias. Uso:
//   node ops/copias/cli.ts copia
//   node ops/copias/cli.ts restauracion [--fecha AAAA-MM-DD]
//   node ops/copias/cli.ts bajar --fecha AAAA-MM-DD --carpeta <dir>
//   node ops/copias/cli.ts verificar --manifiesto <manifiesto.json>   (base restaurada en FINPERZ_RESTAURACION_BASE_RESTAURADA_URL)
// La copia usa solo FINPERZ_COPIAS_*; restaurar, bajar y verificar usan solo FINPERZ_RESTAURACION_*.
// Con --destino-local <dir> se usa una carpeta en lugar del bucket S3 (pruebas y restauración manual).
import { appendFileSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import postgres from 'postgres';

import { archivoCopia, archivoManifiesto, crearCopia } from './copia.ts';
import { DestinoArchivos, type Destino } from './destino.ts';
import { restaurarYVerificar, verificarRestaurada, type Aviso } from './restauracion.ts';
import { DestinoS3 } from './s3.ts';
import { avisoInactiva, configuracionS3, secretosFaltantes, type Tarea } from './secretos.ts';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    'destino-local': { type: 'string' }, fecha: { type: 'string' }, carpeta: { type: 'string' }, manifiesto: { type: 'string' },
  },
});
const orden = positionals[0];
const entorno = process.env;

function destino(tarea: Tarea): Destino {
  if (values['destino-local']) return new DestinoArchivos(values['destino-local']);
  return new DestinoS3(configuracionS3(tarea, entorno));
}

function resumen(texto: string) {
  if (entorno.GITHUB_STEP_SUMMARY) appendFileSync(entorno.GITHUB_STEP_SUMMARY, `${texto}\n`);
}

function informarAvisos(titulo: string, avisos: Aviso[]) {
  for (const { chequeo, detalle } of avisos) console.log(`::error title=${titulo} (${chequeo})::${detalle}`);
  resumen(`## ${titulo}\n\n${avisos.map(({ chequeo, detalle }) => `- **${chequeo}**: ${detalle}`).join('\n')}`);
  process.exitCode = 1;
}

function inactiva(tarea: Tarea) {
  const faltan = secretosFaltantes(tarea, entorno, Boolean(values['destino-local']));
  if (!faltan.length) return false;
  console.log(`::notice title=Copias inactivas::${avisoInactiva(tarea, faltan)}`);
  resumen(`> ${avisoInactiva(tarea, faltan)}`);
  return true;
}

if (orden === 'copia') {
  if (!inactiva('copia')) {
    const resultado = await crearCopia({
      baseUrl: entorno.FINPERZ_COPIAS_DATABASE_URL!, destino: destino('copia'), destinatario: entorno.FINPERZ_COPIAS_AGE_RECIPIENT!,
    });
    console.log(`Copia del ${resultado.fecha} guardada (${resultado.subidas.length} archivos, ${resultado.cuentas} cuentas con saldo). `
      + `Vencidas borradas: ${resultado.borradas.length}.`);
    resumen(`Copia del ${resultado.fecha} guardada y cifrada. Huella ${resultado.huella}.`);
  }
} else if (orden === 'restauracion') {
  if (!inactiva('restauracion')) {
    if (!entorno.FINPERZ_RESTAURACION_BASE_VACIA_URL) throw new Error('Falta FINPERZ_RESTAURACION_BASE_VACIA_URL (la base desechable).');
    const resultado = await restaurarYVerificar({
      destino: destino('restauracion'), identidad: entorno.FINPERZ_RESTAURACION_AGE_IDENTITY!,
      baseVacia: entorno.FINPERZ_RESTAURACION_BASE_VACIA_URL, baseReal: entorno.FINPERZ_RESTAURACION_DATABASE_URL, fecha: values.fecha,
    });
    if (resultado.ok) {
      console.log(`La copia del ${resultado.fecha} se restauró y los saldos de ${resultado.cuentas} cuentas coinciden con la base real.`);
      resumen(`Restauración de prueba de la copia del ${resultado.fecha}: correcta.`);
    } else {
      informarAvisos(`La restauración de prueba de la copia del ${resultado.fecha ?? '(sin copia)'} encontró problemas`, resultado.avisos);
    }
  }
} else if (orden === 'bajar') {
  if (!values.fecha || !values.carpeta) throw new Error('Uso: bajar --fecha AAAA-MM-DD --carpeta <dir>');
  await mkdir(values.carpeta, { recursive: true });
  for (const nombre of [archivoCopia, archivoManifiesto]) await destino('restauracion').bajar(`diarias/${values.fecha}/${nombre}`, join(values.carpeta, nombre));
  console.log(`Copia del ${values.fecha} bajada en ${values.carpeta}.`);
} else if (orden === 'verificar') {
  if (!values.manifiesto || !entorno.FINPERZ_RESTAURACION_BASE_RESTAURADA_URL) {
    throw new Error('Uso: FINPERZ_RESTAURACION_BASE_RESTAURADA_URL=<url> node ops/copias/cli.ts verificar --manifiesto <manifiesto.json>');
  }
  const restaurada = postgres(entorno.FINPERZ_RESTAURACION_BASE_RESTAURADA_URL, { max: 1, onnotice: () => undefined });
  try {
    const manifiesto = JSON.parse(await readFile(values.manifiesto, 'utf8'));
    const avisos = await verificarRestaurada({
      restaurada, manifiesto, baseReal: entorno.FINPERZ_RESTAURACION_DATABASE_URL,
      chequeos: ['conteos', 'cuadre', 'saldos_copia', ...(entorno.FINPERZ_RESTAURACION_DATABASE_URL ? ['saldos_base_real' as const] : [])],
    });
    if (avisos.length) informarAvisos('La base restaurada no coincide con la copia', avisos);
    else console.log(`La base restaurada coincide con la copia del ${manifiesto.fecha}: ${manifiesto.saldos.length} cuentas con los mismos saldos.`);
  } finally {
    await restaurada.end({ timeout: 5 });
  }
} else {
  throw new Error('Uso: node ops/copias/cli.ts copia|restauracion|bajar|verificar');
}
