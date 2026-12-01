import postgres, { type Sql, type TransactionSql } from 'postgres';

export type TransaccionPrueba = TransactionSql;

export function urlPostgresDePrueba() {
  const url = new URL(process.env.FINPERZ_TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres');
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.search) {
    throw new Error('Las pruebas requieren un Postgres de prueba en la dirección local de loopback.');
  }
  return url;
}

export async function conPostgres<T>(prueba: (cliente: Sql) => Promise<T>) {
  const cliente = postgres(urlPostgresDePrueba().href, { max: 1, connect_timeout: 3 });
  try {
    return await prueba(cliente);
  } finally {
    await cliente.end();
  }
}
