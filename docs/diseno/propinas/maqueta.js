// Maqueta · fichas #386 y #387 (madre #377): propinas por empresa,
// grupo de Mercado Pago y corrección de una sola propina.
// Estática y en memoria: no habla con ningún servidor, no lee archivos y no guarda datos.
(function () {
  "use strict";

  var CLAVE_TEMA = "finperz-tema";
  var SOL = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';

  // Menú real de apps/web/app/menu-catalogo.ts, con «Configuración de Fudo»
  // como en las maquetas aprobadas y el ítem nuevo «Propinas» de #386.
  var MENU = [
    { id: "inicio", fija: true, nodos: [
      { tipo: "item", clave: "inicio", etiqueta: "Inicio", icono: "inicio", vista: "inicio" },
      { tipo: "item", clave: "bandeja", etiqueta: "Bandeja", icono: "bandeja", vista: "bandeja", contador: true }
    ] },
    { id: "mapa", titulo: "Mapa de movimientos", nodos: [
      { tipo: "item", etiqueta: "El resumen con los movimientos posibles", icono: "resumen", proximo: true }
    ] },
    { id: "finanzas", titulo: "Finanzas", nodos: [
      { tipo: "grupo", id: "tenencias", etiqueta: "Mis tenencias", icono: "tenencias", hijos: [
        { etiqueta: "Cajas", proximo: true }, { etiqueta: "Bancos", proximo: true },
        { etiqueta: "Plataformas de cobro", proximo: true }, { etiqueta: "Plataformas de venta", proximo: true },
        { etiqueta: "Deliverys", proximo: true }, { etiqueta: "Cheques propios", proximo: true },
        { etiqueta: "Cheques de terceros", proximo: true }
      ] },
      { tipo: "item", etiqueta: "Compras", icono: "compras", proximo: true },
      { tipo: "item", etiqueta: "Arqueos de caja", icono: "arqueos", nota: "Arqueos de caja" },
      { tipo: "item", etiqueta: "Movimientos financieros varios", icono: "varios", proximo: true }
    ] },
    { id: "ventas", titulo: "Ventas", nodos: [
      { tipo: "item", etiqueta: "Punto de venta (POS)", icono: "ventas", proximo: true }
    ] },
    { id: "productos", titulo: "Productos", nodos: [
      { tipo: "grupo", id: "productos", etiqueta: "Mis productos", icono: "productos", hijos: [
        { etiqueta: "De reventa", proximo: true }, { etiqueta: "De fabricación propia", proximo: true }
      ] }
    ] },
    { id: "contabilidad", titulo: "Contabilidad y reportes", nodos: [
      { tipo: "item", etiqueta: "Libro diario", icono: "movimientos", nota: "Libro diario" },
      { tipo: "item", etiqueta: "Libro mayor", icono: "mayor", nota: "Libro mayor" },
      { tipo: "item", etiqueta: "Resultado", icono: "resultado", nota: "Resultado" },
      { tipo: "item", etiqueta: "Cierre del mes", icono: "cierre", nota: "Cierre del mes" }
    ] },
    { id: "importadores", titulo: "Importadores", descripcion: "Subir un archivo a mano", nodos: [
      { tipo: "grupo", id: "puntos-venta", etiqueta: "Puntos de venta", icono: "importar", hijos: [
        { tipo: "item", etiqueta: "Fudo", nota: "Importar Fudo" }
      ] },
      { tipo: "item", etiqueta: "Movimientos desde planilla", icono: "importar", nota: "Movimientos desde planilla" },
      { tipo: "item", etiqueta: "Bancos", icono: "banco", proximo: true }
    ] },
    { id: "conectores", titulo: "Conectores", descripcion: "Conexiones automáticas con clave",
      aviso: "Todavía sin conexiones automáticas · llega en R2", nodos: [
        { tipo: "item", etiqueta: "Inteligencia artificial", icono: "ia", proximo: true }
      ] },
    { id: "agentes", sinTituloMenu: true, nodos: [
      { tipo: "item", etiqueta: "Agentes", icono: "agentes", proximo: true }
    ] },
    { id: "configuracion", titulo: "Configuración", fija: true, nodos: [
      { tipo: "item", etiqueta: "Configuración de Fudo", icono: "medios", nota: "Configuración de Fudo" },
      { tipo: "item", clave: "propinas", etiqueta: "Propinas", icono: "propinas", vista: "propinas" },
      { tipo: "item", etiqueta: "Plan de cuentas", icono: "cuentas", nota: "Plan de cuentas" },
      { tipo: "item", etiqueta: "Sucursales y turnos", icono: "sucursales", nota: "Sucursales y turnos" },
      { tipo: "item", etiqueta: "Personalizar menú", icono: "ajustar", nota: "Personalizar menú" }
    ] }
  ];

  var EMPRESAS = {
    cafe: { nombre: "Café Ejemplo", sub: "Empresa activa", logo: "#logo-cafe", clase: "logo-cafe" },
    almacen: { nombre: "Almacén Ejemplo", sub: "Empresa activa", logo: "#logo-almacen", clase: "logo-almacen" },
    nueva: { nombre: "Nueva empresa", sub: "Alta de empresa", logo: "#logo-pan", clase: "logo-pan" }
  };

  var ESTADOS = {
    "1": { empresa: "cafe", menu: "inicio", nota: "Inicio de Café Ejemplo con propinas activas. Hay 5 propinas de Mercado Pago listas para registrar: $ 6.000,00 por entregar a terceros, una por cada venta de $ 12.000,00. El menú real lleva a Bandeja y a Configuración › Propinas; desde el selector de empresa se entra a la pregunta única de Almacén Ejemplo y al alta de una empresa nueva." },
    "2": { empresa: "nueva", menu: null, nota: "Alta de empresa nueva: la pregunta se hace antes de crear el libro, sin nada premarcado y sin dejar seguir si no se responde. La empresa nueva no muestra pendientes en Bandeja. Se llega desde «Crear una empresa nueva» en el selector de empresa." },
    "3": { empresa: "nueva", menu: null, nota: "La misma alta después de intentar seguir sin responder: aparece el error y no avanza. Al elegir una opción se habilita el paso siguiente. Sigue sin mostrar pendientes en Bandeja." },
    "4": { empresa: "almacen", menu: "inicio", nota: "D3: empresa existente sin rastro de propinas. La pregunta única aparece en su Inicio, solo la ve la persona dueña y no vuelve a mostrarse después de responder. Hasta que respondas, las propinas siguen igual que hoy." },
    "5": { empresa: "cafe", menu: "propinas", nota: "Configuración › Propinas con la opción encendida. Revisamos las que informa Fudo y registramos las que llegan por Mercado Pago. Solo la persona dueña puede cambiarla. Si se llega desde Almacén Ejemplo, muestra la configuración de Almacén Ejemplo." },
    "6": { empresa: "cafe", menu: "propinas", nota: "Configuración › Propinas con la opción apagada. La cuenta Propinas a distribuir no se borra: se oculta de los selectores y sigue en reportes de meses con movimientos. Desde acá se abre el detalle de un día con propina de Fudo (estado 13), y la Bandeja va a la bandeja sin propinas (estado 14)." },
    "7": { empresa: "cafe", menu: "propinas", nota: "Empresa existente que ya tenía rastro de propinas: queda activada con origen «detectada» y muestra «Ya usás propinas», con $ 1.200,00 en Propinas a distribuir y 5 propinas de Mercado Pago listas. No se preguntó nada." },
    "8": { empresa: "cafe", menu: "propinas", nota: "Confirmación al encender: explica qué cambia y pide el sí de la persona dueña. Queda registrado quién y cuándo; no crea ni borra asientos." },
    "9": { empresa: "cafe", menu: "propinas", nota: "Confirmación al apagar: explica qué cambia, incluida la línea única en el detalle del día de Fudo (D1). Al confirmar se vuelve a controlar que no haya saldo ni propuestas pendientes." },
    "10": { empresa: "cafe", menu: "propinas", nota: "Apagado impedido por saldo: Propinas a distribuir (2.1.06.01) tiene $ 1.200,00 por entregar. Explica cuánto y dónde, y muestra los caminos: registrar la entrega con su fecha importando Movimientos de caja de Fudo con «propina» en el comentario de la salida si ya se entregó, corregir el movimiento si no era propina, o entregarla y registrarla si todavía no se entregó. No manda el saldo sola a ingreso ni a gasto." },
    "11": { empresa: "cafe", menu: "propinas", nota: "Apagado impedido por propuestas pendientes: hay 9 propuestas de propinas pendientes (8 propinas de Mercado Pago y una salida de caja de Fudo). Cada grupo tiene su enlace para resolverlo. Las respuestas pendientes de Fudo no mueven plata y no impiden desactivar." },
    "12": { empresa: "cafe", menu: "propinas", nota: "Vista de una persona que no es dueña (contadora vinculada): puede consultar el estado, pero los controles para activar o desactivar están deshabilitados. Solo la persona dueña cambia la opción." },
    "13": { empresa: "cafe", menu: "bandeja", nota: "D1: con propinas apagadas, Fudo informa $ 1.200,00 de propina en una venta de $ 12.000,00. Va una sola línea: «Fudo informa $ 1.200,00 de propina; propinas desactivadas»; no frena, no pregunta y no se asienta. El día queda listo para confirmar y la Bandeja vuelve a la bandeja sin propinas (14)." },
    "14": { empresa: "cafe", menu: "bandeja", nota: "Bandeja sin propinas de Mercado Pago: no hay grupo ni casillas de propinas. El resto de las propuestas sigue como siempre: 4 pendientes." },
    "15": { empresa: "cafe", menu: "bandeja", nota: "Grupo de Mercado Pago: 5 propinas listas de $ 1.200,00, cada una de una venta de $ 12.000,00. Nada viene premarcado y «Seleccionar todas» arranca destildado. Se ven también las 3 dudosas aparte y las 4 propuestas que no son propinas: 12 en total. Cada propina tiene su desplegable de asiento y «No es propina» abre la fila tocada." },
    "16": { empresa: "cafe", menu: "bandeja", nota: "Grupo con algunas elegidas: 3 de 5, total $ 3.600,00. La etiqueta y el botón se recalculan con la selección. «Seleccionar todas» sigue disponible y sin tildar. El total de la bandeja sigue en 12." },
    "17": { empresa: "cafe", menu: "bandeja", nota: "Grupo con las 5 elegidas: total $ 6.000,00. «Seleccionar todas» queda tildado. Al confirmar se crean cinco asientos, uno por cada propina, nunca uno por la suma. El total de la bandeja sigue en 12." },
    "18": { empresa: "cafe", menu: "bandeja", nota: "Quedan de a una las propinas con señal faltante, cobro sin acreditar, más de un cobro posible, posible duplicado, anulación, medios mezclados o cuenta corriente. Las tres dudosas tienen «No es propina» y abre la fila tocada." },
    "19": { empresa: "cafe", menu: "bandeja", nota: "Confirmación antes del sí: muestra cantidad, total y un asiento por propina. La lista se arma con lo elegido en el grupo; al volver se conserva la selección. Si se entra directo desde el recorrido, usa 3 propinas por $ 3.600,00." },
    "20": { empresa: "cafe", menu: "bandeja", nota: "Guardando: las propinas se registran una por una. Reintentar con la misma clave no duplica nada. «Ver resultado» lleva al estado 21." },
    "21": { empresa: "cafe", menu: "bandeja", nota: "Confirmado: se registraron 3 propinas por $ 3.600,00, cada una con su asiento, su número de operación, su desplegable y «Corregir esta propina». Propinas a distribuir queda con $ 3.600,00 por entregar por esas 3; las 2 no elegidas siguen en la bandeja." },
    "22": { empresa: "cafe", menu: "bandeja", nota: "«Cambió algo, mirá de nuevo»: si una propina deja de estar disponible entre la vista previa y la confirmación, no se registra ninguna y se pide actualizar la lista." },
    "23": { empresa: "cafe", menu: "bandeja", nota: "«No es propina» con sus tres respuestas, abierto desde la fila tocada. Ninguna viene premarcada. Las tres guardan quién y cuándo, y finperz no la vuelve a proponer. «No sé» devuelve el movimiento a Revisar." },
    "24": { empresa: "cafe", menu: "bandeja", nota: "Formulario para corregir una sola propina. No hay opción premarcada y el motivo es obligatorio. El botón de vista previa se habilita recién con la respuesta y el motivo completos; la vista previa muestra lo elegido, también «Era otra cosa» y «No sé»." },
    "25": { empresa: "cafe", menu: "bandeja", nota: "Vista previa en mes abierto: reversa con la fecha original y asiento nuevo con esa misma fecha. Propinas a distribuir pasa de $ 3.600,00 a $ 2.400,00 por las 3 registradas y A liquidar Mercado Pago baja $ 1.200,00. La venta 1042 tiene $ 1.200,00 marcados como propina: primero se confirma esta corrección y después falta corregirla en finperz para que esos $ 1.200,00 queden como consumo (A liquidar Mercado Pago → Ventas de salón por $ 1.200,00); la app no hace esa segunda corrección sola. Los asientos se muestran solo dentro del desplegable, cerrado por defecto." },
    "26": { empresa: "cafe", menu: "bandeja", nota: "Vista previa con cierre preparado: se rechaza sin cambios y se indica descartar el cierre, corregir y volver a prepararlo." },
    "27": { empresa: "cafe", menu: "bandeja", nota: "Vista previa en mes cerrado: noviembre no se reescribe. Se registra un solo asiento el 01/12/2026, primer día abierto, que cita el original #481. A liquidar Mercado Pago baja $ 1.200,00 y queda en menos hasta que corrijas en finperz la venta 1042. Igual que en el 25 y el 30, avisa que falta la otra corrección: la venta 1042 ya está en Fudo con $ 1.200,00 marcados como propina, no se carga otra y la app no hace esa segunda corrección sola. Si toca Ventas, el efecto impositivo queda a validar." },
    "28": { empresa: "cafe", menu: "bandeja", nota: "Mes cerrado: nada viene premarcado y «Ver vista previa» queda deshabilitado hasta elegir. «Era otra cosa» pide la cuenta y «No sé» aparece deshabilitado con el motivo: en un mes cerrado se rechaza y se pide elegir a qué cuenta va." },
    "29": { empresa: "cafe", menu: "bandeja", nota: "D2: las 3 propinas registradas ya se entregaron; corregir una se permite con aviso: Propinas a distribuir queda con $ 1.200,00 entregados de más. Se compensa con las próximas propinas, sin otro asiento." },
    "30": { empresa: "cafe", menu: "bandeja", nota: "La venta 1042 tiene $ 1.200,00 marcados como propina: la vista previa avisa que falta corregir en finperz la venta 1042 para que queden como consumo. No la hace sola. A liquidar Mercado Pago baja $ 1.200,00." },
    "31": { empresa: "cafe", menu: "bandeja", nota: "Historia de una corrección en mes abierto: original, reversa y asiento nuevo. Las otras dos propinas registradas ($ 2.400,00) quedan intactas y el original no se editó ni se borró." },
    "32": { empresa: "cafe", menu: "bandeja", nota: "Historia de una corrección en mes cerrado: el original queda en noviembre y el asiento #530 se registra el 01/12/2026 citando el original. No hay reversa en el mes cerrado." },
    "33": { empresa: "cafe", menu: "bandeja", nota: "Sin permiso para corregir: un usuario de solo lectura ve el detalle, pero no puede abrir el formulario ni confirmar. Hace falta permiso para confirmar propuestas; la IA tampoco puede." },
    "34": { empresa: "cafe", menu: "bandeja", nota: "Corregir una propina de Fudo (#385), formulario para la venta 1042, que tiene $ 1.200,00 marcados como propina: solo ofrece «Se marcó propina y era consumo». Nada viene premarcado y el motivo es obligatorio. «Volver al día» y «Cancelar» llevan siempre al detalle del día (estado 41). Se llega también desde la Bandeja (15 a 17)." },
    "35": { empresa: "cafe", menu: "bandeja", nota: "Vista previa «Se marcó propina y era consumo» (venta 1042): Cuenta de cobro / Ventas del canal $ 1.200,00. Cuenta de cobro y Ventas suben; Propinas a distribuir no cambia. Antes de confirmar avisa que la propina de la venta 1042 también entró por Mercado Pago (operación 884102): después de esta corrección falta corregir esa entrada y no se hace sola. Asiento #531 con la fecha original dentro del desplegable, cerrado por defecto." },
    "36": { empresa: "cafe", menu: "bandeja", nota: "Vista previa «El consumo incluía propina» con la venta 1080, sin propina marcada: consumo cargado $ 13.200,00 y propina escrita por la persona (ejemplo $ 1.200,00, sin valor precargado). Ventas del canal / Propinas a distribuir por el importe escrito; Ventas de esa venta pasa de $ 13.200,00 a $ 12.000,00, A liquidar Mercado Pago no cambia y sigue en $ 13.200,00, y quedan $ 1.200,00 más por entregar (con el ejemplo). Con las propinas desactivadas no se puede: primero hay que activarlas; ese caso se ve en el estado 42 con el atajo «Ver qué pide con propinas desactivadas», que es solo de la maqueta y no va a la app." },
    "37": { empresa: "cafe", menu: "bandeja", nota: "Día todavía sin asiento: «No genera asiento; cambia la respuesta y se conserva la anterior». Respuesta anterior: Fudo la marcó como propina ($ 1.200,00); respuesta nueva: Era consumo. Botones «Guardar respuesta» y «Cancelar»; al guardar oculta el aviso y los botones y muestra «Respuesta guardada. No genera asiento; se conserva la anterior». Avisa que al confirmar el día se asientan $ 12.000,00, que los $ 1.200,00 no entran solos a Ventas y que después de confirmarlo hay que volver a «Corregir esta propina». Se llega desde el detalle del día confirmado (41)." },
    "38": { empresa: "cafe", menu: "bandeja", nota: "Cierre preparado en noviembre: se rechaza sin cambios y pide «Descartá el cierre preparado», corregir y volver a prepararlo. No se crea ningún asiento." },
    "39": { empresa: "cafe", menu: "bandeja", nota: "Mes cerrado, solo «Se marcó propina y era consumo» de la venta 1042: un solo asiento #532 el 01/12/2026, primer día abierto, que cita la venta 1042; noviembre queda igual; efecto impositivo «a validar». Antes de confirmar avisa que la propina de la venta 1042 también entró por Mercado Pago (operación 884102) y que después falta corregir esa entrada; no se hace sola. Nota de maqueta: si era «El consumo incluía propina», el ejemplo es la venta 1080, sin propina marcada y con consumo cargado de $ 13.200,00; la persona escribe el importe y el asiento es Ventas del canal / Propinas a distribuir por ese importe, también el 01/12/2026, sin reversa en noviembre. Si el 01/12/2026 cae en un mes con cierre preparado, también se rechaza: ese caso se ve en el estado 43 con el atajo «Ver ese caso», que es solo de la maqueta y no va a la app." },
    "40": { empresa: "cafe", menu: "bandeja", nota: "Resultado de corregir una propina de Fudo: cada caso muestra solo lo suyo. «Era consumo» (venta 1042): asiento #531 del 25/11/2026, Debe A liquidar Mercado Pago / Haber Ventas del canal $ 1.200,00; historia con el resumen del día por $ 12.000,00 y la propina marcada anotada en la venta sin asiento; tres avisos: la diferencia contra Fudo queda explicada en noviembre de 2026, el resumen del 25/11/2026 no se puede deshacer mientras la corrección esté vigente, y la propina de la venta 1042 también entró por Mercado Pago (operación 884102): falta corregir esa entrada y hay que responder «Era una venta». «El consumo incluía propina» (venta 1080): asiento #531 del 25/11/2026, Debe Ventas del canal / Haber 2.1.06.01 Propinas a distribuir por el importe escrito; título «Corrección: el consumo incluía propina»; dos avisos, sin el aviso de Mercado Pago." },
    "41": { empresa: "cafe", menu: "bandeja", nota: "Detalle del día 25/11/2026 ya «Confirmado», sin «Confirmar este día»: 2 ventas por $ 25.200,00 (Mercado Pago QR). La venta 1042 tiene $ 1.200,00 marcados como propina y abre la corrección de Fudo (34); la venta 1080 no tiene propina marcada, Fudo la informó por $ 13.200,00 como consumo y abre la corrección de «El consumo incluía propina» (34). Enlace al día sin confirmar (37). También se llega desde la Bandeja." },
    "42": { empresa: "cafe", menu: "bandeja", nota: "«El consumo incluía propina» con las propinas desactivadas, sobre la venta 1080 sin propina marcada (consumo cargado $ 13.200,00; ejemplo de propina incluida $ 1.200,00): pide activar primero en Configuración › Propinas y no genera asiento." },
    "43": { empresa: "cafe", menu: "bandeja", nota: "Mes cerrado cuyo primer día abierto (01/12/2026) cae en un mes con cierre preparado: rechaza y pide «Descartá el cierre preparado». No se toca nada." }
  };

  var TIPS = [
    { id: "884102", fecha: "25/11/2026 · 12:40", dia: "25/11/2026", venta: "1042", monto: 120000, billetera: "Billetera Sur A", asiento: "#481" },
    { id: "884117", fecha: "25/11/2026 · 13:15", dia: "25/11/2026", venta: "1047", monto: 120000, billetera: "Billetera Sur A", asiento: "#482" },
    { id: "884230", fecha: "26/11/2026 · 12:42", dia: "26/11/2026", venta: "1051", monto: 120000, billetera: "Billetera Sur B", asiento: "#483" },
    { id: "884301", fecha: "26/11/2026 · 20:05", dia: "26/11/2026", venta: "1060", monto: 120000, billetera: "Billetera Sur A", asiento: "#484" },
    { id: "884355", fecha: "27/11/2026 · 11:18", dia: "27/11/2026", venta: "1064", monto: 120000, billetera: "Billetera Sur B", asiento: "#485" }
  ];
  var DUDOSAS = {
    "884401": { titulo: "Transferencia recibida con el texto «Propina»", fecha: "27/11/2026 · 18:20", operacion: "884401", billetera: "Billetera Sur A", estado: "No entró al grupo", ayuda: "Llegó dos días después de un cobro de $ 12.000,00. Por eso quedó aparte: falta la señal de estar justo después de un cobro del mismo día." },
    "884450": { titulo: "Propina de venta 1072", fecha: "28/11/2026 · 10:05", operacion: "884450", billetera: "Billetera Sur B", estado: "No entró al grupo", ayuda: "El cobro de $ 12.000,00 de la venta 1072 todavía no se acreditó. Por eso quedó aparte." },
    "884471": { titulo: "Propina de venta 1075", fecha: "28/11/2026 · 13:30", operacion: "884471", billetera: "Billetera Sur A", estado: "No entró al grupo", ayuda: "Hay dos cobros posibles de $ 12.000,00 para la misma propina. Por eso quedó aparte." }
  };
  var LOTE_DEFAULT = ["884102", "884117", "884230"];
  var TODOS_IDS = TIPS.map(function (t) { return t.id; });

  var abiertos = {};
  var vistaActual = "1";
  var seleccionGrupo = { "15": [], "16": LOTE_DEFAULT.slice(), "17": TODOS_IDS.slice() };
  var loteConfirmacion = LOTE_DEFAULT.slice();
  var origenConfirmacion = "16";
  var tip23Id = "884401";
  var origen23 = "15";
  var origenFudo = "42";
  var correccionId = "884102";
  var correccionPintada = "884102";
  var ORIGINALES_CORR = {};
  var correccionOpcion25 = "venta";
  var correccionCuenta25 = "";
  var correccionMotivo25 = "La propina de la venta 1042 estaba mal marcada";
  var correccionOpcion27 = "venta";
  var correccionCuenta27 = "";
  var correccionMotivo27 = "La propina de la venta 1042 estaba mal marcada";
  var fudoMotivo = "La venta se cargó con la propina mal marcada";
  var fudoVenta = "1042";
  var fudoImporte = 120000;
  var fudoResultado = "consumo";
  var NOTA_34_1080 = "Corregir una propina de Fudo (#385), formulario para la venta 1080, sin propina marcada: solo ofrece «El consumo incluía propina». Nada viene premarcado y el motivo es obligatorio. El campo «¿Cuánto del consumo era propina?» arranca vacío, sin valor precargado, es mayor a cero y tiene tope en el consumo ($ 13.200,00); vacío, cero o más que el tope muestran el error y no dejan seguir. «Volver al día» y «Cancelar» llevan siempre al detalle del día (estado 41)."
  var contextoConfig = "cafe";
  var relojNota = null;

  function todos(selector) {
    return Array.prototype.slice.call(document.querySelectorAll(selector));
  }
  function esc(texto) {
    return String(texto == null ? "" : texto).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function icono(nombre) {
    if (!nombre) return "";
    return '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-' + esc(nombre) + '"/></svg>';
  }
  function nota(texto) {
    var n = document.getElementById("nota-maqueta");
    if (!n) return;
    n.textContent = texto || "";
    clearTimeout(relojNota);
    if (texto) relojNota = setTimeout(function () { n.textContent = ""; }, 6000);
  }

  var fmtPesos = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function pesos(centavos) {
    return "$ " + fmtPesos.format(centavos / 100);
  }
  function tipPorId(id) {
    for (var i = 0; i < TIPS.length; i += 1) if (TIPS[i].id === id) return TIPS[i];
    return TIPS[0];
  }
  function totalDe(ids) {
    return ids.reduce(function (acc, id) { return acc + tipPorId(id).monto; }, 0);
  }

  // ---------- Tema ----------
  function temaActual() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t === "light" || t === "dark") return t;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function pintarTema(boton) {
    if (!boton) return;
    var oscuro = temaActual() === "dark";
    boton.innerHTML = oscuro ? SOL : LUNA;
    boton.setAttribute("aria-label", oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
    boton.setAttribute("title", oscuro ? "Modo claro" : "Modo oscuro");
  }
  function temaInicial() {
    var params = new URLSearchParams(location.search);
    var q = params.get("tema");
    if (q === "oscuro" || q === "dark") return "dark";
    if (q === "claro" || q === "light") return "light";
    try {
      var g = localStorage.getItem(CLAVE_TEMA);
      if (g === "dark" || g === "light") return g;
    } catch (e) {}
    return "light";
  }
  function alternarTema() {
    var nuevo = temaActual() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", nuevo);
    try { localStorage.setItem(CLAVE_TEMA, nuevo); } catch (e) {}
    pintarTema(document.querySelector(".tema"));
  }

  // ---------- Menú ----------
  function itemHtml(nodo, sub) {
    var claseBase = sub ? "menu-subitem" : "menu-item";
    var marcaProximo = nodo.proximo ? ' <span class="menu-proximo-marca" aria-hidden="true">Próximo</span><span class="sr">, no disponible todavía</span>' : "";
    if (nodo.proximo) {
      return '<span class="' + claseBase + ' menu-proximo" data-proximo="true">' +
        (sub ? "" : icono(nodo.icono)) + "<span>" + esc(nodo.etiqueta) + "</span>" + marcaProximo + "</span>";
    }
    var estado = ESTADOS[vistaActual];
    var activo = false;
    if (nodo.vista === "inicio") activo = estado.menu === "inicio";
    else if (nodo.vista === "bandeja") activo = estado.menu === "bandeja";
    else if (nodo.vista === "propinas") activo = estado.menu === "propinas";

    if (nodo.vista === "bandeja") {
      var apagadas = vistaActual === "6" || vistaActual === "13" || vistaActual === "14";
      var nuevaEmpresa = estado.empresa === "nueva";
      var enCorreccion = ["24", "25", "26", "27", "28", "29", "30", "31", "32", "33"].indexOf(vistaActual) !== -1;
      var n = nuevaEmpresa ? 0 : (apagadas ? 4 : (enCorreccion ? 9 : (vistaActual === "21" ? Math.max(0, 12 - loteConfirmacion.length) : 12)));
      var destinoBandeja = apagadas ? "14" : "15";
      var etiquetaBandeja = n === 1 ? "Bandeja, 1 pendiente" : (n > 0 ? "Bandeja, " + n + " pendientes" : "Bandeja");
      return '<a class="' + claseBase + '" href="#' + destinoBandeja + '" data-ir="' + destinoBandeja + '" aria-label="' + esc(etiquetaBandeja) + '"' +
        (activo ? ' aria-current="page"' : "") + ">" + icono(nodo.icono) +
        "<span>Bandeja</span>" + (n > 0 ? '<span class="menu-num" aria-hidden="true">' + n + "</span>" : "") + "</a>";
    }
    if (nodo.vista) {
      var destino = nodo.vista === "inicio" ? "1" : nodo.vista === "propinas" ? "5" : "15";
      var etiqueta = nodo.ariaLabel || nodo.etiqueta;
      return '<a class="' + claseBase + '" href="#' + esc(destino) + '" data-ir="' + esc(destino) + '" aria-label="' + esc(etiqueta) + '"' +
        (activo ? ' aria-current="page"' : "") + ">" + (sub ? "" : icono(nodo.icono)) +
        "<span>" + esc(nodo.etiqueta) + "</span></a>";
    }
    return '<a class="' + claseBase + '" href="#" data-en-app="' + esc(nodo.nota || nodo.etiqueta) + '">' +
      (sub ? "" : icono(nodo.icono)) + "<span>" + esc(nodo.etiqueta) + "</span></a>";
  }
  function grupoHtml(grupo) {
    var abierto = !!abiertos[grupo.id];
    var hijos = (grupo.hijos || []).map(function (h) { return "<li>" + itemHtml(h, true) + "</li>"; }).join("");
    return "<li>" +
      '<button type="button" class="menu-item menu-toggle" data-grupo="' + esc(grupo.id) + '" aria-expanded="' + (abierto ? "true" : "false") + '" aria-controls="sub-' + esc(grupo.id) + '">' +
      icono(grupo.icono) + "<span>" + esc(grupo.etiqueta) + "</span>" +
      '<svg class="ico ico-chebron" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-chebron"/></svg>' +
      "</button>" +
      '<ul class="menu-subnivel" id="sub-' + esc(grupo.id) + '"' + (abierto ? "" : " hidden") + ">" + hijos + "</ul>" +
      "</li>";
  }
  function nodoHtml(nodo) {
    if (nodo.tipo === "grupo") return grupoHtml(nodo);
    return "<li>" + itemHtml(nodo, false) + "</li>";
  }
  function renderMenu() {
    var nav = document.getElementById("menu-nav-principal");
    if (!nav) return;
    nav.innerHTML = MENU.map(function (seccion) {
      var cabecera = "";
      if (seccion.titulo && !seccion.sinTituloMenu) {
        cabecera = '<div class="menu-grupo-cab"><h2 class="menu-grupo-titulo">' + esc(seccion.titulo) + "</h2>" +
          (seccion.descripcion ? '<p class="menu-grupo-desc">' + esc(seccion.descripcion) + "</p>" : "") + "</div>";
      }
      return '<section class="menu-grupo" data-seccion="' + esc(seccion.id) + '">' + cabecera +
        (seccion.aviso ? '<p class="menu-aviso">' + esc(seccion.aviso) + "</p>" : "") +
        '<ul class="menu-lista">' + (seccion.nodos || []).map(nodoHtml).join("") + "</ul></section>";
    }).join("");
  }

  function actualizarEmpresa(n) {
    var est = ESTADOS[n] || ESTADOS["1"];
    var claveEmpresa = (["5", "6", "8", "9"].indexOf(n) !== -1) ? contextoConfig : est.empresa;
    var emp = EMPRESAS[claveEmpresa] || EMPRESAS.cafe;
    var nombre = document.getElementById("selector-empresa");
    var sub = document.getElementById("selector-sub");
    var logo = document.getElementById("selector-logo");
    var uso = document.getElementById("selector-logo-uso");
    if (nombre) nombre.textContent = emp.nombre;
    if (sub) sub.textContent = emp.sub;
    if (logo) logo.className = "empresa-logo " + emp.clase;
    if (uso) uso.setAttribute("href", emp.logo);
    todos(".selector-opcion[data-selector-empresa]").forEach(function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-selector-empresa") === claveEmpresa ? "true" : "false");
    });
  }

  function aplicarEmpresaConfig(empresa) {
    var esAlmacen = empresa === "almacen";
    var nombre = esAlmacen ? "Almacén Ejemplo" : "Café Ejemplo";
    ["5", "6", "8", "9"].forEach(function (n) {
      var v = document.querySelector('.vista[data-vista="' + n + '"]');
      if (!v) return;
      var walker = document.createTreeWalker(v, NodeFilter.SHOW_TEXT);
      var nodo;
      while ((nodo = walker.nextNode())) {
        if (nodo.nodeValue.indexOf("Café Ejemplo") !== -1) nodo.nodeValue = nodo.nodeValue.split("Café Ejemplo").join(nombre);
        else if (nodo.nodeValue.indexOf("Almacén Ejemplo") !== -1) nodo.nodeValue = nodo.nodeValue.split("Almacén Ejemplo").join(nombre);
      }
    });
    var h5 = document.getElementById("pr-hist-5");
    if (h5) h5.innerHTML = esAlmacen
      ? "<strong>25/12/2026 10:00</strong> · Activadas al responder la pregunta única por Cristina Ejemplo (dueña) · antes: sin respuesta."
      : "<strong>01/11/2026 09:10</strong> · Activadas por Cristina Ejemplo (dueña) · antes: desactivadas.";
    var h6 = document.getElementById("pr-hist-6");
    if (h6) h6.innerHTML = esAlmacen
      ? "<strong>25/12/2026 10:05</strong> · Desactivadas al responder la pregunta única por Cristina Ejemplo (dueña) · antes: sin respuesta."
      : "<strong>20/11/2026 18:20</strong> · Desactivadas por Cristina Ejemplo (dueña) · antes: activadas.";
    var nav = document.getElementById("menu-nav-principal");
    if (nav) nav.setAttribute("aria-label", "Menú de " + nombre);
  }

  function cerrarMenu() {
    var nav = document.getElementById("menu-nav-principal");
    var boton = document.querySelector(".menu-lateral-boton");
    if (nav) nav.removeAttribute("data-abierto");
    if (boton) boton.setAttribute("aria-expanded", "false");
  }
  function cerrarSelector() {
    var lista = document.getElementById("selector-lista-empresas");
    var cont = document.querySelector(".selector-empresa");
    var boton = document.querySelector(".selector-actual");
    if (lista) lista.hidden = true;
    if (cont) cont.setAttribute("data-abierto", "false");
    if (boton) boton.setAttribute("aria-expanded", "false");
  }

  // ---------- Grupo de Mercado Pago ----------
  function asientoDetalle(t) {
    var monto = pesos(t.monto);
    return '<details class="pr-asientos">' +
      '<summary>Ver asiento de esta propina</summary>' +
      '<div class="pr-asientos-cuerpo"><div class="pr-asiento">' +
      '<p class="pr-asiento-cab">Propina · ' + esc(t.dia) + ' · asiento ' + esc(t.asiento) + '</p>' +
      '<p class="pr-asiento-nota">Cita la operación ' + esc(t.id) + ' y la venta ' + esc(t.venta) + '.</p>' +
      '<dl class="pr-lineas">' +
      '<div><dt>Debe</dt><dd>' + esc(t.billetera) + '</dd><dd class="num">' + monto + '</dd></div>' +
      '<div><dt>Haber</dt><dd>2.1.06.01 · Propinas a distribuir</dd><dd class="num">' + monto + '</dd></div>' +
      '</dl></div></div></details>';
  }

  function renderGrupo(n) {
    var cont = document.querySelector('[data-grupo-tips="' + n + '"]');
    if (!cont) return;
    cont.innerHTML = TIPS.map(function (t) {
      return '<div class="pr-tip" data-tip-fila="' + esc(t.id) + '" data-elegida="false">' +
        '<label class="pr-tip-check"><input type="checkbox" data-tip-check="' + n + '" data-tip-id="' + esc(t.id) + '" aria-label="Elegir propina de la operación ' + esc(t.id) + ' por ' + pesos(t.monto) + '"><span class="sr">Elegir propina de la operación ' + esc(t.id) + '</span></label>' +
        '<div class="pr-tip-datos">' +
          '<strong>' + esc(t.billetera) + ' · propina de ' + pesos(t.monto) + '</strong>' +
          '<span>' + esc(t.fecha) + '</span>' +
          '<span>Operación ' + esc(t.id) + ' · Venta ' + esc(t.venta) + ' · consumo $ 12.000,00</span>' +
        '</div>' +
        '<span class="pr-tip-monto">' + pesos(t.monto) + '</span>' +
        '<div class="pr-tip-acciones"><button class="enlace-boton" type="button" data-noes="' + esc(t.id) + '">No es propina</button></div>' +
        asientoDetalle(t) +
      '</div>';
    }).join("");
    syncGrupo(n);
  }

  function syncGrupo(n) {
    var clave = String(n);
    var sel = seleccionGrupo[clave] || [];
    todos('[data-tip-check="' + clave + '"]').forEach(function (cb) {
      var id = cb.getAttribute("data-tip-id");
      var elegida = sel.indexOf(id) !== -1;
      cb.checked = elegida;
      var fila = cb.closest(".pr-tip");
      if (fila) fila.setAttribute("data-elegida", elegida ? "true" : "false");
    });
    var botonTodas = document.querySelector('[data-sel-todas="' + clave + '"]');
    if (botonTodas) botonTodas.setAttribute("aria-pressed", sel.length === TIPS.length ? "true" : "false");
    var info = document.querySelector('[data-grupo-info="' + clave + '"]');
    if (info) {
      var total = totalDe(sel);
      info.innerHTML = sel.length + " de " + TIPS.length + " seleccionadas · <strong>" + pesos(total) + "</strong>";
    }
    var confirmar = document.querySelector('[data-grupo-confirmar="' + clave + '"]');
    if (confirmar) {
      confirmar.disabled = sel.length === 0;
      confirmar.textContent = sel.length === 0 ? "Registrar propinas seleccionadas" : "Registrar " + sel.length + (sel.length === 1 ? " propina" : " propinas");
    }
  }

  function toggleTodas(n) {
    var clave = String(n);
    var sel = seleccionGrupo[clave] || [];
    seleccionGrupo[clave] = sel.length === TIPS.length ? [] : TODOS_IDS.slice();
    syncGrupo(clave);
  }

  function confirmarGrupo(n) {
    var clave = String(n);
    var sel = (seleccionGrupo[clave] || []).slice();
    if (sel.length === 0) return;
    origenConfirmacion = clave;
    loteConfirmacion = sel;
    irA("19", { conservarLote: true, sinResetLote: true, sinResetSeleccion: true });
  }

  // ---------- Confirmación, guardando y resultado del lote ----------
  function renderLote() {
    var ids = loteConfirmacion.length ? loteConfirmacion.slice() : LOTE_DEFAULT.slice();
    var items = ids.map(tipPorId);
    var total = totalDe(ids);
    var count = items.length;

    var pr19Cantidad = document.getElementById("pr19-cantidad");
    var pr19Count = document.getElementById("pr19-count");
    var pr19Total = document.getElementById("pr19-total");
    var pr19Asientos = document.getElementById("pr19-asientos");
    var pr19Lista = document.getElementById("pr19-lista");
    var pr19Confirmar = document.getElementById("pr19-confirmar");
    if (pr19Cantidad) pr19Cantidad.textContent = count;
    if (pr19Count) pr19Count.textContent = count;
    if (pr19Total) pr19Total.textContent = pesos(total);
    if (pr19Asientos) pr19Asientos.textContent = count;
    if (pr19Confirmar) pr19Confirmar.textContent = "Confirmar y registrar " + count + (count === 1 ? " propina" : " propinas");
    if (pr19Lista) {
      pr19Lista.innerHTML = items.map(function (t) {
        return '<li><div><strong>' + esc(t.billetera) + ' · Operación ' + esc(t.id) + '</strong><span>' + esc(t.fecha) + ' · Venta ' + esc(t.venta) + ' · consumo $ 12.000,00</span></div><span class="pr-monto">' + pesos(t.monto) + '</span></li>';
      }).join("");
    }

    var pr20Cantidad = document.getElementById("pr20-cantidad");
    var pr20Total = document.getElementById("pr20-total");
    var pr20Progreso = document.getElementById("pr20-progreso");
    if (pr20Cantidad) pr20Cantidad.textContent = count;
    if (pr20Total) pr20Total.textContent = pesos(total);
    if (pr20Progreso) {
      var segs = "";
      for (var i = 0; i < count; i += 1) segs += '<span class="activo"></span>';
      pr20Progreso.innerHTML = segs;
    }

    var pr21Titulo = document.getElementById("pr21-cantidad-titulo");
    var pr21Cantidad = document.getElementById("pr21-cantidad");
    var pr21Total = document.getElementById("pr21-total");
    var pr21Lista = document.getElementById("pr21-lista");
    var pr21Restantes = document.getElementById("pr21-restantes");
    if (pr21Titulo) pr21Titulo.textContent = count;
    if (pr21Cantidad) pr21Cantidad.textContent = count;
    if (pr21Total) pr21Total.textContent = pesos(total);
    if (pr21Lista) {
      pr21Lista.innerHTML = items.map(function (t) {
        var corregir = '<div class="pr-tip-acciones"><button class="enlace-boton" type="button" data-ir="24" data-corr-id="' + esc(t.id) + '">Corregir esta propina</button></div>';
        return '<li class="pr-resultado-item">' +
          '<div class="pr-resultado-cab"><div><strong>' + esc(t.billetera) + ' · Operación ' + esc(t.id) + '</strong><span>' + esc(t.fecha) + ' · Venta ' + esc(t.venta) + ' · asiento ' + esc(t.asiento) + '</span></div>' +
          '<span class="pr-resultado-ok">' + icono("check") + 'Registrada</span></div>' +
          corregir + asientoDetalle(t) +
        '</li>';
      }).join("");
    }
    if (pr21Restantes) {
      var quedan = TIPS.length - count;
      if (quedan <= 0) pr21Restantes.textContent = "No quedan propinas de este grupo sin elegir.";
      else if (quedan === 1) pr21Restantes.textContent = "Queda 1 propina sin elegir; sigue en la bandeja sin cambios.";
      else pr21Restantes.textContent = "Quedan " + quedan + " propinas sin elegir; siguen en la bandeja sin cambios.";
    }
    var pr21Saldo = document.getElementById("pr21-saldo");
    if (pr21Saldo) pr21Saldo.textContent = pesos(total);
    var pr21CantidadSaldo = document.getElementById("pr21-cantidad-saldo");
    if (pr21CantidadSaldo) pr21CantidadSaldo.textContent = count;
  }

  // ---------- Estado 23: No es propina ----------
  function info23(id) {
    if (DUDOSAS[id]) return DUDOSAS[id];
    var t = tipPorId(id);
    return { titulo: "Propina de Mercado Pago · Venta " + t.venta, fecha: t.fecha, operacion: t.id, billetera: t.billetera, estado: "Estaba en el grupo de propinas", ayuda: "Estaba en el grupo de propinas listas para registrar. Si no era propina, elegí qué era en realidad." };
  }
  function pintar23() {
    var info = info23(tip23Id);
    var set = function (id, texto) { var el = document.getElementById(id); if (el) el.textContent = texto; };
    set("pr23-titulo", info.titulo);
    set("pr23-fecha", info.fecha);
    set("pr23-operacion", "Operación " + info.operacion);
    set("pr23-billetera", info.billetera);
    set("pr23-estado", info.estado);
    set("pr23-ayuda", info.ayuda);
    todos("[data-volver-23]").forEach(function (b) { b.textContent = origen23 === "18" ? "← Volver a las dudosas" : "← Volver a la bandeja"; });
  }
  function reset23() {
    var form = document.getElementById("pr23-form");
    var res = document.getElementById("pr23-resultado");
    var campo = document.getElementById("pr23-cuenta-campo");
    var select = document.getElementById("pr23-cuenta-otra");
    var boton = document.getElementById("pr23-confirmar");
    if (form) { form.reset(); form.hidden = false; }
    if (res) { res.hidden = true; res.innerHTML = ""; }
    if (campo) campo.hidden = true;
    if (select) select.value = "";
    if (boton) boton.disabled = true;
    pintar23();
  }
  function valorRadio(nombre) {
    var marcado = document.querySelector('input[name="' + nombre + '"]:checked');
    return marcado ? marcado.value : "";
  }
  function sync23() {
    var val = valorRadio("no-es-propina");
    var campo = document.getElementById("pr23-cuenta-campo");
    var select = document.getElementById("pr23-cuenta-otra");
    var boton = document.getElementById("pr23-confirmar");
    var otra = val === "otra";
    if (campo) campo.hidden = !otra;
    if (!otra && select) select.value = "";
    var cuenta = select ? select.value : "";
    if (boton) boton.disabled = !val || (otra && !cuenta);
  }
  function confirmar23() {
    var val = valorRadio("no-es-propina");
    if (!val) return;
    var cuenta = document.getElementById("pr23-cuenta-otra");
    var form = document.getElementById("pr23-form");
    var res = document.getElementById("pr23-resultado");
    if (!form || !res) return;
    var texto = "";
    if (val === "venta") {
      texto = "La propuesta pasa a <strong>A liquidar Mercado Pago (QR y Point)</strong>, pendiente de confirmar. Todavía no se registró nada.";
    } else if (val === "otra") {
      texto = "La propuesta pasa a <strong>" + esc(cuenta ? cuenta.value : "la cuenta elegida") + "</strong>, pendiente de confirmar. Todavía no se registró nada.";
    } else {
      texto = "La propuesta se retiró y el movimiento <strong>volvió a Revisar</strong>. No se registró nada en Propinas ni en otra cuenta.";
    }
    res.innerHTML = '<div class="aviso aviso-ok"><svg class="ico" aria-hidden="true"><use href="#i-check"/></svg><div>' +
      '<h3>Listo: guardamos que no era propina</h3>' +
      '<p>' + texto + '</p>' +
      '<p>Quedó guardado quién y cuándo lo dijo para la operación <strong>' + esc(tip23Id) + '</strong>: Cristina Ejemplo (dueña), 27/11/2026 18:25. finperz no la vuelve a proponer en las próximas subidas.</p>' +
      '</div></div>' +
      '<div class="acciones-resultado"><button class="btn btn-ink" type="button" data-volver-23>Volver a la bandeja</button></div>';
    form.hidden = true;
    res.hidden = false;
  }

  // ---------- Estado 24: formulario de corrección ----------
  function reset24() {
    var form = document.getElementById("pr24-form");
    var campo = document.getElementById("pr24-cuenta-campo");
    var select = document.getElementById("pr24-cuenta-otra");
    var motivo = document.getElementById("pr24-motivo");
    var boton = document.getElementById("pr24-ver");
    if (form) form.reset();
    if (campo) campo.hidden = true;
    if (select) select.value = "";
    if (motivo) motivo.value = "";
    if (boton) boton.disabled = true;
  }
  function sync24() {
    var val = valorRadio("pr24-que-era");
    var campo = document.getElementById("pr24-cuenta-campo");
    var select = document.getElementById("pr24-cuenta-otra");
    var motivo = document.getElementById("pr24-motivo");
    var boton = document.getElementById("pr24-ver");
    var otra = val === "otra";
    if (campo) campo.hidden = !otra;
    if (!otra && select) select.value = "";
    var cuenta = select ? select.value : "";
    var texto = motivo ? motivo.value.trim() : "";
    if (boton) boton.disabled = !val || !texto || (otra && !cuenta);
  }

  // ---------- Estado 28: formulario en mes cerrado ----------
  function reset28() {
    var form = document.getElementById("pr28-form");
    var campo = document.getElementById("pr28-cuenta-campo");
    var select = document.getElementById("pr28-cuenta-otra");
    var boton = document.getElementById("pr28-ver");
    if (form) form.reset();
    if (campo) campo.hidden = true;
    if (select) select.value = "";
    if (boton) boton.disabled = true;
    sync28();
  }
  function sync28() {
    var val = valorRadio("pr28-que-era");
    var campo = document.getElementById("pr28-cuenta-campo");
    var select = document.getElementById("pr28-cuenta-otra");
    var motivo = document.getElementById("pr28-motivo");
    var boton = document.getElementById("pr28-ver");
    var otra = val === "otra";
    if (campo) campo.hidden = !otra;
    if (!otra && select) select.value = "";
    var cuenta = select ? select.value : "";
    var texto = motivo ? motivo.value.trim() : "";
    if (boton) boton.disabled = !val || !texto || (otra && !cuenta);
  }

  // ---------- Estado 34: formulario de corrección de Fudo ----------
  var FUDO_MAX = 1320000;
  function parseImporteCentavos(texto) {
    var t = String(texto == null ? "" : texto).trim().replace(/\s+/g, "").replace(/^\$/, "");
    if (!t) return null;
    var norm;
    if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) norm = t.replace(/\./g, "").replace(",", ".");
    else if (/^\d+(,\d{1,2})?$/.test(t)) norm = t.replace(",", ".");
    else if (/^\d+(\.\d{1,2})?$/.test(t)) norm = t;
    else return null;
    var partes = norm.split(".");
    if (partes.length > 2) return null;
    var ent = parseInt(partes[0], 10);
    if (!isFinite(ent)) return null;
    var dec = partes[1] ? parseInt((partes[1] + "00").slice(0, 2), 10) : 0;
    return ent * 100 + dec;
  }
  function reset34() {
    var form = document.getElementById("pr34-form");
    var boton = document.getElementById("pr34-ver");
    var importe = document.getElementById("pr34-importe");
    if (form) form.reset();
    if (importe) importe.value = "";
    fudoImporte = 120000;
    if (boton) boton.disabled = true;
    sync34();
  }
  function sync34() {
    var val = valorRadio("pr34-que-era");
    var venta1080 = fudoVenta === "1080";
    var opcionEsperada = venta1080 ? "incluia" : "consumo";
    var opcionConsumo = document.getElementById("pr34-opcion-consumo");
    var opcionIncluia = document.getElementById("pr34-opcion-incluia");
    if (opcionConsumo) opcionConsumo.hidden = venta1080;
    if (opcionIncluia) opcionIncluia.hidden = !venta1080;
    if (val && val !== opcionEsperada) {
      val = "";
      todos('input[name="pr34-que-era"]').forEach(function (r) { if (r.value !== opcionEsperada) r.checked = false; });
    }
    var ctx1042 = document.getElementById("pr34-contexto-1042");
    var ctx1080 = document.getElementById("pr34-contexto-1080");
    if (ctx1042) ctx1042.hidden = venta1080;
    if (ctx1080) ctx1080.hidden = !venta1080;
    var titulo = document.getElementById("t-34");
    if (titulo) titulo.textContent = venta1080 ? "Corregir la propina incluida en la venta 1080" : "Corregir la propina de la venta 1042";
    var rotuloForm = document.getElementById("t-34-form");
    if (rotuloForm) rotuloForm.textContent = venta1080 ? "/ CORREGIR EL CONSUMO DE LA VENTA 1080 :" : "/ CORREGIR LA PROPINA MARCADA EN FUDO :";
    var mostrarImporte = venta1080 && val === "incluia";
    var campo = document.getElementById("pr34-importe-campo");
    if (campo) campo.hidden = !mostrarImporte;
    var input = document.getElementById("pr34-importe");
    var err = document.getElementById("pr34-importe-error");
    var importeOk = true;
    if (mostrarImporte) {
      var cent = parseImporteCentavos(input ? input.value : "");
      importeOk = cent != null && cent > 0 && cent <= FUDO_MAX;
      if (err) err.hidden = importeOk;
      if (input) input.setAttribute("aria-invalid", importeOk ? "false" : "true");
      if (importeOk) fudoImporte = cent;
    } else {
      if (err) err.hidden = true;
      if (input) input.setAttribute("aria-invalid", "false");
    }
    var motivo = document.getElementById("pr34-motivo");
    if (motivo) motivo.setAttribute("placeholder", venta1080 ? "Ej.: el cliente sumó la propina al pago" : "Ej.: la venta se cargó con la propina mal marcada");
    var texto = motivo ? motivo.value.trim() : "";
    var boton = document.getElementById("pr34-ver");
    var requiereImporte = venta1080 && val === "incluia";
    if (boton) boton.disabled = val !== opcionEsperada || !texto || (requiereImporte && !importeOk);
  }
  function render36() {
    var importe = fudoImporte > 0 && fudoImporte <= FUDO_MAX ? fudoImporte : 120000;
    todos('.vista[data-vista="36"] [data-fudo-importe]').forEach(function (el) { el.textContent = pesos(importe); });
    var cambio = document.getElementById("pr36-ventas-cambio");
    if (cambio) cambio.textContent = pesos(FUDO_MAX) + " → " + pesos(FUDO_MAX - importe);
  }
  function pintarResultado40() {
    var cons = document.getElementById("pr40-consumo");
    var incl = document.getElementById("pr40-incluia");
    var esIncluia = fudoResultado === "incluia";
    if (cons) cons.hidden = esIncluia;
    if (incl) incl.hidden = !esIncluia;
    var importe = fudoImporte > 0 && fudoImporte <= FUDO_MAX ? fudoImporte : 120000;
    todos('.vista[data-vista="40"] [data-fudo-importe]').forEach(function (el) { el.textContent = pesos(importe); });
  }

  // ---------- Vistas previas dinámicas 23, 25, 27, 35, 36, 41 ----------
  function render25() {
    var opcion = correccionOpcion25 || "venta";
    var cuenta = correccionCuenta25 || "";
    var motivo = (correccionMotivo25 || "La propina de la venta 1042 estaba mal marcada").trim();
    var ventaActual = tipPorId(correccionId).venta;
    var t = document.getElementById("t-25-cambia");
    var motivoEl = document.getElementById("pr25-motivo");
    var destinoNombre = document.getElementById("pr25-destino-nombre");
    var destinoValor = document.getElementById("pr25-destino-valor");
    var asientoNuevo = document.getElementById("pr25-asiento-nuevo");
    var haber = document.getElementById("pr25-asiento-nuevo-haber");
    var resumen = document.getElementById("pr25-resumen-asientos");
    var pie = document.getElementById("pr25-pie-ayuda");
    var aviso = document.getElementById("pr25-aviso-otra");
    if (aviso) aviso.hidden = opcion !== "venta";
    var etiqueta = opcion === "otra" ? "Era otra cosa" : opcion === "revisar" ? "No sé: vuelve a Revisar" : "Era una venta";
    if (t) t.textContent = etiqueta;
    if (motivoEl) motivoEl.innerHTML = "<strong>Motivo:</strong> «" + esc(motivo) + "» · Cristina Ejemplo (dueña) · 27/11/2026 09:15";
    if (opcion === "revisar") {
      if (destinoNombre) destinoNombre.textContent = "Movimiento";
      if (destinoValor) destinoValor.textContent = "vuelve a Revisar";
      if (asientoNuevo) asientoNuevo.hidden = true;
      if (resumen) resumen.textContent = "Ver los asientos: original y reversa";
      if (pie) pie.textContent = "No se asienta en otra cuenta: el movimiento vuelve a Revisar y el asiento original se anula con una reversa. Las otras dos propinas registradas ($ 2.400,00) y el resumen del día no se tocan.";
    } else if (opcion === "otra") {
      if (destinoNombre) destinoNombre.textContent = cuenta || "Cuenta elegida";
      if (destinoValor) destinoValor.textContent = (cuenta === "Señas de clientes" ? "sube" : "baja") + " $ 1.200,00";
      if (asientoNuevo) asientoNuevo.hidden = false;
      if (haber) haber.textContent = cuenta || "Señas de clientes";
      if (resumen) resumen.textContent = "Ver los asientos: original, reversa y nuevo";
      if (pie) pie.textContent = "La propina pasa a la cuenta elegida con un asiento nuevo. A liquidar Mercado Pago no se toca. Las otras dos propinas registradas ($ 2.400,00) y el resumen del día no se tocan. Reimportar el archivo no crea nada.";
    } else {
      if (destinoNombre) destinoNombre.textContent = "A liquidar Mercado Pago (QR y Point)";
      if (destinoValor) destinoValor.textContent = "baja $ 1.200,00";
      if (asientoNuevo) asientoNuevo.hidden = false;
      if (haber) haber.textContent = "1.1.01.06.50 · A liquidar Mercado Pago (QR y Point)";
      if (resumen) resumen.textContent = "Ver los asientos: original, reversa y nuevo";
      if (pie) pie.textContent = "A liquidar Mercado Pago baja $ 1.200,00. La venta " + ventaActual + " tiene $ 1.200,00 marcados como propina: falta corregirla en finperz. Las otras dos propinas registradas ($ 2.400,00) y el resumen del día no se tocan. Reimportar el archivo no crea nada.";
    }
  }
  function render27() {
    var opcion = correccionOpcion27 || "venta";
    var cuenta = correccionCuenta27 || "";
    var motivo = (correccionMotivo27 || "La propina de la venta 1042 estaba mal marcada").trim();
    var ventaActual = tipPorId(correccionId).venta;
    var t = document.getElementById("t-27-cambia");
    var motivoEl = document.getElementById("pr27-motivo");
    var destinoNombre = document.getElementById("pr27-destino-nombre");
    var destinoValor = document.getElementById("pr27-destino-valor");
    var haber = document.getElementById("pr27-asiento-haber");
    var pie = document.getElementById("pr27-pie-ayuda");
    var aviso = document.getElementById("pr27-aviso-otra");
    if (aviso) aviso.hidden = opcion !== "venta";
    if (t) t.textContent = opcion === "otra" ? "Era otra cosa" : "Era una venta";
    if (motivoEl) motivoEl.innerHTML = "<strong>Motivo:</strong> «" + esc(motivo) + "» · Cristina Ejemplo (dueña) · 01/12/2026 09:15";
    if (opcion === "otra") {
      if (destinoNombre) destinoNombre.textContent = cuenta || "Cuenta elegida";
      if (destinoValor) destinoValor.textContent = (cuenta === "Señas de clientes" ? "sube" : "baja") + " $ 1.200,00";
      if (haber) haber.textContent = cuenta || "Señas de clientes";
      if (pie) pie.textContent = "No hay reversa en noviembre: el mes cerrado queda idéntico. El asiento de diciembre explica la diferencia.";
    } else {
      if (destinoNombre) destinoNombre.textContent = "A liquidar Mercado Pago (QR y Point)";
      if (destinoValor) destinoValor.textContent = "baja $ 1.200,00";
      if (haber) haber.textContent = "1.1.01.06.50 · A liquidar Mercado Pago (QR y Point)";
      if (pie) pie.textContent = "No hay reversa en noviembre: el mes cerrado queda idéntico. El asiento de diciembre explica la diferencia. A liquidar Mercado Pago baja $ 1.200,00 y queda en menos hasta que corrijas en finperz la venta " + ventaActual + ".";
    }
  }
  function pintarMotivoFudo() {
    ["pr35-motivo-texto", "pr36-motivo-texto", "pr40-motivo-texto", "pr40-incluia-motivo", "pr41-motivo-texto"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.textContent = fudoMotivo;
    });
  }
  function pintarCorreccion(id) {
    if (!id || id === correccionPintada) return;
    var t = tipPorId(id);
    ["24", "25", "26", "27", "28", "29", "30", "31", "32", "33"].forEach(function (n) {
      var v = document.querySelector('.vista[data-vista="' + n + '"]');
      if (!v || !ORIGINALES_CORR[n]) return;
      var html = ORIGINALES_CORR[n];
      if (id !== "884102") {
        html = html.replace(/884102/g, t.id)
          .replace(/1042/g, t.venta)
          .replace(/#481/g, t.asiento)
          .replace(/25\/11\/2026 · 12:40/g, t.fecha)
          .replace(/Billetera Sur A/g, t.billetera);
      }
      v.innerHTML = html;
    });
    correccionPintada = id;
  }

  // ---------- Estados 2 y 3: alta ----------
  function resetAlta(n) {
    todos('input[name="alta-propinas-' + n + '"]').forEach(function (r) { r.checked = false; });
    var err = document.getElementById("pr-alta-error");
    if (err) err.hidden = false;
  }

  // ---------- Estado 4: pregunta única ----------
  function resetUnica() {
    var form = document.getElementById("pr-unica-form");
    var res = document.getElementById("pr-unica-resultado");
    var boton = document.getElementById("pr-unica-confirmar");
    if (form) { form.reset(); form.hidden = false; }
    if (res) { res.hidden = true; res.innerHTML = ""; }
    if (boton) boton.disabled = true;
  }
  function confirmarUnica() {
    var val = valorRadio("unica-propinas");
    if (!val) return;
    var form = document.getElementById("pr-unica-form");
    var res = document.getElementById("pr-unica-resultado");
    if (!form || !res) return;
    var activadas = val === "si";
    res.innerHTML = '<div class="aviso aviso-ok"><svg class="ico" aria-hidden="true"><use href="#i-check"/></svg><div>' +
      '<h3>Listo: guardamos tu respuesta</h3>' +
      '<p>Almacén Ejemplo quedó con las propinas <strong>' + (activadas ? "activadas" : "desactivadas") + '</strong>. Esta pregunta no vuelve a aparecer y solo la ve la persona dueña.</p>' +
      '</div></div>' +
      '<div class="acciones-resultado"><button class="btn btn-ink" type="button" data-ir="' + (activadas ? "5" : "6") + '" data-empresa="almacen">Ver Configuración › Propinas</button></div>';
    form.hidden = true;
    res.hidden = false;
  }

  // ---------- Navegación entre estados ----------
  function pintarNota(n) {
    var el = document.getElementById("nota-maqueta-estado");
    if (!el) return;
    if (String(n) === "34" && fudoVenta === "1080") { el.textContent = NOTA_34_1080; return; }
    el.textContent = (ESTADOS[n] || ESTADOS["1"]).nota;
  }

  function irA(n, opciones) {
    n = String(n);
    if (!ESTADOS[n]) n = "1";
    var opts = opciones || {};
    var anterior = vistaActual;
    vistaActual = n;

    var vistasConfig = ["5", "6", "8", "9"];
    if (opts.empresa) contextoConfig = opts.empresa;
    else if (vistasConfig.indexOf(n) === -1) contextoConfig = "cafe";
    else if (vistasConfig.indexOf(anterior) === -1 && anterior === "4") contextoConfig = "almacen";
    else if (vistasConfig.indexOf(anterior) === -1) contextoConfig = "cafe";

    var vieneDelLote = (n === "20" && anterior === "19") || (n === "21" && (anterior === "19" || anterior === "20"));
    if (!opts.conservarLote && !vieneDelLote && (n === "19" || n === "20" || n === "21")) {
      loteConfirmacion = LOTE_DEFAULT.slice();
    }
    if (n === "19" && !opts.conservarLote) origenConfirmacion = "16";
    if (n === "15" && !opts.conservarSeleccion) seleccionGrupo["15"] = [];
    if (n === "16" && !opts.conservarSeleccion) seleccionGrupo["16"] = LOTE_DEFAULT.slice();
    if (n === "17" && !opts.conservarSeleccion) seleccionGrupo["17"] = TODOS_IDS.slice();

    if (n === "23") {
      if (opts.tip) tip23Id = opts.tip;
      else if (anterior !== "23") tip23Id = "884401";
      if (opts.origen) origen23 = opts.origen;
      else if (anterior === "18") origen23 = "18";
      else if (["15", "16", "17"].indexOf(anterior) !== -1) origen23 = anterior;
      else origen23 = "15";
      reset23();
    }

    var vistasCorr = ["24", "25", "26", "27", "28", "29", "30", "31", "32", "33"];
    if (opts.tip) correccionId = opts.tip;
    else if (vistasCorr.indexOf(n) !== -1 && vistasCorr.indexOf(anterior) === -1) correccionId = "884102";
    if (vistasCorr.indexOf(n) !== -1) pintarCorreccion(correccionId);

    if (n === "24") reset24();
    if (n === "25") {
      if (opts.correccion) {
        correccionOpcion25 = opts.correccion;
        correccionCuenta25 = opts.cuenta || "";
        if (opts.motivo) correccionMotivo25 = opts.motivo;
      } else {
        correccionOpcion25 = "venta";
        correccionCuenta25 = "";
        correccionMotivo25 = "La propina de la venta 1042 estaba mal marcada";
      }
      render25();
    }
    if (n === "27") {
      if (opts.correccion) {
        correccionOpcion27 = opts.correccion;
        correccionCuenta27 = opts.cuenta || "";
        if (opts.motivo) correccionMotivo27 = opts.motivo;
      } else {
        correccionOpcion27 = "venta";
        correccionCuenta27 = "";
        correccionMotivo27 = "La propina de la venta 1042 estaba mal marcada";
      }
      render27();
    }
    if (n === "28") reset28();
    if (n === "2" || n === "3") resetAlta(n);
    if (n === "4") resetUnica();
    if (n === "34") {
      if (opts.origenFudo) origenFudo = opts.origenFudo;
      fudoVenta = opts.fudoVenta || "1042";
      if (opts.conservar34 && fudoVenta === "1080") sync34();
      else reset34();
    }
    if (n === "36") {
      if (opts.importeFudo) fudoImporte = opts.importeFudo;
      else if (anterior !== "34" && anterior !== "42") {
        fudoImporte = 120000;
        fudoMotivo = "El cliente sumó la propina al pago";
      }
      render36();
    }
    if (n === "37") {
      var g37 = document.getElementById("pr37-guardado");
      if (g37) g37.hidden = true;
      var a37 = document.getElementById("pr37-aviso-confirmar");
      if (a37) a37.hidden = false;
      var acc37 = document.getElementById("pr37-acciones");
      if (acc37) acc37.hidden = false;
    }
    if (n === "40") {
      if (opts.fudoResultado) fudoResultado = opts.fudoResultado;
      else if (anterior === "36") fudoResultado = "incluia";
      else fudoResultado = "consumo";
      pintarResultado40();
    }
    pintarMotivoFudo();

    todos(".vista").forEach(function (v) {
      v.hidden = v.getAttribute("data-vista") !== n;
    });
    todos(".recorrido-maqueta button[data-ir]").forEach(function (b) {
      if (b.getAttribute("data-ir") === n) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });

    actualizarEmpresa(n);
    if (vistasConfig.indexOf(n) !== -1) aplicarEmpresaConfig(contextoConfig);
    renderMenu();
    pintarNota(n);
    cerrarMenu();
    cerrarSelector();

    if (n === "15" || n === "16" || n === "17") renderGrupo(parseInt(n, 10));
    if (n === "19" || n === "20" || n === "21") renderLote();

    if (("" + location.hash) !== "#" + n) {
      try { history.replaceState(null, "", location.pathname + location.search + "#" + n); }
      catch (e) { location.hash = n; }
    }
    if (!opts.sinScroll) window.scrollTo(0, 0);
    document.body.setAttribute("data-vista-actual", n);
  }

  // ---------- Arranque e interacciones ----------
  document.addEventListener("DOMContentLoaded", function () {
    document.documentElement.setAttribute("data-theme", temaInicial());
    var botonTema = document.querySelector(".tema");
    pintarTema(botonTema);
    if (botonTema) botonTema.addEventListener("click", alternarTema);

    var botonMenu = document.querySelector(".menu-lateral-boton");
    var menuNav = document.getElementById("menu-nav-principal");
    if (botonMenu && menuNav) {
      botonMenu.addEventListener("click", function () {
        var abierto = menuNav.getAttribute("data-abierto") === "true";
        if (abierto) menuNav.removeAttribute("data-abierto");
        else menuNav.setAttribute("data-abierto", "true");
        botonMenu.setAttribute("aria-expanded", abierto ? "false" : "true");
      });
    }

    var botonSelector = document.querySelector(".selector-actual");
    var listaEmpresas = document.getElementById("selector-lista-empresas");
    var contSelector = document.querySelector(".selector-empresa");
    if (botonSelector && listaEmpresas) {
      botonSelector.addEventListener("click", function () {
        var abierto = !listaEmpresas.hidden;
        if (abierto) cerrarSelector();
        else {
          listaEmpresas.hidden = false;
          if (contSelector) contSelector.setAttribute("data-abierto", "true");
          botonSelector.setAttribute("aria-expanded", "true");
        }
      });
      document.addEventListener("click", function (evento) {
        if (contSelector && !contSelector.contains(evento.target)) cerrarSelector();
      });
    }

    document.addEventListener("click", function (evento) {
      var objetivo = evento.target;
      if (!objetivo || !objetivo.closest) return;

      var volverLote = objetivo.closest("[data-volver-lote]");
      if (volverLote) {
        evento.preventDefault();
        irA(origenConfirmacion, { conservarLote: true, conservarSeleccion: true });
        return;
      }

      var volver23 = objetivo.closest("[data-volver-23]");
      if (volver23) {
        evento.preventDefault();
        var origenVuelta = origen23;
        var opVolver23 = ["15", "16", "17"].indexOf(origenVuelta) !== -1 ? { conservarSeleccion: true } : undefined;
        irA(origenVuelta, opVolver23);
        return;
      }

      var volver34 = objetivo.closest("[data-volver-34]");
      if (volver34) {
        evento.preventDefault();
        irA("41");
        return;
      }

      var noes = objetivo.closest("[data-noes]");
      if (noes) {
        evento.preventDefault();
        var origenNoes = vistaActual === "18" ? "18" : vistaActual;
        irA("23", { tip: noes.getAttribute("data-noes"), origen: origenNoes });
        return;
      }

      var corr = objetivo.closest("[data-corr-id]");
      if (corr) {
        evento.preventDefault();
        irA("24", { tip: corr.getAttribute("data-corr-id") });
        return;
      }

      var ir = objetivo.closest("[data-ir]");
      if (ir) {
        if (ir.disabled || ir.getAttribute("aria-disabled") === "true") {
          evento.preventDefault();
          return;
        }
        evento.preventDefault();
        var destinoIr = ir.getAttribute("data-ir");
        var opcionesIr = {};
        if (ir.getAttribute("data-empresa")) opcionesIr.empresa = ir.getAttribute("data-empresa");
        else if (vistaActual === "4" && (destinoIr === "5" || destinoIr === "6")) opcionesIr.empresa = "almacen";
        if (ir.getAttribute("data-origen-fudo")) opcionesIr.origenFudo = ir.getAttribute("data-origen-fudo");
        if (ir.getAttribute("data-fudo-venta")) opcionesIr.fudoVenta = ir.getAttribute("data-fudo-venta");
        if (ir.getAttribute("data-fudo-resultado")) opcionesIr.fudoResultado = ir.getAttribute("data-fudo-resultado");
        if (ir.getAttribute("data-conservar-34") === "true") opcionesIr.conservar34 = true;
        irA(destinoIr, opcionesIr);
        return;
      }

      var selTodas = objetivo.closest("[data-sel-todas]");
      if (selTodas) {
        evento.preventDefault();
        toggleTodas(selTodas.getAttribute("data-sel-todas"));
        return;
      }

      var confirmarGrupoBtn = objetivo.closest("[data-grupo-confirmar]");
      if (confirmarGrupoBtn) {
        evento.preventDefault();
        if (!confirmarGrupoBtn.disabled) confirmarGrupo(confirmarGrupoBtn.getAttribute("data-grupo-confirmar"));
        return;
      }

      if (objetivo.closest("#pr19-confirmar")) {
        evento.preventDefault();
        irA("20", { conservarLote: true, sinResetLote: true });
        return;
      }

      if (objetivo.closest("#pr24-ver")) {
        evento.preventDefault();
        var b24 = document.getElementById("pr24-ver");
        if (b24 && !b24.disabled) {
          var sel24 = document.getElementById("pr24-cuenta-otra");
          var mot24 = document.getElementById("pr24-motivo");
          irA("25", {
            correccion: valorRadio("pr24-que-era") || "venta",
            cuenta: sel24 ? sel24.value : "",
            motivo: mot24 ? mot24.value.trim() : ""
          });
        }
        return;
      }

      if (objetivo.closest("#pr28-ver")) {
        evento.preventDefault();
        var b28 = document.getElementById("pr28-ver");
        if (b28 && !b28.disabled) {
          var sel28 = document.getElementById("pr28-cuenta-otra");
          var mot28 = document.getElementById("pr28-motivo");
          irA("27", {
            correccion: valorRadio("pr28-que-era") || "venta",
            cuenta: sel28 ? sel28.value : "",
            motivo: mot28 ? mot28.value.trim() : ""
          });
        }
        return;
      }

      if (objetivo.closest("#pr34-ver")) {
        evento.preventDefault();
        var b34 = document.getElementById("pr34-ver");
        if (b34 && !b34.disabled) {
          var sel34 = valorRadio("pr34-que-era");
          var mot34 = document.getElementById("pr34-motivo");
          fudoMotivo = (mot34 && mot34.value.trim()) || (fudoVenta === "1080" ? "El cliente sumó la propina al pago" : "La venta se cargó con la propina mal marcada");
          if (sel34 === "incluia" && fudoVenta === "1080") {
            var inp34 = document.getElementById("pr34-importe");
            var cent34 = parseImporteCentavos(inp34 ? inp34.value : "");
            if (cent34 == null || cent34 <= 0 || cent34 > FUDO_MAX) { sync34(); return; }
            fudoImporte = cent34;
            irA("36", { importeFudo: cent34 });
          } else if (sel34 === "consumo" && fudoVenta !== "1080") {
            fudoImporte = 120000;
            irA("35", { sinResetSeleccion: true });
          }
        }
        return;
      }

      if (objetivo.closest("#pr37-guardar")) {
        evento.preventDefault();
        var g37 = document.getElementById("pr37-guardado");
        if (g37) g37.hidden = false;
        var a37 = document.getElementById("pr37-aviso-confirmar");
        if (a37) a37.hidden = true;
        var acc37 = document.getElementById("pr37-acciones");
        if (acc37) acc37.hidden = true;
        nota("En la app se guarda la respuesta de la propina para esta venta. El día sigue sin confirmar.");
        return;
      }

      if (objetivo.closest("#pr23-confirmar")) {
        evento.preventDefault();
        var b23 = document.getElementById("pr23-confirmar");
        if (b23 && !b23.disabled) confirmar23();
        return;
      }

      if (objetivo.closest("#pr-unica-confirmar")) {
        evento.preventDefault();
        var bu = document.getElementById("pr-unica-confirmar");
        if (bu && !bu.disabled) confirmarUnica();
        return;
      }

      var altaSeguir = objetivo.closest(".js-alta-seguir");
      if (altaSeguir) {
        evento.preventDefault();
        var nAlta = altaSeguir.getAttribute("data-alta-form");
        var elegido = valorRadio("alta-propinas-" + nAlta);
        if (!elegido) {
          if (nAlta === "2") {
            irA("3");
          } else {
            var err = document.getElementById("pr-alta-error");
            if (err) {
              err.hidden = false;
              err.focus();
            }
          }
          return;
        }
        nota("En la app sigue al paso siguiente del alta con la respuesta guardada. Acá volvemos al Inicio para continuar el recorrido.");
        irA("1");
        return;
      }

      var grupo = objetivo.closest("[data-grupo]");
      if (grupo) {
        evento.preventDefault();
        var id = grupo.getAttribute("data-grupo");
        abiertos[id] = !abiertos[id];
        renderMenu();
        var deNuevo = document.querySelector('[data-grupo="' + id + '"]');
        if (deNuevo) deNuevo.focus();
        return;
      }

      var noop = objetivo.closest("[data-en-app]");
      if (noop) {
        evento.preventDefault();
        nota("En la app, " + noop.getAttribute("data-en-app") + ".");
      }
    });

    document.addEventListener("change", function (evento) {
      var objetivo = evento.target;
      if (!objetivo) return;

      if (objetivo.matches && objetivo.matches("[data-alta-opcion]")) {
        var err = document.getElementById("pr-alta-error");
        if (err) err.hidden = true;
        return;
      }

      if (objetivo.name === "unica-propinas") {
        var bu = document.getElementById("pr-unica-confirmar");
        if (bu) bu.disabled = false;
        return;
      }

      if (objetivo.matches && objetivo.matches("[data-tip-check]")) {
        var n = objetivo.getAttribute("data-tip-check");
        var id = objetivo.getAttribute("data-tip-id");
        var sel = seleccionGrupo[n] || [];
        var idx = sel.indexOf(id);
        if (objetivo.checked && idx === -1) sel.push(id);
        if (!objetivo.checked && idx !== -1) sel.splice(idx, 1);
        seleccionGrupo[n] = sel;
        syncGrupo(n);
        return;
      }

      if (objetivo.name === "no-es-propina" || objetivo.id === "pr23-cuenta-otra") {
        sync23();
        return;
      }

      if (objetivo.name === "pr24-que-era" || objetivo.id === "pr24-cuenta-otra") {
        sync24();
        return;
      }

      if (objetivo.name === "pr28-que-era" || objetivo.id === "pr28-cuenta-otra") {
        sync28();
        return;
      }

      if (objetivo.name === "pr34-que-era") {
        sync34();
      }
    });

    document.addEventListener("input", function (evento) {
      if (!evento.target) return;
      if (evento.target.id === "pr24-motivo") sync24();
      if (evento.target.id === "pr28-motivo") sync28();
      if (evento.target.id === "pr34-motivo" || evento.target.id === "pr34-importe") sync34();
    });

    document.addEventListener("keydown", function (evento) {
      if (evento.key === "Escape") {
        cerrarMenu();
        cerrarSelector();
      }
    });

    window.addEventListener("hashchange", function () {
      var h = (location.hash || "").replace(/^#/, "");
      if (h && h !== vistaActual) irA(h, { sinScroll: true });
    });

    ["24", "25", "26", "27", "28", "29", "30", "31", "32", "33"].forEach(function (n) {
      var v = document.querySelector('.vista[data-vista="' + n + '"]');
      if (v) ORIGINALES_CORR[n] = v.innerHTML;
    });

    var hash = (location.hash || "").replace(/^#/, "");
    irA(hash || "1", { sinScroll: true });
  });
})();
