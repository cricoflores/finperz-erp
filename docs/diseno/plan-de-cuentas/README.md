# Maqueta · Plan de cuentas

Etapa 1 de la ficha [#294](https://github.com/cricoflores/finperz-erp/issues/294): pantalla para ver, renombrar, desactivar y agregar cuentas. Es solo una maqueta estática: no toca `apps/`, `packages/`, la base, las migraciones ni el CI.

**Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes (`fuentes/`) son locales. Arranca en el Inicio con el menú real; se entra por **Contabilidad y reportes › Plan de cuentas**. Arriba está el recorrido con todos los estados y el botón redondo del encabezado cambia claro/oscuro. Para abrir directo un estado en oscuro: `index.html?tema=oscuro#arbol`. La maqueta no lee archivos ni guarda nada.

## Cómo se cambia de estado

- Con los botones del **Recorrido**, arriba de todo, o cambiando el hash de la dirección: `#inicio`, `#arbol`, `#buscar`, `#detalle`, `#mayor`, `#renombrar`, `#desactivar`, `#desactivar-no`, `#agregar`, `#solo-lectura` y `#celular`.
- Con el **menú lateral**: Inicio y Plan de cuentas llevan a sus pantallas; el resto de los ítems muestra una nota de que abren la pantalla de siempre. En «8 · Celular» o achicando la ventana a 390 px, el menú se abre con **Menú**.
- Dentro de la maqueta también se puede navegar: buscar, marcar «Ver desactivadas», plegar rubros, abrir el detalle de una cuenta, ir al Libro mayor de referencia, guardar un nombre, confirmar una desactivación o crear una cuenta. Los cambios quedan solo en memoria; al recargar se vuelve al estado inicial.

## Los estados

| # | Enlace | Cómo se llega | Qué muestra |
|---|---|---|---|
| Inicio | `#inicio` | Abrir `index.html` | Inicio de Café Ejemplo con el menú lateral real y **Contabilidad y reportes › Plan de cuentas** ya en su lugar. |
| 1 | `#arbol` | Menú › Plan de cuentas | Árbol completo por rubro (Activo, Pasivo, Patrimonio neto, Ingresos y Egresos) con código, nombre, marcas «Propia» / «Inactiva» y el renglón del Resultado en las cuentas de ingreso y gasto. Los rubros y subrubros se pliegan; «+ Agregar cuenta» aparece en los rubros que admiten cuentas. |
| 2 | `#buscar` | Escribir en Buscar o marcar «Ver desactivadas» | Búsqueda por nombre o código (sin distinguir mayúsculas ni tildes) y filtro de desactivadas. El estado abre con «iva» y el filtro puesto: 6 cuentas, 5 inactivas. |
| 3 | `#detalle` | Tocar una cuenta en el árbol | Detalle de **5.3.01 Alquiler**: código, tipo, rubro de arriba, renglón del Resultado (heredado en cuentas propias), moneda y origen, con el enlace **Ver movimientos en el Libro mayor**. |
| 3b | `#mayor` | Enlace del detalle | Referencia de la pantalla que ya existe (Libro mayor filtrado por la cuenta), con una fila inventada. |
| 4 | `#renombrar` | Botón «Renombrar» del detalle | Diálogo para cambiar el nombre de **5.3.02 Energía eléctrica**. Acepta de 1 a 120 caracteres; el código y los movimientos no cambian. |
| 5 | `#desactivar` | Botón «Desactivar cuenta» del detalle de una cuenta propia | Confirmación para desactivar **5.3.50 Alquiler de depósito**. Avisa que no se puede reactivar desde la app. |
| 5b | `#desactivar-no` | Botón «Desactivar cuenta» del detalle de **5.3.01 Alquiler** | No se puede desactivar: el motivo en palabras simples (tiene saldo de $ 150.000,00). También se bloquea si la cuenta se usa en el mapa de cobro. |
| 6 | `#agregar` | «+ Agregar cuenta» de **5.3 Gastos de funcionamiento** | Diálogo de alta desde el rubro: nombre, moneda, código nuevo asignado por el sistema (5.3.51) y renglón heredado de 5.3 (Administrativos). No se elige el renglón. |
| 7 | `#solo-lectura` | Abrir sin ser dueño | Vista de quien no es dueño: puede ver, buscar y entrar al Libro mayor; no tiene botones de renombrar, desactivar ni agregar. El menú oculta «Nueva cuenta» y «Personalizar menú». |
| 8 | `#celular` | Achicar la ventana a 390 px | La misma pantalla en celular: menú con botón, herramientas apiladas y cuentas en filas legibles sin desplazamiento horizontal. |

## Datos

- **Café Ejemplo** es un negocio inventado. Los importes, movimientos, saldos y nombres de ejemplo son inventados.
- El árbol usa los códigos, nombres, rubros y renglones reales del plan base de negocio vigente (migraciones del plan por rubros y ampliación de la ficha #241). No hay cuentas de plan base inventadas.
- Las cinco cuentas de IVA figuran inactivas como en un libro monotributista.
- Las cuentas propias son inventadas y llevan la marca **Propia**: `4.1.50 Talleres y cursos` y `5.3.50 Alquiler de depósito`. Al crear una cuenta en la maqueta se le asigna el siguiente código libre.
- La versión del plan que se ve en un libro real depende de las cuentas que ese libro tenga creadas; acá se muestra el plan base completo para revisar el diseño.

## Lo que el motor permite hoy (dibujado en la maqueta)

- **Crear cuenta** (`crear_cuenta`): solo la persona dueña. Se crea bajo una cuenta activa que admita subcuentas; el código y el renglón del Resultado los pone el sistema (el renglón se hereda de la cuenta de arriba). Rechaza si la cuenta de arriba está desactivada, si tiene saldo y es imputable, si no admite subcuentas, o si el rubro es de los que se crean desde **Configuración › Nueva cuenta** por tipo (bancos, billeteras, clientes). Nombre de 1 a 120 caracteres y moneda ARS o USD. La maqueta ofrece el alta desde rubros con subcuentas y no en los rubros que exigen tipo.
- **Renombrar cuenta** (`renombrar_cuenta`): solo la persona dueña; vale para cuentas del plan base y propias, activas o inactivas. Nombre de 1 a 120 caracteres; el código y los movimientos no cambian. En una cuenta del plan base queda guardado el nombre original.
- **Desactivar cuenta** (`desactivar_cuenta`): solo la persona dueña. La cuenta queda inactiva y se conserva su historial. No se puede si tiene saldo distinto de cero en pesos o en su moneda de origen, ni si está usada en el mapa de cobro. Hoy no existe una acción para reactivarla.
- **Solo lectura**: quien no es dueño puede ver y consultar; las acciones de crear, renombrar y desactivar quedan reservadas a la persona dueña.

## Preguntas para Cristian

1. **Reactivar:** hoy una cuenta desactivada no se puede volver a activar desde la app. ¿Queremos agregar «Reactivar» o alcanza con crear una cuenta nueva?
2. **Cuentas mínimas:** `docs/vision/fase-2.md` dice que las mínimas de los recorridos no se desactivan, pero hoy el motor deja desactivar cualquier cuenta del plan base si está en cero y fuera del mapa de cobro. ¿Bloqueamos esas cuentas y mostramos el motivo?
3. **Renombrar las mínimas:** hoy cualquier cuenta del plan base se puede renombrar. ¿También dejamos libres las mínimas o las protegemos?
4. **Alta desde el rubro:** la maqueta ofrece «+ Agregar cuenta» en los rubros comunes. En bancos, billeteras y clientes el motor pide el alta por tipo desde Configuración › Nueva cuenta; en socios y retiros pide datos adicionales. ¿Está bien dejar esos casos fuera del árbol?

## Capturas

En `capturas/` están los estados a 1280 px y 390 px en claro, y una selección en oscuro. Las fuentes son de licencia OFL 1.1 (ver `fuentes/LEEME.txt`).
