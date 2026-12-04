# R0 · Maquetas de la puesta en marcha

- **Para qué:** que Cristian apruebe las pantallas de R0 antes de programar (F2-D2, `docs/vision/fase-2.md`).
- **Aprobado:** Cristian aprobó R0 con la **versión 2 sobria** (04/12/2026). La versión 1 queda como referencia. La programación va en el issue de R0.
- **Dos versiones:** la versión 1 en esta carpeta (`index.html`) y la versión 2 en `v2/` (`v2/index.html`), con los cambios que pidió Cristian. La primera no se tocó.
- **Cómo verlas:** abrir `index.html` en el navegador (descargando la carpeta o desde una vista previa del PR). No necesitan servidor. Las respuestas se guardan solo en ese navegador, así que el mapa y el tablero se arman con lo que se elige. En `index.html` hay un enlace para volver a los datos de ejemplo.
- **Datos:** todos inventados (Café Ejemplo, Ana, Banco Norte, Banco Sur, Billetera Ejemplo). No hay nada de Raus.
- **Diseño:** manual de finperz (skill `finperz-ui`): solo tokens, un botón fuego por pantalla, montos en mono, a la derecha y en formato argentino, claro y oscuro, y voseo.

## El recorrido
1. **Bienvenida** (`01`): qué va a pasar y cuánto tarda (menos de media hora, R0.1). Es la única pantalla con tono editorial, junto con el tablero vacío.
2. **¿Cómo te llamás?** (`02`): pregunta 1 del cuestionario.
3. **¿Llevás tus finanzas personales?** (`03`): si dice que sí, carga bancos, billeteras, cuentas de inversión y tarjetas. Un aviso aclara que en la fase 2 se usan para las tarjetas y la cuenta particular del titular, y que el libro personal llega después.
4. **¿Llevás tu negocio?** (`04`): nombre, punto de venta (Fudo se importa; Cucina, Maxirest u otro se anotan y se carga a mano), bancos, billeteras y por dónde cobra.
5. **Mapa del flujo de cobro** (`05`): un camino por cada forma de cobro (efectivo, tarjetas, QR, transferencias). Cada flecha numerada es un control del cierre y figura a la derecha, con el recorrido en el que se prende (R1 la caja; R2 bancos y billeteras). Con los datos de R0.0 (Fudo, dos bancos, efectivo, tarjeta y QR) salen 7 controles.
6. **Fecha de arranque y apertura** (`06`): fecha, "lo que tenés" y "lo que debés" con su cuenta, y el cuadre en la tarjeta negra. Cubre los criterios:
   - **R0.4:** el préstamo de USD 5.000 se muestra con la cotización y la fuente;
   - **R0.5:** la tarjeta abre con la deuda total, incluidas las 4 cuotas que faltan;
   - **R0.6:** stock inicial de $ 1.200.000 en 1.3.01;
   - **R0.2:** si se separan resultados anteriores y no suman la diferencia, dice por cuánto y de qué lado, y el botón "Abrir el libro" queda bloqueado (el enlace "Mirá qué pasa si no cuadra" lo muestra).
7. **Tablero vacío** (`07`): "todavía no abriste ningún mes. arrancá por el primero.", con el resumen de lo armado y el botón para invitar al contador.

## Versión 2: preguntas nuevas del cuestionario (paso 3, "Tu negocio")
- **Forma y datos fiscales** (criterio del Experto):
  - la forma: persona humana, sociedad de hecho (Sección IV), SAS, SRL, SA, SAU u otra (cooperativa, asociación);
  - razón social y CUIT. El prefijo se valida contra la forma: 20/23/24/27 para personas humanas y 30/33/34 para sociedades. El ejemplo cambia con la forma y, si el prefijo no coincide, no deja seguir;
  - condición en IVA: monotributo con su categoría, que prende el semáforo; responsable inscripto, con el aviso "modelo con IVA todavía no disponible" y sin cuentas inventadas; o exento;
  - Ingresos Brutos: régimen simplificado de Córdoba, contribuyente local o Convenio Multilateral;
  - cierre del ejercicio: fijo el 31/12 para persona humana y elegible para sociedades;
  - el monotributo aparece solo para persona humana: con una sociedad, esa opción se oculta.
