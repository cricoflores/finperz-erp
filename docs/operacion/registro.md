# Registro solo por invitación (#130)

Durante el piloto, **nadie crea una cuenta nueva de Finperz sin una invitación para su correo**. Vale igual para el alta con contraseña, el enlace de acceso por correo y Google. Lo decidió Cristian (#123).

Las personas que ya tienen cuenta entran igual que siempre. Entrar, renovar la sesión o vincular Google a una cuenta existente no crea una cuenta nueva, así que la regla no las toca.

## Cómo funciona

- La regla vive en la base: un trigger antes de cada alta en `auth.users`. La pantalla no la puede saltear.
- Un alta pasa si se cumple alguna de estas tres condiciones:
  1. El interruptor está **apagado**.
  2. Hay una **invitación pendiente** (todavía no aceptada) para ese correo.
  3. El correo está en la lista de **altas autorizadas** y todavía no se usó.
- El correo se compara en minúsculas y sin espacios al principio ni al final.
- Si no se cumple ninguna, Auth rechaza el alta y no queda ninguna cuenta a medias. La persona ve un error al registrarse. En el registro de la base queda el motivo: «El registro es solo por invitación: este correo no tiene una invitación pendiente.»

## El interruptor

| Qué | Dónde | Valor por defecto |
| --- | --- | --- |
| `registro_solo_invitacion` | `finperz_privado.configuracion_instalacion` (una sola fila) | **Prendido** (`true`) |

Nace prendido en toda base donde se aplica la migración: local, pruebas, CI y piloto.

No tiene pantalla. Solo lo cambia el **operador** con la conexión de administración de la base (el editor SQL de Supabase o una migración). La app, la API, el MCP, el motor y el despachador de correos no lo pueden ver ni cambiar.

Para apagarlo (registro abierto):

```sql
update finperz_privado.configuracion_instalacion set registro_solo_invitacion = false;
```

Para prenderlo de nuevo:

```sql
update finperz_privado.configuracion_instalacion set registro_solo_invitacion = true;
```

Si alguien borra la fila, la regla queda prendida: ante la duda, el registro se cierra.

## Altas autorizadas: la primera dueña

Las invitaciones de hoy son de un profesional sobre un libro que ya existe. Por eso la primera persona dueña del piloto no tiene quién la invite. Para ella, el operador carga su correo en la lista de altas autorizadas (aprobado por Cristian en #123):

```sql
insert into finperz_privado.altas_autorizadas (correo) values ('persona.inventada@ejemplo.test');
```

- El correo va en minúsculas y sin espacios: la tabla rechaza otra forma.
- Cada alta autorizada habilita **una sola cuenta nueva**. Al crearse la cuenta, la fila queda marcada en `usada_en`.
- Para sacar una autorización que no se usó: `delete from finperz_privado.altas_autorizadas where correo = '…';`

Igual que el interruptor, la lista no tiene pantalla. Solo la carga el operador.

## Pruebas

- `tests/garantias/registro-invitacion.test.ts` prueba los tres caminos de alta, con el interruptor prendido y apagado, y los controles negativos.
- Las ayudas de prueba (`tests/garantias/entorno.ts` y `tests/acceso/ayudas.ts`) cargan cada correo inventado como alta autorizada antes de crear la cuenta. Así la suite entera corre con el interruptor prendido.
