# Conexión a la base (#451)

- `FINPERZ_DATABASE_PUERTO` (opcional, no secreta): `5432` (sesión) o `6543` (transacción) reemplaza el puerto de `FINPERZ_DATABASE_URL`, solo con el pooler de Supabase. Vacía o ausente, vale el de la URL. En local se ignora.
