# Maqueta: menú con los módulos nuevos e Inicio con más aire

Ficha [#237](https://github.com/cricoflores/finperz-erp/issues/237). Parte del Inicio y el menú reales de la app y del [manual de estilos](../../../.claude/skills/finperz-ui/SKILL.md). Es para mirar y decidir: no toca la app.

**Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet. Al pie, «Ir a un estado» lleva a los estados. El botón redondo de arriba cambia entre claro y oscuro; para un enlace directo en oscuro, poné `?tema=oscuro` antes del `#`.

## Estados

| Estado | Enlace | Cómo se llega a mano |
|---|---|---|
| Inicio con el menú completo (noviembre) | `#inicio` | Es lo primero que abre |
| Inicio con franja horaria y mes cerrado | `#inicio-octubre` | Mes › octubre 2026 › Ver |
| Inicio sin ventas cargadas | `#inicio-sin-ventas` | Mes › diciembre 2026 › Ver |
| Cambio de empresa | `#empresas` | Tocar la empresa, arriba del menú |
| Menú desplegado | `#menu-desplegado` | Abrir Mis productos, Puntos de venta e Inteligencia artificial |
| Personalizar menú | `#personalizar` | Configuración › Personalizar menú |
| Con una entrada oculta | `#personalizar-oculto` | «Ocultar» en Cheques de terceros |
| Aviso por saldo | `#personalizar-aviso` | «Ocultar» en Plataformas de cobro |
| Aviso por movimientos, sin saldo | `#personalizar-movimientos` | «Ocultar» en Arqueos de caja |
| Prueba de importes largos y resultado negativo | `#inicio-importes-largos` | Solo por enlace |

En el teléfono, el menú se abre con el botón «Menú».

## Qué cambia respecto de la app

- **Sin franja angosta de empresas:** se cambia de empresa solo desde el selector.
- **Ventas** sale de Finanzas y pasa a ser sección propia, con Punto de venta (POS).
- **Productos** es una sección nueva: Mis productos › De reventa y De fabricación propia.
- **Importadores:** Fudo queda dentro de «Puntos de venta», que se despliega. Bancos sigue igual.
- **Conectores** suma «Inteligencia artificial», y dice que todavía no hay ninguna conexión.
- **Agentes** se ve en gris.
- **Personalizar menú** oculta y vuelve a mostrar entradas. Si hay saldo o movimientos, avisa antes. Ocultar no borra nada.
- **Inicio:** dos columnas en lugar de cuatro, Ventas y Resultado más grandes que el resto e importes que no se parten. Un bloque sin datos pasa a ser una línea al final, no una tarjeta vacía.
- **«Salir»** va arriba, al lado del botón de tema.

«Mis finanzas» queda como en la app: hasta 920 px va al final de la página y no tapa nada. En pantallas más anchas flota abajo a la derecha: a 1440 px queda libre; en ventanas angostas (probado a 921 px) tapa parte del borde derecho mientras se baja.

## Decisiones de la maqueta, para confirmar

1. Los grupos arrancan plegados, incluido Mis tenencias (hoy abre desplegado). Fudo queda a un clic más.
2. Inicio, Bandeja, Cierre del mes y Configuración no se pueden ocultar.
3. Lo oculto vale para toda la empresa. Falta decidir si es así o por persona, y quién puede hacerlo.

## Qué queda afuera

- El alcance de POS, Productos, Agentes e Inteligencia artificial: son solo entradas «Próximo».
- La edición de «Personalizar inicio», las demás pantallas y el panel de «Mis finanzas»: al tocarlas, la maqueta avisa que no están.
- «Movimientos desde planilla» (PR #232, sin mergear al hacer esto) no está dibujado.
- Lo oculto no se guarda al recargar.
- El mes se elige de una lista de tres ejemplos; la app usa un campo de mes.

Empresas, importes y movimientos son **inventados**. Las fuentes son de licencia OFL 1.1 (ver `fuentes/LEEME.txt`). Hay capturas en `capturas/`.
