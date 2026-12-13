# Ingreso con Google (#129)

Finperz permite entrar con Google además de correo y contraseña, **manteniendo obligatorio el segundo factor (TOTP)** antes de ver o tocar cualquier dato (G5 y G7).

- El alta con Google respeta el interruptor «registro solo por invitación» ([`docs/operacion/registro.md`](registro.md)): mientras esté prendido, una cuenta nueva con Google solo pasa si tiene una invitación pendiente o un alta autorizada.
- El ingreso con Google tiene su **propio interruptor**, apagado por defecto. Mientras esté apagado, el botón «Ingresar con Google» en `/entrar` aparece desactivado con la leyenda «Próximamente», la acción de servidor no inicia OAuth y la ruta de vuelta `/acceso/google` rechaza sin dejar cookie de sesión.
- Al volver de Google, `/acceso/google` redirige **siempre** a `/segundo-factor` (ignora cualquier parámetro `next` o `redirect`). Sin verificar TOTP (`aal2`), el motor rechaza cualquier operación.

## Qué configurar (solo nombres de ajustes, sin valores)

### Google Cloud Console
- **APIs y servicios → Pantalla de consentimiento de OAuth:**
  - Tipo de usuario, nombre de la app, correo de asistencia y dominios autorizados.
  - Alcances: `openid`, `email`, `profile`.
  - Estado de publicación.
- **APIs y servicios → Credenciales → Crear ID de cliente de OAuth** (tipo «Aplicación web»):
  - **Orígenes de JavaScript autorizados.**
  - **URI de redireccionamiento autorizados:** la *Callback URL* que muestra Supabase en el proveedor Google.
  - Del cliente creado salen el **Client ID** y el **Client Secret**. El secreto va solo en Supabase; nunca en el repositorio, en el chat ni en issues.

### Supabase (panel del proyecto)
- **Authentication → Sign In / Providers → Google:** activar el proveedor, cargar *Client ID* y *Client Secret*, y copiar la *Callback URL* para cargarla en Google Cloud Console.
  - **Mientras el interruptor de la app esté apagado, dejar este proveedor apagado también** para evitar que alguien inicie OAuth directo contra Supabase.
- **Authentication → URL Configuration:**
  - *Site URL* y *Redirect URLs*, incluyendo la ruta exacta de vuelta (`/acceso/google`) del dominio de Vercel, sin comodines en producción.
- **Authentication → Multi-Factor:** TOTP habilitado (sin cambios).
- **Authentication → Sign In / Providers → Email:** confirmación de correo habilitada (sin cambios).

### Vercel (Settings → Environment Variables)
| Variable | Propósito | Valor por defecto |
| --- | --- | --- |
| `FINPERZ_INGRESO_GOOGLE` | Interruptor del ingreso con Google. Solo `true` lo prende; si falta o tiene otro valor queda apagado. | Apagado |
| `FINPERZ_APP_URL` | URL base pública de la app web (origen `https://…`) desde la que el servidor arma `redirectTo` (`/acceso/google`), sin leer el encabezado `Host`. | Sin valor (requerida cuando `FINPERZ_INGRESO_GOOGLE=true`) |

### Desarrollo local (`supabase/config.jsonc`)
El bloque `auth.external.google` en `supabase/config.jsonc` queda desactivado por defecto (`enabled: false`) y toma `FINPERZ_GOOGLE_CLIENT_ID` y `FINPERZ_GOOGLE_CLIENT_SECRET` por `env(...)`, con `http://127.0.0.1:3000/acceso/google` en `auth.additional_redirect_urls`. Las pruebas locales y de CI no necesitan credenciales de Google ni salen a red.
