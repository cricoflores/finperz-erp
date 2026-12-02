// Corre pg_dump, pg_restore, psql y age sin shell, con argumentos separados.
import { spawn } from 'node:child_process';
import { join } from 'node:path';

export type Ejecutor = (programa: string, argumentos: string[], opciones?: { entorno?: Record<string, string> }) => Promise<string>;

export function rutaPostgres(programa: 'pg_dump' | 'pg_restore' | 'psql') {
  return process.env.FINPERZ_PG_BIN ? join(process.env.FINPERZ_PG_BIN, programa) : programa;
}

export const ejecutar: Ejecutor = (programa, argumentos, opciones = {}) => new Promise((resolver, rechazar) => {
  const proceso = spawn(programa, argumentos, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...opciones.entorno },
  });
  let salida = '';
  let errores = '';
  proceso.stdout.on('data', (dato) => { salida += dato; });
  proceso.stderr.on('data', (dato) => { errores += dato; });
  proceso.on('error', (error) => rechazar(new Error(`No se pudo ejecutar ${programa}: ${error.message}`)));
  proceso.on('close', (codigo) => {
    if (codigo === 0) resolver(salida);
    else rechazar(new Error(`${programa} terminó con código ${codigo}: ${errores.trim().split('\n').slice(-3).join(' | ')}`));
  });
});

// Las URLs de conexión viajan por variables de entorno de libpq, nunca como argumento visible.
export function entornoLibpq(url: string): Record<string, string> {
  const u = new URL(url);
  return {
    PGHOST: decodeURIComponent(u.hostname.replace(/^\[|\]$/g, '')), PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)) || 'postgres',
    PGSSLMODE: u.searchParams.get('sslmode') ?? process.env.PGSSLMODE ?? 'prefer',
  };
}
