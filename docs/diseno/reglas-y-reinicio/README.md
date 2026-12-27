# Maqueta · Reglas en la Bandeja y reiniciar la empresa (#458)

- **Para qué:** que Cristian apruebe las pantallas antes de programar. Parte A: al enseñar una regla, ofrecer el cambio a los pendientes que ya están en la Bandeja. Parte B: que el dueño pueda reiniciar su empresa desde Configuración.
- **Cómo verla:** abrí `index.html`. No necesita servidor ni internet. La barra de arriba salta a cada estado; `index.html#N` lo abre directo y `index.html?tema=oscuro#N` lo abre en oscuro.
- **Qué es:** una maqueta estática. No guarda, no reinicia y no toca la app. Los botones sin pantalla propia lo avisan en la nota de arriba.

## Estados

El recorrido arranca en el Inicio (0). Del 1 al 13 llevan el número de la ficha; del 14 al 17 son agregados.

| # | Estado | Qué muestra |
|---|---|---|
| 0 | Inicio | Inicio de Café Ejemplo, con la entrada a la Bandeja y a Configuración. |
| 1 | Enseñar | El panel de hoy con «hielo». El botón confirma solo ese movimiento. |
| 2 | Pregunta | «Hay 12 pendientes que coinciden. ¿Los cambio también?», 4 de muestra con su cuenta de hoy y «Ver los 12». |
| 3 | Resultado | Cambiaron 12, siguen sin confirmar. Quedaron 2 corregidos a mano. |
| 4 | Sin coincidencias | Regla guardada, sin pregunta. |
| 5 | Error | No se cambió ninguno. Probar de nuevo o dejarlos como están. |
| 17 | La Bandeja cambió | Variante del 5: alguien confirmó uno mientras tanto. No se cambió ninguno y se pregunta de nuevo con los 11 que quedan. |
| 14 | Dijo que no | Los 12 quedan como estaban; la regla rige desde la próxima importación. |
| 6 | Entrada | «Reiniciar la empresa», última opción de Configuración. |
| 7 | Qué reiniciar | Solo los movimientos o todo. Nada viene elegido. |
| 8 | Qué sale | Negocio, cantidades, qué pasa en «Mis finanzas» y la pregunta por los archivos de Fudo. |
| 9 | Nombre y clave | Nombre del negocio, contraseña y código. |
| 10 | Con Google | Nombre del negocio, volver a entrar con Google y código. |
| 11 | Clave incorrecta | No se reinició nada. |
| 15 | No se puede | Hay un mes cerrado en «Mis finanzas» o una carga a mano. No se reinició nada y se explica por qué. |
| 12 | Terminado | Salieron los movimientos; cuentas, configuración, reglas y personas con acceso siguen. |
| 16 | Terminado, todo | La empresa empieza de cero y sigue la introducción. |
| 13 | No es dueño | El menú sin «Reiniciar la empresa» (en celular, con el menú abierto). |

## Datos inventados

Café Ejemplo, diciembre de 2026. Hay 23 pendientes: el que enseña la regla, 12 que coinciden, 2 que coinciden pero se corrigieron a mano y 8 que no tienen que ver. Al guardar la regla quedan 22. Los importes y las cantidades también son inventados.

## Cómo quedó resuelto

- Los pendientes que cambian no se confirman solos: los confirma una persona.
- La regla respeta si la plata entra o sale.
- El cambio de pendientes y el reinicio son todo o nada.
- La empresa se archiva y se empieza una nueva, según los comentarios de la ficha. Por eso la pantalla dice que lo cargado «sale de la app» y no se puede recuperar desde ahí; no dice que se eliminó.
- Lo que la empresa anotó en «Mis finanzas» se da vuelta. El resto no cambia.
- El código se pide siempre.

## Para definir

1. **Dónde se habilita:** el Arquitecto recomienda que el reinicio funcione solo en el ambiente de pruebas durante el piloto.
2. **«Solo los movimientos»:** la maqueta conserva cuentas, configuración, reglas y personas con acceso. Falta confirmarlo.
3. **Archivos de Fudo:** con «Todavía no», la maqueta no deja seguir. La alternativa es avisar y dejar seguir.
4. **Saldos iniciales y fecha de inicio del libro:** falta definir si «Solo los movimientos» los conserva. La maqueta no los nombra.
5. **Meses cerrados del negocio:** la maqueta los deja salir y muestra cuántos son. La alternativa es no dejar reiniciar si hay alguno.
6. **Personas con acceso en «Todo»:** falta definir si lo pierden. La maqueta no lo dice.

## Cómo se comprobó

En Chromium, los 18 estados a 1280 y 390 px, en claro y oscuro: sin desborde, un solo título principal, contraste de 4,5:1 o más, campos con etiqueta, botones de 44 px en celular y sin pedidos a internet. También se recorrieron las dos partes con sus errores. No se probó con lector de pantalla ni en un celular real.

## Fuentes

Geist, Geist Mono y Archivo, con licencia SIL Open Font License 1.1. Ver `fuentes/LEEME.txt`.