- **Socios** (solo para sociedades): nombre, CUIT o CUIL y porcentaje.
  - Mínimo de socios: SAS, SAU y otra, 1; SRL, SA y sociedad de hecho, 2. Si no se cumple, no deja seguir.
  - Los porcentajes tienen que sumar exactamente 100 %; si no, dice cuánto falta o sobra.
  - Cada socio tiene su cuenta de aportes y retiros, fuera del patrimonio.
- **Otras personas que retiran** (solo persona humana): "¿Además de vos, alguien más retira plata del negocio?". No son socios: sus retiros van a la cuenta particular del titular, separados por persona. Si se carga alguien, aparece el aviso "Si comparten el resultado del negocio, consultá con tu contador la figura".
- **Cuentas de uso mixto,** con el criterio del Experto:
  - solo para persona humana, se pregunta qué cuenta, billetera o tarjeta se usa para el negocio y para lo personal;
  - la que se marca entra **entera** al libro del negocio, con todo su saldo, y cada movimiento pasa por la bandeja "¿negocio o personal?";
  - lo personal va a 3.1.02 Cuenta particular del titular, no es venta y no suma al monotributo. Los ingresos personales también pasan por la bandeja y piden motivo;
  - en el mapa, cada cuenta de uso mixto suma un control: "todos sus movimientos clasificados; si queda uno sin clasificar, el mes no cierra". Con los datos de ejemplo salen 8 controles.

## Versión 2: el orden nuevo de Cristian (04/12)
El cuestionario tiene ahora **7 pasos**: Vos, Tus finanzas, Tu negocio, Tu estructura, Tu mapa, Tu stock y Primer día. Los archivos van de `02-vos` a `09-tablero`.

1. **Vos (`02`): nombre y contador.**
   - Del contador se pide **solo el email**, más qué puede hacer (ver todo siempre; confirmar propuestas y aprobar el cierre si lo marcás) y "Sumar otro profesional".
   - **Criterio del Arquitecto:**
     - la pantalla responde **igual** sea o no usuario de finperz, para no revelar qué correos están registrados;
     - si ya es usuario, le llega una **invitación** que él acepta: no tiene acceso automático;
     - el correo sale por una cola aparte, no desde el motor;
     - aprobar el cierre le pide segundo factor;
     - el rol pasa de `contador` a `profesional`, con su especialidad (migración chica);
     - un estudio con varias personas que comparten clientes queda fuera de la v1.
2. **Tus finanzas (`03`):** las cuentas personales y, **antes de los bancos del negocio**, la pregunta "¿Usás alguna cuenta o tarjeta personal también para el negocio?". Se puede agregar una ahí mismo aunque no lleves tus finanzas personales.
3. **Tu negocio (`04`):**
   - **"¿Qué tipo de negocio es?"** Las opciones son gastronomía, comercio, servicios u otro. **Criterio del Experto:** en la v1 alcanza con gastronomía; los demás se anotan, se guarda el dato y se avisa "por ahora el plan modelo es de gastronomía". Servicios no tiene stock.
   - **"¿Cómo está armado tu negocio?"** "A mi nombre" o "Sociedad". La sociedad despliega SAS, SRL, SA, SAU, de hecho u otra, y los socios.
   - **"¿Querés cargar tus datos fiscales ahora?"** Con "Sí" se cargan CUIT, razón social, condición en IVA (con categoría y actividad para el monotributo), Ingresos brutos y cierre. Con "Después" queda pendiente en el tablero.
   - **"Traer de ARCA"** está simulado en la maqueta. **Criterio del Arquitecto:**
     - es factible con el padrón de ARCA (constancia de inscripción), con el certificado de FINPERZ, y no le pide nada al usuario;
     - trae razón social, impuestos y categoría, pero **no Ingresos brutos** ni siempre la forma societaria;
     - el resultado es una propuesta que el usuario confirma;
     - en la v1 queda simulado y la carga es manual. La integración real va en una ficha de la fase 2.
