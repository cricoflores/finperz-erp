import { Client } from 'pg';

export async function conPostgres(prueba: (cliente: Client) => Promise<void>) {
  const url = new URL(process.env.FINPERZ_TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres');
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.search) {
    throw new Error('Las pruebas requieren un Postgres de prueba en la dirección local de loopback.');
  }

  const cliente = new Client({ connectionString: url.href, connectionTimeoutMillis: 3000 });
  try {
    await cliente.connect();
    await prueba(cliente);
  } finally {
    await cliente.end();
  }
}
