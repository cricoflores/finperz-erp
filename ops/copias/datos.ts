// Consultas que describen el contenido contable de una base: qué tablas copiar, cuántas filas tienen,
// los saldos de todas las cuentas y los asientos que no cuadran.
import type { ReservedSql, Sql, TransactionSql } from 'postgres';

type Consulta = Sql | TransactionSql | ReservedSql;

// Esquemas con datos de FINPERZ. Los demás los administra Supabase y se recrean con el proyecto.
export const esquemasCopiados = ['auth', 'public', 'finperz_privado', 'supabase_migrations'] as const;

export type Saldo = { libro_id: string; cuenta: string; debe: string; haber: string; original: string };

export async function esquemasPresentes(sql: Consulta) {
  const filas = await sql<{ nombre: string }[]>`
    select nspname as nombre from pg_catalog.pg_namespace where nspname = any(${[...esquemasCopiados]}::text[]) order by 1`;
  return filas.map(({ nombre }) => nombre);
}

export async function contarFilas(sql: Consulta) {
  const tablas = await sql<{ esquema: string; tabla: string }[]>`
    select n.nspname as esquema, c.relname as tabla
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p') and n.nspname = any(${[...esquemasCopiados]}::text[])
    order by 1, 2`;
  const conteos: Record<string, number> = {};
  for (const { esquema, tabla } of tablas) {
    const [{ filas }] = await sql<{ filas: number }[]>`select count(*)::int as filas from ${sql(esquema)}.${sql(tabla)}`;
    conteos[`${esquema}.${tabla}`] = filas;
  }
  return conteos;
}

// Saldo de cada cuenta con movimientos, en centavos como texto. Con un instante, solo cuentan los
// asientos visibles en esa foto de la base: así se compara la base real con la copia de ese momento.
export async function saldosPorCuenta(sql: Consulta, instante?: string) {
  return [...await sql<Saldo[]>`
    select c.libro_id::text, c.codigo as cuenta, sum(r.debe)::text as debe, sum(r.haber)::text as haber,
      coalesce(sum(case when r.debe > 0 then r.importe_original else -r.importe_original end), 0)::text as original
    from public.renglones r
      join public.asientos a on a.id = r.asiento_id
      join public.cuentas c on c.id = r.cuenta_id
    where ${instante ? sql`pg_catalog.pg_visible_in_snapshot(a.transaccion, ${instante}::pg_catalog.pg_snapshot)` : sql`true`}
    group by c.libro_id, c.codigo
    order by 1, 2`];
}

// En la base real, la restauración no lee tablas: llama a la función que expone solo los saldos
// (migración 20261202010000), con el rol finperz_lectura_saldos.
export async function saldosDeBaseReal(sql: Consulta, instante: string) {
  return [...await sql<Saldo[]>`
    select libro_id, cuenta, debe, haber, original from finperz_privado.saldos_para_restauracion(${instante})`];
}

export async function asientosQueNoCuadran(sql: Consulta) {
  const filas = await sql<{ id: string }[]>`
    select a.id::text from public.asientos a left join public.renglones r on r.asiento_id = a.id
    group by a.id having count(r.id) < 2 or coalesce(sum(r.debe), 0) <> coalesce(sum(r.haber), 0)
    order by 1`;
  return filas.map(({ id }) => id);
}

export function diferenciasDeSaldos(esperados: Saldo[], obtenidos: Saldo[]) {
  const clave = ({ libro_id, cuenta }: Saldo) => `${libro_id} ${cuenta}`;
  const porClave = new Map(obtenidos.map((saldo) => [clave(saldo), saldo]));
  const diferencias: string[] = [];
  for (const esperado of esperados) {
    const obtenido = porClave.get(clave(esperado));
    porClave.delete(clave(esperado));
    if (!obtenido || obtenido.debe !== esperado.debe || obtenido.haber !== esperado.haber || obtenido.original !== esperado.original) {
      diferencias.push(`cuenta ${esperado.cuenta} del libro ${esperado.libro_id}: esperado debe ${esperado.debe} / haber ${esperado.haber}`
        + ` / moneda de origen ${esperado.original}; restaurado ${obtenido ? `${obtenido.debe} / ${obtenido.haber} / ${obtenido.original}` : 'sin movimientos'}`);
    }
  }
  for (const sobrante of porClave.values()) diferencias.push(`cuenta ${sobrante.cuenta} del libro ${sobrante.libro_id}: sobra en la restauración`);
  return diferencias;
}