4. **Tu estructura (`05`, pestaña nueva en lugar de "Tu plata"):**
   - **"¿Tenés más de una empresa?"** (aprobado por Cristian, 04/12): con Sí se cargan cuántas y el nombre de cada una, y se elige cuál configurar primero. Cada empresa arma **su propio libro** con este mismo cuestionario, y las demás quedan pendientes en el tablero;
   - locales (sí/no, cuántos y el reparto si hay más de uno);
   - punto de venta (sí/no: Fudo, Cucina, Maxirest u otro), con la oferta del punto de venta de finperz, que llega después;
   - bancos, billeteras y tarjetas del negocio. Las de uso mixto **ya aparecen cargadas**;
   - **"¿Por dónde cobrás?"**: efectivo, transferencia, Mercado Pago (QR y Point), Payway, Getnet y Nave, con "después vemos otros";
   - **"¿Tenés e-commerce?"**: Empretienda, Tiendanube, Wix, Mercado Libre y Shopify. Se anota y llega después;
   - **"¿Tenés delivery?"**: Rappi, PedidosYa, Mercado Pago Delivery y Uber Eats. Glovo queda anotado para después.
5. **Después vienen el mapa (`06`), el stock (`07`) y el primer día con la apertura (`08`).**

**Procesadores de tarjetas (criterio del Experto)**
- **Cuentas:** una "a acreditar" por procesador: 1.2.01.01 Payway, 1.2.01.02 Getnet y 1.2.01.03 Nave. La marca y el tipo de tarjeta van como dimensión.
- **Mercado Pago:** Point queda en 1.2.02, junto con el QR; MP Delivery, en 1.2.05.01.
- **Asiento:** uno por liquidación. El control en la v1 es **por lote y día** contra Fudo; el control por cupón llega después.
- **Descuentos de la liquidación:**
  - arancel y su IVA → 5.3.05;
  - costo financiero de cuotas sin interés y de anticipos → **5.5.04**, una cuenta nueva;
  - promociones que paga el comercio → restan de la venta;
  - retenciones de IIBB → 1.2.04;
  - retenciones de IVA o Ganancias → 1.2.07, con ⚠️ de constancia.
- **Plazos:** son parámetros por procesador, tipo de tarjeta y plan. La antigüedad se controla contra la **fecha de pago esperada**.
- **Cada procesador suma 3 controles al mapa:**
  - lote contra Fudo, día por día;
  - la liquidación cuadra y el arancel no supera el tope;
  - el neto contra el extracto.
- Algunos puntos están marcados **(validar)** con la norma vigente: retención de IIBB a un inscripto en el régimen simplificado de Córdoba, regímenes de IVA y Ganancias, y topes de aranceles.

**Combinaciones probadas:** la de ejemplo; sin finanzas personales, con y sin uso mixto; sin negocio; SRL responsable inscripto; todos los cobros con e-commerce y delivery; dos locales; sin locales, sin punto de venta ni delivery y con los datos fiscales "después"; y el stock "después". En todas, la cantidad de controles del mapa coincide con la del tablero.

## Versión 2: "No" a lo personal, coherencia entre respuestas y stock inicial
- **Si responde "No" a las finanzas personales,** después no aparece nada personal.
  - La pregunta de uso mixto igual está en "Tu negocio": deja agregar ahí mismo la cuenta, billetera o tarjeta personal que usa para el negocio, sin pasar por el paso personal.
  - Las que se marcan o se agregan entran a la apertura (bancos y billeteras en lo que tenés, tarjetas en lo que debés, con la deuda total) y suman un control al mapa.
