// Qué necesita cada tarea. Sin dependencias, para poder chequearlo antes de instalar nada.
// Si falta algo, la tarea queda inactiva: avisa y termina bien, sin conectarse a ningún lado.
import { appendFileSync } from 'node:fs';

const destinoS3 = [
  'FINPERZ_COPIAS_S3_ENDPOINT', 'FINPERZ_COPIAS_S3_REGION', 'FINPERZ_COPIAS_S3_BUCKET',
  'FINPERZ_COPIAS_S3_ACCESS_KEY_ID', 'FINPERZ_COPIAS_S3_SECRET_ACCESS_KEY',
];

export const secretosPorTarea = {
  copia: ['FINPERZ_COPIAS_DATABASE_URL', 'FINPERZ_COPIAS_AGE_RECIPIENT', ...destinoS3],
  restauracion: ['FINPERZ_COPIAS_DATABASE_URL', 'FINPERZ_COPIAS_AGE_IDENTITY', ...destinoS3],
} as const;

export type Tarea = keyof typeof secretosPorTarea;

export function secretosFaltantes(tarea: Tarea, entorno: Record<string, string | undefined>, destinoLocal = false) {
  return secretosPorTarea[tarea]
    .filter((nombre) => !(destinoLocal && nombre.startsWith('FINPERZ_COPIAS_S3_')))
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
