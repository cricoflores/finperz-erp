# Spike · Laravel Rust 0.4.0 (beta)
**Fecha:** 21/12/2026 · **Alcance:** prueba de evaluación, no cambia el stack ni toca el producto.
**Datos:** exclusivamente inventados (Café Ejemplo, Caja Ejemplo, C-0001, etc.).

## Entorno y versión
- `laravel-rust 0.4.0` (crate publicado el 29/11/2026, Cargo.lock generado por `cargo fetch`).
- `rustc 1.100.1 (20ddd0171 2026-11-25)` / `cargo 1.100.1 (3acc79c0b 2026-11-05)`, imagen `rust:latest`.
- Node `v24.22.3`; Next.js `16.4.6` (mismas versiones que `apps/web`); `postgres` 4.2.0; k6 `v1.4.2`.
- PostgreSQL local de Supabase CLI en `localhost:54322`, base `laravel_spike`, misma máquina para todo.
- Equipo: Linux aarch64, 4 vCPU, 23 GiB de RAM. La app se compiló en Docker porque el host no tiene compilador C; el binario release se ejecutó en el host, igual que Next.

## 1. Arranque
La CLI oficial Laravel 0.5.5 (`laravel new app --rust`) descargó el esqueleto Inertia/React/Node y generó `APP_KEY`; para este spike se recortó a API mínima (sin frontend, sin Redis/SQS). El `.env` con `DATABASE_URL` y `APP_KEY` local no se versiona.

Comandos usados (desde `spikes/laravel-rust/app`, con Rust 1.99+):

```sh
cargo build --release
./target/release/app migrate
./target/release/app serve
curl -sS -D - http://localhost:8000/api/cuentas
```

Migración: `0001_01_01_000000_create_cuentas_table` (1 migration ran). Primera respuesta HTTP real:

```text
HTTP/1.1 200 OK
content-type: application/json
content-length: 74785

[{"id":1,"codigo":"C-0001","nombre":"Banco Ejemplo 1","tipo":"banco"}, ...]
```

## 2. CRUD mínimo (`cuenta`: código, nombre, tipo)
Tabla `cuentas` en Postgres: `id`, `codigo` único (máx. 20, requerido), `nombre` (máx. 120, requerido), `tipo` (`one_of`: caja/banco/inversion). Rutas: `GET/POST /api/cuentas` y `GET/PUT/DELETE /api/cuentas/{cuenta}` con route model binding. La actualización ignora la propia fila en la regla `unique`.

Prueba HTTP real contra el servidor levantado (datos inventados):

```text
POST /api/cuentas   {"codigo":"SPIKE-01","nombre":"Cuenta Spike Ejemplo","tipo":"caja"}   -> 201
GET  /api/cuentas/1001                                                                    -> 200
PUT  /api/cuentas/1001 {"codigo":"SPIKE-01","nombre":"Cuenta Spike Editada","tipo":"banco"} -> 200
POST /api/cuentas   {"codigo":"","nombre":"X","tipo":"cheque"}                            -> 422
DELETE /api/cuentas/1001                                                                  -> 204
GET  /api/cuentas/1001                                                                    -> 404
```

## 3. Prueba automatizada
`tests/cuentas.rs` usa `#[laravel::test]` con base aislada y rollback. Cubre: lista vacía, alta 201, código duplicado 422, campos inválidos 422, orden por código, detalle, edición conservando el propio código, conflicto de código ajeno, baja 204, 404 posterior y lista vacía final. Comando: `cargo test`.

```text
running 1 test
test cuentas_crud_y_validacion ... ok
test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.54s
```

## 4. Medición comparada
Endpoint equivalente: `GET /api/cuentas` devuelve las 1000 cuentas inventadas de la tabla `cuentas` ordenadas por `codigo`; Laravel Rust y Next.js devuelven **el mismo cuerpo byte a byte (74.785 bytes)**. Next usa el mismo Postgres y la misma consulta (`SELECT id::int AS id, codigo, nombre, tipo FROM cuentas ORDER BY codigo`).

Comando completo de k6 (se corrió igual contra `:8000` y `:3001`):

```sh
k6 run -e BASE_URL=http://localhost:8000 -e RATE=1000 -e DURATION=30s -e VUS=100 -e MAX_VUS=500 spikes/laravel-rust/k6/cuentas.js
```

Escenario abierto (constant-arrival-rate) de 1000 rps ofrecidos durante 30 s; 0% de respuestas HTTP fallidas en ambos:

| Framework | rps logrados | p95 | iteraciones descartadas por k6 |
| --- | ---: | ---: | ---: |
| Laravel Rust 0.4.0 (release) | 976,8 rps | 39,18 ms | 378 (12,5/s) |
| Next.js 16.4.6 (producción, Node 24) | 533,8 rps | 555,33 ms | 13.511 (437,3/s) |

Referencia adicional con 200 rps ofrecidos durante 30 s (ambos ≈200,0 rps y 0% de fallas): p95 2,77 ms en Laravel Rust y 4,75 ms en Next.js.

Compilación y tamaño (target release limpio, fuentes ya descargadas; features por defecto + `database-postgres`):

| Medición | Resultado |
| --- | ---: |
| `cargo build --release` en frío (target limpio) | 4m 39s (279 s) |
| Recompilación en caliente tocando un handler | 10,18 s |
| `cargo build --release` sin cambios | 0,26 s |
| `cargo test` en frío (compilación debug + prueba) | 1m 50s + 0,54 s |
| Binario release `target/release/app` (sin strip) | 41.077.392 bytes (39,2 MiB) |
| `next build` de producción (referencia) | 2,3 s |

## 5. Qué falta para que nos sirva
- **Autenticación:** trae guard de sesión, `Authenticatable`, políticas y `RequestGuard` para bearer token; no trae integración con Supabase Auth/JWT. Habría que escribir un guard que valide el JWT de Supabase y mapee usuario/empresa.
- **RLS por sesión de Postgres:** el pool de conexiones se comparte entre requests. `ConnectionConfig::initialize` ejecuta SQL solo al abrir cada conexión física, no por request; no hay hook automático para `SET LOCAL role` / `request.jwt.claims` por pedido. Es factible con transacción + middleware propio, pero hay que construirlo y probarlo (hoy no existe).
- **Multiempresa:** no hay tenancy integrado. Hay políticas, `context` y `db::using_connection` para base por tenant, pero el filtro por `empresa_id`/RLS y la resolución de empresa activa son tarea nuestra.
- **Supabase:** habla Postgres estándar (TLS por URL y `statement_cache_capacity=0` documentado para PgBouncer/Supavisor), así que la base se puede conectar; pero no integra Auth, PostgREST, Storage ni Realtime, y el deploy es un binario propio, no serverless en Vercel. Migraciones y tablas son propias (`migrations`, etc.).
- **Roce con la beta:** la CLI exige compilador C local en el preflight (se sorteó con Docker); el esqueleto asume Inertia/Node/Vite y features Redis/SQS que hubo que recortar; la API puede romper antes de 1.0.

## Veredicto (3 líneas)
Laravel Rust 0.4.0 funciona para un CRUD/API real y, en esta máquina, rinde más que Next.js en el mismo endpoint: ~1,8× más throughput y p95 ~14× menor con 1000 rps ofrecidos.
El costo es un build release de 4m39s y un binario de 41 MB, y hoy faltan auth Supabase, RLS por sesión y multiempresa.
No recomiendo cambiar el stack ahora; sirve como candidato a medir de nuevo si se estabiliza y si aparece un caso donde el throughput justifique adaptar esas piezas.