- **Si responde "No" al negocio:** no hay mapa, stock ni apertura. Cada pantalla lo dice, y el final muestra "Guardamos tus respuestas", porque en esta versión finperz lleva el libro del negocio.
- **La apertura se arma con las respuestas:**
  - caja, cada banco y billetera del negocio (con cuenta nueva desde el segundo);
  - tarjetas y QR a acreditar, según por dónde cobra;
  - el stock;
  - las cuentas de uso mixto.
  - Para sociedades no hay uso mixto.
- **Combinaciones probadas** (personal sí/no × negocio sí/no, persona humana y SRL, stock por detalle, por total y "después"): ninguna quedó incoherente. Con los datos de ejemplo la apertura da Capital $ 1.845.500,00.
- **Stock inicial (paso 5 de 6, "Tu stock"), con el criterio del Experto:**
  - **por detalle:** insumo, unidad (u, kg, g, l, ml), cantidad (hasta 3 decimales, sin negativos) y costo unitario. Cada renglón se redondea al centavo y el total es la suma de los renglones;
  - **por total:** un solo número;
  - **lo cargo después:** la apertura sale con 1.3.01 en cero y el tablero muestra "Falta el stock inicial". El primer mes no cierra. Al cargarlo se genera un asiento complementario de apertura, con la fecha de arranque y contra Capital, nunca contra resultado.
  - **Valuación:** último costo de compra, con IVA incluido. Queda escrita en el libro y se usa en todos los conteos. Lo vencido o roto no entra, y los bienes de uso van a 1.4.01.
  - **Relación con R6:** el total va a 1.3.01 de la apertura. Si se cargó el detalle, ese es el primer inventario de R6, y el detalle tiene que dar el saldo exacto de 1.3.01.
- **Los pasos del cuestionario ahora son 6:** Vos, Tus finanzas, Tu negocio, Tu mapa, Tu stock y Primer día. Los archivos se renumeraron: `06-stock`, `07-primer-dia` y `08-tablero`.

## Versión 2: bancos con logo, profesionales, locales y venta online
El criterio general es que el cuestionario pregunte todo ahora. Lo que no es de Raus en la v1 queda "anotado, llega después", igual que el responsable inscripto.

**Bancos y billeteras con logo**
- En lugar de texto libre hay un buscador con la lista de bancos y billeteras argentinos, más "Otro: …" con texto libre. Funciona con el teclado (flechas, Enter y Escape).
- **Logos:** en la maqueta son placeholders, un círculo neutro con las iniciales.
  - Los logos reales son marcas de terceros: van **fuera del código AGPL** (un paquete de recursos aparte, con su licencia o permiso) y se usan solo de forma **nominativa**, para identificar el banco, sin sugerir patrocinio.
  - Los nombres de la lista son datos de hecho y no son código de terceros.
  - **Validado por el Arquitecto, con tres condiciones:**
    - el paquete va fuera del repositorio AGPL, o en una carpeta excluida explícitamente, con su propio aviso: "marcas de sus titulares, uso solo para identificar, sin licencia AGPL";
    - cada logo entra solo con permiso del titular o siguiendo su manual de marca publicado. Si no, se queda el placeholder con iniciales, que es el valor por defecto;
    - no se modifican ni se ponen junto a la marca finperz de forma que sugiera respaldo.
    - El Arquitecto aclara que no es asesoramiento legal: si se usa a escala, lo tiene que revisar un abogado.

**Profesionales: cómo los nombramos**
- **En la cara del usuario:** "Tu contador", o "Tus profesionales" cuando hay más de uno. La pregunta es "¿Tenés contador o estudio? Invitalo.".
- **Rol genérico en el sistema:** "profesional". Lo que hace puede ser contador, estudio contable, liquidador de sueldos o asesor.
- **Permisos:**
  - ver todo, siempre;
  - confirmar propuestas (asientos que arma finperz y la bandeja), si el titular lo marca;
  - aprobar el cierre del mes, si el titular lo marca. Este es el caso de R0.3: invitado sin aprobar el cierre.
