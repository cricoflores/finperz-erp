import { Kysely, sql, type Transaction } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import postgres from 'postgres';

import type { Modelo, OpcionesConexionMotor } from '../src';

export { sql };
export type InstanciaPrueba = Kysely<Modelo>;
export type TransaccionInstancia = Transaction<Modelo>;

/** Una instancia de la app con las opciones remotas reales: solo cambian la dirección y TLS, que el Postgres local no tiene. */
export function abrirInstancia(href: string, opciones: OpcionesConexionMotor['opciones']): InstanciaPrueba {
  return new Kysely<Modelo>({
    dialect: new PostgresJSDialect({ postgres: postgres(href, { ...opciones, ssl: false }) }),
  });
}
