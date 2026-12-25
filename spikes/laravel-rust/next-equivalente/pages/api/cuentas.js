/* global process */
import postgres from 'postgres';

const sql = postgres(process.env.DATABASE_URL, { max: 10 });

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).end();
  }
  const cuentas = await sql`SELECT id::int AS id, codigo, nombre, tipo FROM cuentas ORDER BY codigo`;
  res.status(200).json(cuentas);
}