- La invitación sale cuando se abre el libro, y el tablero lo muestra.

**Locales** (criterio del Experto; en la v1 queda anotado y llega después)
- La pregunta es "¿Cuántos locales tenés?". Con más de uno se nombra cada local y se elige cómo repartir los gastos de todos: por ventas (recomendado), en partes iguales o con un % fijo que tiene que sumar 100 %.
- **Diseño futuro:**
  - una dimensión "local" en los renglones, obligatoria en las cuentas de resultado, más un valor "Central / común";
  - una caja por local (1.1.01.01, 1.1.01.02…);
  - el reparto **no genera asientos**: es de gestión, con el estado de resultados por local "antes y después del reparto";
  - el cierre es **único**, con controles por local;
  - el mapa muestra un camino por local.
- **Aviso de monotributo:** si es monotributista y tiene más de 3 locales, se avisa del tope de unidades de explotación (a validar con la norma).
- **Columna "local" (decisión del Arquitecto):** no se reserva ahora.
  - Agregarla después es un cambio de estructura (`add column ... null`) que no reescribe filas ni dispara los triggers de inmutabilidad. Los asientos viejos quedan en "Central / común".
  - La regla de que sea obligatoria va en un trigger `before insert`, que mira solo los asientos nuevos.
  - Se diseña completa en la ficha de locales.
  - **Matiz del Experto para esa ficha:** los asientos viejos sin local se leen como del **local original**, no como "Central / común". Al dar de alta el segundo local, el sistema pregunta cuál es el original. No se tocan los asientos, y el resultado por local de los meses anteriores sigue siendo comparable. El Arquitecto lo toma así: el local original es un dato del libro (`local_original_id`), que se completa al dar de alta el segundo local y se puede corregir sin reversas. "Central / común" es un local aparte, que se elige a propósito.

**Venta online y apps** (criterio del Experto)
- La pregunta es "¿Vendés online o por apps?", con PedidosYa, Rappi, Uber Eats, Mercado Pago Delivery, Tiendanube, Mercado Libre, Shopify e Instagram o WhatsApp, cada uno con su placeholder de logo.
- **Cada canal suma un camino al mapa** con 3 controles:
  - venta (4.1.02 o 4.1.03, por el bruto al cliente) → plataforma a acreditar (una cuenta por app elegida bajo 1.2.05, con código fijo);
  - → liquidación (comisión en 5.3.05 con IVA, retenciones de IIBB en 1.2.04; tiene que cumplirse bruto − comisión − cargos − retenciones = neto; si queda algo a acreditar, no puede tener más de 30 días);
  - → acreditación del neto en el banco o la billetera.
- **Qué entra en la v1** (lo confirmó Cristian): **Rappi, Uber Eats, PedidosYa y Mercado Pago Delivery**, con la liquidación cargada a mano o por CSV.
  - 1.2.05 agrupa las cuentas elegidas: 1.2.05.01 Mercado Pago Delivery, 1.2.05.02 PedidosYa, 1.2.05.03 Rappi y 1.2.05.04 Uber Eats.
  - 1.2.07 Retenciones de IVA y Ganancias a recuperar va siempre en el plan modelo. 1.2.06 queda libre.
  - Mercado Pago es las dos cosas en Raus: el **QR del local** (camino QR → billetera) y una **app de delivery** con su propio camino (venta → MP Delivery a acreditar → liquidación → billetera MP).
  - **Criterio del Experto para separar los dos orígenes:**
    - Cuentas aparte: 1.2.05.01 Mercado Pago Delivery a acreditar y 1.2.02 QR y Point a acreditar. Las ventas de QR van a 4.1.01 y las de Delivery a 4.1.02.
    - Una sola billetera (1.1.03), que lleva el dinero **disponible**. Lo que está "a liberar" queda en la cuenta a acreditar de su canal.
    - Cada crédito tiene un solo origen:
      - con punto de venta o caja, es QR;
      - con referencia de pedido, es Delivery;
      - sin ninguno de los dos, va a la bandeja.
    - Cada liquidación cancela solo lo de su canal, por el ID de la operación. Nunca se imputa al otro canal "para que cierre".
    - La billetera cierra contra el saldo disponible del reporte de MP, y eso no se acepta con motivo.
    - Hay que confirmar los nombres de las columnas con un reporte real de MP, que mira Cristian en su máquina sin subirlo al repo.
