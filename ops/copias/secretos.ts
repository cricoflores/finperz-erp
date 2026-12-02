// Qué necesita cada tarea. Sin dependencias, para poder chequearlo antes de instalar nada.
// Si falta algo, la tarea queda inactiva: avisa y termina bien, sin conectarse a ningún lado.
import { appendFileSync } from 'node:fs';

// Cada tarea tiene su propio juego de secretos, con la credencial mínima:
// - copia: rol con acceso a toda la base, llave S3 de lectura, escritura y borrado, y solo la llave pública de age;
// - restauración: base real para leer saldos, llave S3 de solo lectura y la llave privada de age.
export const prefijoPorTarea = { copia: 'FINPERZ_COPIAS_', restauracion: 'FINPERZ_RESTAURACION_' } as const;
const datosS3 = ['S3_ENDPOINT', 'S3_REGION', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const;

export const secretosPorTarea = {
  copia: ['FINPERZ_COPIAS_DATABASE_URL', 'FINPERZ_COPIAS_AGE_RECIPIENT', ...datosS3.map((dato) => `FINPERZ_COPIAS_${dato}`)],
  restauracion: [
    'FINPERZ_RESTAURACION_DATABASE_URL', 'FINPERZ_RESTAURACION_AGE_IDENTITY', ...datosS3.map((dato) => `FINPERZ_RESTAURACION_${dato}`),
  ],
} as const;

export type Tarea = keyof typeof secretosPorTarea;

// La configuración S3 de una tarea sale solo de su propio prefijo.
export function configuracionS3(tarea: Tarea, entorno: Record<string, string | undefined>) {
  const valor = (dato: (typeof datosS3)[number]) => entorno[`${prefijoPorTarea[tarea]}${dato}`]?.trim() ?? '';
  const faltan = datosS3.filter((dato) => !valor(dato)).map((dato) => `${prefijoPorTarea[tarea]}${dato}`);
  if (faltan.length) throw new Error(`Faltan las variables del bucket: ${faltan.join(', ')}.`);
  return {
    endpoint: valor('S3_ENDPOINT'), region: valor('S3_REGION'), bucket: valor('S3_BUCKET'),
    credenciales: { accesoId: valor('S3_ACCESS_KEY_ID'), secreto: valor('S3_SECRET_ACCESS_KEY') },
  };
}

export function secretosFaltantes(tarea: Tarea, entorno: Record<string, string | undefined>, destinoLocal = false) {
  return secretosPorTarea[tarea]
    .filter((nombre) => !(destinoLocal && nombre.startsWith(`${prefijoPorTarea[tarea]}S3_`)))
    .filter((nombre) => !entorno[nombre]?.trim());
}

export function avisoInactiva(tarea: Tarea, faltan: string[]) {
  return `La tarea de ${tarea === 'copia' ? 'copia diaria' : 'restauración semanal'} está inactiva: faltan los secretos ${faltan.join(', ')}. `
    + 'No se conectó a ninguna base ni destino. Ver docs/operacion/copias.md.';
}

// Uso en GitHub Actions: node ops/copias/secretos.ts copia → deja activo=true|false en GITHUB_OUTPUT.
if (import.meta.url === `file://${process.argv[1]}`) {
  const tarea = process.argv[2] as Tarea;
  if (!(tarea in secretosPorTarea)) throw new Error('Uso: node ops/copias/secretos.ts copia|restauracion');
  const faltan = secretosFaltantes(tarea, process.env);
  if (faltan.length) console.log(`::notice title=Copias inactivas::${avisoInactiva(tarea, faltan)}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `activo=${faltan.length === 0}\n`);
}
