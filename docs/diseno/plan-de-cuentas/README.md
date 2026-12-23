# Maqueta · Plan de cuentas

Etapa 1 de la ficha [#294](https://github.com/cricoflores/finperz-erp/issues/294): pantalla para ver, renombrar, desactivar, reactivar y agregar cuentas. Es solo una maqueta estática: no toca `apps/`, `packages/`, la base, las migraciones ni el CI.

**Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes (`fuentes/`) son locales. Arranca en el Inicio con el menú real; se entra por **Contabilidad y reportes › Plan de cuentas**. Arriba está el recorrido con todos los estados y el botón redondo del encabezado cambia claro/oscuro. Para abrir directo un estado en oscuro: `index.html?tema=oscuro#arbol`. La maqueta no lee archivos ni guarda nada.

## Cómo se cambia de estado

- Con los botones del **Recorrido**, arriba de todo, o cambiando el hash de la dirección: `#inicio`, `#arbol`, `#buscar`, `#detalle`, `#mayor`, `#renombrar`, `#desactivar`, `#desactivar-no`, `#minima`, `#desactivar-activo`, `#protegida-rol`, `#agregar`, `#solo-lectura`, `#celular`, `#reactivar` y `#reactivar-no`.
- Con el **menú lateral**: Inicio, Libro mayor, Plan de cuentas y el resto de los ítems que ya existen en la app; lo que no está en la maqueta avisa que abre la pantalla de siempre. En «8 · Celular» o achicando la ventana a 390 px, el menú se abre con **Menú**.
- Dentro de la maqueta también se puede navegar: buscar, marcar «Ver desactivadas», plegar rubros, abrir el detalle de una cuenta, ir al Libro mayor de referencia, guardar un nombre, confirmar una desactivación, reactivar una cuenta o crear una cuenta. Los cambios quedan solo en memoria; al recargar se vuelve al estado inicial.

## Los estados

| # | Enlace | Cómo se llega | Qué muestra |
|---|---|---|---|
| Inicio | `#inicio` | Abrir `index.html` | Inicio de Café Ejemplo con el menú lateral real y **Contabilidad y reportes › Plan de cuentas** ya en su lugar. |
| 1 | `#arbol` | Menú › Plan de cuentas | Árbol completo por rubro (Activo, Pasivo, Patrimonio neto, Ingresos y Egresos) con código, nombre, marcas «Propia» / «Inactiva» y el renglón del Resultado en las cuentas de ingreso y gasto. Los rubros y subrubros se pliegan; «+ Agregar cuenta» aparece en los rubros que admiten cuentas. |
| 2 | `#buscar` | Escribir en Buscar o marcar «Ver desactivadas» | Búsqueda por nombre o código (sin distinguir mayúsculas ni tildes) y filtro de desactivadas. El estado abre con «iva» y el filtro puesto: 6 cuentas, 5 inactivas. |
| 3 | `#detalle` | Tocar una cuenta en el árbol | Detalle de **5.3.01 Alquiler**: código, tipo, rubro de arriba, renglón del Resultado (heredado en cuentas propias), moneda y origen, con el enlace **Ver movimientos en el Libro mayor**. |
| 3b | `#mayor` | Enlace del detalle | Referencia de la pantalla que ya existe (Libro mayor filtrado por la cuenta), con una fila inventada. |
| 4 | `#renombrar` | Botón «Renombrar» del detalle | Diálogo para cambiar el nombre de **5.3.02 Energía eléctrica**. Acepta de 1 a 120 caracteres; el código y los movimientos no cambian. |
| 5 | `#desactivar` | Botón «Desactivar cuenta» del detalle de una cuenta propia | Confirmación para desactivar **5.3.50 Alquiler de depósito**. Aclara que una cuenta desactivada no acepta reversas de asientos viejos hasta reactivarla, y que se puede reactivar después con el mismo código. |
| 5b | `#desactivar-no` | Botón «Desactivar cuenta» del detalle de **5.3.01 Alquiler** | No se puede desactivar todavía: tiene movimientos en noviembre de 2026, que sigue abierto. Se podrá cuando se cierre ese mes, si no queda nada pendiente que la use. Mantiene el botón al Libro mayor. |
| 5c | `#minima` | Abrir el detalle de **1.1.01.01 Efectivo en poder (caja)** | Cuenta protegida de la visión: sin «Renombrar» ni «Desactivar», con la marca «Cuenta protegida» y el motivo general («La app la necesita para funcionar»). |
| 5d | `#desactivar-activo` | Botón «Desactivar cuenta» del detalle de **1.2.05 Depósitos en garantía** | Cuenta de activo sin rol y con saldo inventado: no se puede desactivar y el motivo pide dejarla primero en cero. |
| 5e | `#protegida-rol` | Abrir el detalle de **4.1.01 Ventas de salón** | Cuenta del plan base con rol protegida: conserva «Renombrar», no ofrece «Desactivar» y muestra el motivo general («La app la necesita para funcionar»). |
| 6 | `#agregar` | «+ Agregar cuenta» de **5.3 Gastos de funcionamiento** | Diálogo de alta desde el rubro: nombre, moneda, código estimado (5.3.51, lo confirma el sistema al guardar) y renglón heredado de 5.3 (Administrativos). No se elige el renglón y no se ofrece alta bajo 3.1 ni 3.2. |
| 7 | `#solo-lectura` | Abrir sin ser dueño | Vista de quien no es dueño: puede ver, buscar y entrar al Libro mayor; no tiene botones de renombrar, desactivar, reactivar ni agregar. El menú oculta «Nueva cuenta» y «Personalizar menú». |
| 8 | `#celular` | Achicar la ventana a 390 px | La misma pantalla en celular: menú con botón, herramientas apiladas y cuentas en filas legibles sin desplazamiento horizontal. |
| 9 | `#reactivar` | Botón «Reactivar cuenta» del detalle de una cuenta inactiva | Detalle de **5.3.50 Alquiler de depósito** inactiva con el botón «Reactivar cuenta» (solo dueño) y su diálogo de confirmación. Conserva código, nombre, renglón y rol; al confirmar vuelve a estar activa y se puede elegir en movimientos nuevos. |
| 9b | `#reactivar-no` | Botón «Reactivar cuenta» del detalle de **1.1.05.04 IVA crédito fiscal** | No se puede reactivar: es una cuenta de IVA y la condición fiscal vigente es monotributo. Primero tiene que cambiar la condición fiscal. |

## Datos

- **Café Ejemplo** es un negocio inventado. Los importes, movimientos, saldos y nombres de ejemplo son inventados.
- El árbol usa los códigos, nombres, rubros y renglones reales del plan base de negocio vigente (migraciones del plan por rubros y ampliación de la ficha #241). No hay cuentas de plan base inventadas.
- Las cinco cuentas de IVA figuran inactivas como en un libro monotributista.
- Las cuentas propias son inventadas y llevan la marca **Propia**: `4.1.50 Talleres y cursos` y `5.3.50 Alquiler de depósito`. Al crear una cuenta en la maqueta se le asigna el siguiente código libre.
- Las cuentas protegidas son las que define la ficha [#296](https://github.com/cricoflores/finperz-erp/issues/296): las mínimas de la visión no se renombran ni se desactivan (por ejemplo `1.1.01.01 Efectivo en poder (caja)`), y las demás cuentas del plan base que tienen rol se pueden renombrar pero no desactivar (por ejemplo `4.1.01 Ventas de salón`). La maqueta aplica la regla a todas las cuentas del plan base vigente.
- La versión del plan que se ve en un libro real depende de las cuentas que ese libro tenga creadas; acá se muestra el plan base completo para revisar el diseño.
- La condición fiscal del ejemplo es **monotributo**, por eso las cuentas de IVA figuran inactivas y no se pueden reactivar mientras siga esa condición.

## Lo que permite el motor y lo aprobado para la etapa 2 (dibujado en la maqueta)

- **Crear cuenta** (`crear_cuenta`): solo la persona dueña. Se crea bajo una cuenta activa que admita subcuentas; el código y el renglón del Resultado los pone el sistema (el renglón se hereda de la cuenta de arriba). Rechaza si la cuenta de arriba está desactivada, si tiene saldo y es imputable, si no admite subcuentas, o si el rubro es de los que se crean desde **Configuración › Nueva cuenta** por tipo (bancos, billeteras, clientes). Nombre de 1 a 120 caracteres y moneda ARS o USD. La maqueta ofrece el alta desde rubros con subcuentas y no en 1.1.05.07, 2.1.06.04, 3.1, 3.1.02 ni 3.2.
- **Renombrar cuenta** (`renombrar_cuenta`): solo la persona dueña; vale para cuentas del plan base y propias, activas o inactivas, salvo las cuentas protegidas de la visión. Las demás cuentas del plan base con rol sí se pueden renombrar. Nombre de 1 a 120 caracteres; el código y los movimientos no cambian. En una cuenta del plan base queda guardado el nombre original.
- **Desactivar cuenta** (`desactivar_cuenta`): solo la persona dueña. La cuenta queda inactiva, conserva su historial y tampoco acepta reversas de asientos viejos mientras esté inactiva. No se puede si está usada en el mapa de cobro o si es una cuenta protegida (las mínimas de la visión o las demás cuentas del plan base con rol). **Regla aprobada por Cristian para la etapa 2:** una cuenta de ingreso o gasto se puede desactivar aunque tenga saldo acumulado, si no tiene movimientos en meses abiertos ni nada pendiente que la use; activo, pasivo y patrimonio siguen exigiendo saldo cero (pesos y moneda de origen). Ejemplos: Alquiler tiene movimientos en noviembre de 2026, que sigue abierto; Depósitos en garantía es activo y tiene saldo, así que pide quedar en cero. Después se puede reactivar con el mismo código.
- **Reactivar cuenta** (aprobado por Cristian para la etapa 2; hoy el motor no tiene la acción): solo la persona dueña y solo cuentas inactivas. Conserva código, nombre, renglón y rol; no toca lo ya asentado. Si el rubro de arriba está inactivo, primero se reactiva ese. Las cuentas de IVA no se pueden reactivar mientras la condición fiscal vigente sea monotributo (el estado 9b muestra el motivo), y las cuentas particulares de socios se reactivan por su flujo. La maqueta ya dibuja el botón, el diálogo, el bloqueo y el resultado.
- **Solo lectura**: quien no es dueño puede ver y consultar; las acciones de crear, renombrar, desactivar y reactivar quedan reservadas a la persona dueña.

## Preguntas para Cristian

1. **Alta desde el rubro:** la maqueta ofrece «+ Agregar cuenta» en los rubros comunes y ya no en 3.1 ni 3.2. En bancos, billeteras y clientes el motor pide el alta por tipo desde Configuración › Nueva cuenta; en socios y retiros pide datos adicionales. ¿Está bien dejar esos casos fuera del árbol?
2. **Reactivar IVA:** la maqueta muestra el bloqueo mientras la condición fiscal es monotributo. ¿Se mantiene así o se permite con un aviso fuerte?

## Capturas

En `capturas/` están todos los estados a 1280 px y 390 px en claro, una selección en oscuro, el resultado de Reactivar, el bloqueo de Reactivar y las cuentas protegidas (la de la visión y la que tiene rol). Las fuentes son de licencia OFL 1.1 (ver `fuentes/LEEME.txt`).