- **Qué llega después:** la tienda propia y los marketplaces (Tiendanube, Shopify, Mercado Libre) y los importadores automáticos.

## Versión 2: qué cambia
- **Más color sin perder la sobriedad:** el tono "un poco snob" de la versión 1 se mantiene y el fuego va como acento medido:
  - en el mapa, las flechas;
  - en la opción elegida, un punto (borde negro);
  - en la bienvenida, el vapor de la taza;
  - en el tablero, una línea y el primer día del calendario.
  - Los bloques grandes son negros, no naranjas, y sigue habiendo un solo botón fuego por pantalla.
- **Lo editorial del onboarding:**
  - ~~arte pixel~~ (Cristian lo descartó: la marca va por las fotos B&N surrealistas). En la bienvenida y en el tablero vacío hay un **espacio de foto B&N**: un placeholder marcado, con el encuadre del manual (horizontal, sujeto a la derecha y vacío a la izquierda, donde va el título display);
  - un lugar bien marcado para la foto B&N surrealista. Falta una imagen propia o con licencia libre, y no se usó ninguna con derechos de terceros.
- **Movimiento sutil:**
  - transición al cambiar de paso;
  - el mapa se dibuja pieza por pieza y flecha por flecha;
  - los totales de la apertura cuentan hasta su valor;
  - la opción elegida responde con un pulso apenas visible;
  - la barra de pasos se llena y las etiquetas aparecen.
  - Con `prefers-reduced-motion` todo se apaga y los números se muestran directo.
- **Botón de tema:** un ícono de luna o de sol, que muestra el modo al que se cambia, con `aria-label` ("Cambiar a modo oscuro" o "Cambiar a modo claro").
- **Mayúscula inicial en todos los títulos,** también en el display ("Armemos tu finperz.", "Todavía no abriste ningún mes. Arrancá por el primero."). La marca sigue en minúscula.
- **Para el manual:** si Cristian aprueba la versión 2, hay que actualizar el skill `finperz-ui`, que hoy pide minúscula con punto en el display.

## Decisiones de diseño que conviene mirar
- **El mapa se dibuja como caminos en fila,** uno por forma de cobro, y no como un diagrama libre. Se lee igual en el celular (vertical) y deja claro qué se concilia en cada flecha.
- **Todo cobro termina en el primer banco cargado.** Si el negocio tiene dos bancos, en la versión real se elige a cuál va cada camino.
- **La diferencia de la apertura va sola a Capital (3.1.01).** Solo se pide un número si quiere separar resultados anteriores (3.2.01); así la apertura no puede quedar descuadrada por error de tipeo.
- **Las cuentas nuevas** (un segundo banco) se crean en el rubro del modelo "gastronomía" con el código que sigue (ej.: 1.1.04).

## Queda para la próxima tanda de R0
- El resto del asistente de puesta en marcha: condición fiscal y categoría del monotributo con los 12 meses anteriores, plan de cuentas (renombrar o desactivar), personas (titulares de tarjeta y empleados) y el detalle del stock.
- Usuarios y permisos: invitar al contador con o sin permiso de aprobar el cierre (R0.3).
- Login con segundo factor: es la pantalla especial del manual y ya tiene referencia.
- Casos borde de la apertura: una cuenta en USD sin cotización del día y la tarjeta de otro titular.
