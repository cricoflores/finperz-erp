#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
comprobar_arbol_limpio() {
  local estado
  estado=$(git status --porcelain)
  if [[ -n "$estado" ]]; then
    echo 'Los controles de acceso requieren un árbol de Git limpio.' >&2
    return 1
  fi
}
comprobar_arbol_limpio

mkdir -p .cache
temporal=$(mktemp -d "$PWD/.cache/controles-acceso.XXXXXXXX")
compilacion=apps/web/.next
compilacion_preparada=false
parche_aplicado=false
restaurar() {
  if [[ "$parche_aplicado" == true ]]; then
    git checkout -- .
    parche_aplicado=false
  fi
}
limpiar() {
  restaurar
  if [[ "$compilacion_preparada" == true && -d "$compilacion" ]]; then
    mv "$compilacion" "$temporal/compilacion-del-control"
  fi
  if [[ -d "$temporal/compilacion-original" ]]; then
    mv "$temporal/compilacion-original" "$compilacion"
  fi
  rm -rf -- "$temporal"
}
trap limpiar EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Conservá la compilación normal y las capturas de la suite completa.
if [[ -d "$compilacion" ]]; then
  mv "$compilacion" "$temporal/compilacion-original"
fi
compilacion_preparada=true

probar_control() {
  local parche=$1 titulo=$2 comprobacion=$3
  shift 3
  local informe="$temporal/$parche.json"
  echo "Control negativo: $titulo"
  git apply "tests/acceso/controles/$parche.patch"
  parche_aplicado=true
  pnpm build

  if PLAYWRIGHT_JSON_OUTPUT_FILE="$informe" pnpm exec playwright test -g "$titulo" \
    --reporter=list,json --output="$temporal/resultados-$parche"; then
    echo "La prueba siguió verde al aplicar $parche.patch." >&2
    return 1
  fi

  # Un fallo de arranque, de compilación o de otra comprobación no demuestra la protección.
  node --input-type=module - "$informe" "$comprobacion" "$@" <<'JS'
import { readFileSync } from 'node:fs';

const [, , ruta, primera, ...otras] = process.argv;
const { errors, stats, suites } = JSON.parse(readFileSync(ruta, 'utf8'));
function resultados(suite) {
  return [
    ...(suite.specs ?? []).flatMap((spec) => spec.tests.map((test) => test.results[0])),
    ...(suite.suites ?? []).flatMap(resultados),
  ];
}
const fallos = suites.flatMap(resultados);
const comprobaciones = [primera, ...otras];
const mensajes = fallos.flatMap((resultado) => resultado.errors.flatMap(({ message }) => message?.split('\n') ?? []));
if (errors.length || !stats.unexpected || stats.unexpected !== fallos.length || stats.unexpected > comprobaciones.length ||
    stats.expected || stats.skipped || stats.flaky ||
    fallos.some((resultado) => resultado.status !== 'failed') ||
    comprobaciones.some((control) => !mensajes.includes('Error: ' + control))) {
  throw new Error('Playwright no falló en las comprobaciones esperadas: ' + comprobaciones.join(', '));
}
JS

  restaurar
  printf 'ROJO esperado: %s\n' "$comprobacion" "$@"
}

probar_control aal2 '1 · La contraseña sola' 'La contraseña sola debe llevar al segundo factor.'
probar_control fzia '5 · La clave de asistente' 'El formulario rechaza fzia_ como contraseña.'
probar_control salir '4 · Salir borra la sesión' 'Salir borra las cookies de sesión.'
probar_control recorrido '8 · Sin sesión' 'Sin sesión, el recorrido manda a entrar.'
probar_control estructura-pendiente '9 · Paso 4: sin estructura' 'Sin estructura, el inicio lleva al paso 4.'
probar_control estructura-orden '10 · Paso 4' 'Un negocio sin paso 3 vuelve a Tu negocio.'
probar_control estructura-locales '14 · Paso 4' 'Al editar se conservan los 6 locales guardados.'
probar_control estructura-porcentaje '15 · Paso 4' 'Un porcentaje inválido no se guarda.'
probar_control resumen-fiscal-adicional '16 · Resumen' 'La empresa adicional sin CUIT muestra el pendiente fiscal.'
probar_control estructura-glovo '17 · Paso 4' 'Un canal de delivery ya guardado no se descarta al editar otro campo.'
probar_control resumen-fiscal-con-cuit '18 · Resumen' 'La empresa adicional con CUIT pero sin condición fiscal muestra el pendiente fiscal.'
probar_control estructura-cantidad-decimal '19 · Paso 4' 'Una cantidad decimal de locales no se trunca ni se guarda.'
probar_control tablero-sin-abrir '2 · Con el libro sin abrir' 'Con el libro sin abrir, el inicio lleva al primer día.'
probar_control tablero-boton '3 · Libro abierto sin pendientes' 'Con Fudo, el botón de Inicio lleva a Importar Fudo.'
probar_control tablero-stock '4 · Con stock y datos fiscales' 'El stock para después aparece como pendiente.'
probar_control tablero-profesional '7 · Profesional invitado' 'El profesional ve el aviso de que no aprueba el cierre.'
probar_control bandeja 'Bandeja · (corregir y confirmar|decisiones de consumo interno|desvío de Mercado Pago)' \
  'El menú cuenta las tres propuestas del negocio.' \
  'La propuesta de consumo muestra la decisión afirmativa aprobada.' \
  'La propuesta de consumo muestra la decisión negativa aprobada.' \
  'La anulación muestra el aviso aprobado antes de descartar.' \
  'La pantalla muestra el aviso que calcula el motor.' \
  'El aviso no ofrece acciones contables.'
probar_control regla-pregunta-perdida '#471 · pregunta, muestra' 'La pregunta sigue aunque la lista se recargue.'
probar_control regla-afirma-confirmados '#471 · pregunta, muestra' 'El resultado aclara que siguen sin confirmar.'
probar_control regla-clave-nueva '#471 · ante un error' 'Reintentar con la misma clave devuelve el mismo resultado.'
probar_control grupo-sin-recarga '#484 · si el grupo cambió' 'Ante un conflicto se ve la lista actualizada.'
probar_control grupo-duplicado '#484 · enseñar, abrir' 'Un movimiento del grupo no se repite de a uno.'
probar_control grupo-sin-pospuestos '#484 · con más de 50' 'La segunda tanda se confirma con los mismos pospuestos.'
probar_control grupo-resolver-solo-lectura '#484 · un frenado' 'Quien solo mira no ve «Resolver aparte».'
probar_control grupo-resolver-destildes '#484 · un destildado' 'El otro sigue destildado.'
probar_control grupo-lote-pagina '#484 · un lote' 'El lote mira la misma página que se ve.'
probar_control movimientos-mayor-resultado 'R1-D · Movimientos' \
  'El detalle del asiento muestra el nombre de quien confirmó y el correo en el tooltip.' \
  'El asiento confirmado por un exmiembro muestra Exmiembro sin nombre ni correo.' \
  'El listado de asientos no devuelve el correo cuando falta el nombre.' \
  'El asiento importado muestra archivo, renglón y quién confirmó.' \
  'La cuenta base renombrada muestra su nombre original.' \
  'La cuenta no renombrada no muestra nombre original.' \
  'El resultado del mes muestra las propinas aparte sin sumarlas a ventas.' \
  'El filtro hasta excluye asientos posteriores a la fecha elegida.' \
  'La búsqueda de texto escapa los comodines % y _.' \
  'El mayor rechaza cuentas no imputables.' \
  'El mayor rechaza una cuenta de otro libro del mismo dueño.' \
  'El resultado del mes excluye propuestas descartadas del conteo de pendientes.'
probar_control mayor-haber-rojo 'Mayor · debe, haber y saldo por naturaleza' 'Las celdas del Haber se muestran sin color de alerta.'
probar_control mayor-sin-leyenda 'Mayor · debe, haber y saldo por naturaleza' 'El saldo al cierre identifica si el saldo es contrario.'
probar_control mayor-sin-naturaleza 'Mayor · debe, haber y saldo por naturaleza' 'El saldo anterior de la tarjeta respeta la naturaleza.'
probar_control mayor-tipo 'Mayor · debe, haber y saldo por naturaleza' 'La regularizadora respeta su naturaleza acreedora aunque sea activo.'
probar_control mayor-leyendas-invertidas 'Mayor · debe, haber y saldo por naturaleza' 'El saldo al cierre identifica si el saldo es contrario.'
probar_control google-boton-apagado '1 · Interruptor de Google apagado por defecto' 'Con el interruptor apagado, el botón de Google queda desactivado.'
probar_control cuit-sin-formato 'R0-133 · Campo CUIT' 'El campo CUIT formatea 20123456786 como 20-12345678-6.'
probar_control cuit-sin-validacion-digito 'R0-133 · Campo CUIT' 'Con dígito verificador inválido muestra aviso y no manda el formulario.'
probar_control cuit-envia-guiones 'R0-133 · Campo CUIT' 'El formulario envía el CUIT de 11 dígitos sin guiones al motor.'
probar_control cuit-digito-12 'R0-133 · Campo CUIT' 'Con más de 11 dígitos muestra aviso y no guarda otro CUIT válido.'
probar_control cuit-sin-arrastre 'R0-133 · Campo CUIT' 'El campo CUIT bloquea arrastrar o soltar texto con el mouse.'
probar_control cuit-sin-arrastre-salida 'R0-133 · Campo CUIT' 'El campo CUIT no permite arrastrar dígitos hacia otro campo.'
probar_control cuit-cursor-pegado 'R0-133 · Campo CUIT' 'Después de pegar sobre un guion sin cambiar dígitos, el cursor queda justo después de lo pegado.'
probar_control cuit-suprimir-guion 'R0-133 · Campo CUIT' 'Suprimir frente a un guion borra el dígito siguiente sin trabarse.'
probar_control cuit-negocio-precarga 'R0-133 · Campo CUIT' 'En Tu negocio, la empresa adicional muestra su CUIT guardado con guiones.'
probar_control mis-finanzas-codigo-visible 'R1b · Mis finanzas:' 'Ningún código de cuenta debe aparecer visible en Mis finanzas.'
probar_control mis-finanzas-vocabulario-debe 'R1b · Mis finanzas:' 'No debe aparecer vocabulario contable en Mis finanzas.'
probar_control mis-finanzas-sin-aviso-reversa-otro '#518 · Reversa en Mis finanzas' 'El titular ve el aviso de reversa en Mis finanzas.'
probar_control mis-finanzas-reversa-sin-confirmacion '#518 · Reversa en Mis finanzas' 'Confirmar la reversa revierte el movimiento personal y quita el aviso.'
probar_control socios-pregunta-oculta '133 · cada forma pregunta por socios' 'La pregunta de socios aparece también a nombre propio.'
probar_control resumen-cuit-sin-guiones '149-1 · Punta a punta' 'En el resumen el CUIT se muestra formateado con guiones.'
probar_control primer-dia-sin-resultados-anteriores '149-2 · Apertura descuadrada' 'Con resultados anteriores descuadrados, el motor rechaza la apertura.'
probar_control primer-dia-pendientes-no-atomicos '149-2 · Apertura descuadrada' 'El rechazo no debe dejar creados el mapa ni el stock.'
probar_control primer-dia-regularizadora-como-pasivo '149-3 · B1/B2' 'La amortización acumulada resta de lo que tenés.'
probar_control primer-dia-moneda-extranjera-afirma-cuadre '149-4 · B3' 'Sin cotización vigente hay exactamente un aviso USD y la pantalla no afirma el cuadre.'
probar_control primer-dia-usd-sin-conversion '57-USD' 'El préstamo USD convertido entra en el cuadre con su fuente.'
probar_control mapa-destino-omitido '57-1 · Paso 5: mapa completo' 'El banco destino elegido para Payway debe guardarse en el mapa.'
probar_control mapa-contador-inflado '57-1 · Paso 5: mapa completo' 'El contador del mapa cuenta solo los controles activos, sin sumar los anotados.'
probar_control stock-cantidad-invalida '57-2 · Paso 6: cantidad negativa' 'Una cantidad negativa o con más de 3 decimales marca el campo inválido.'
probar_control stock-sin-enlace-tablero '57-4 · Paso 6: lo cargo después' 'El pendiente de stock del tablero enlaza a cargar el stock inicial.'
probar_control stock-condicion-hoy '57-6 · Paso 6: B1 condición fiscal a la fecha de arranque' 'La leyenda de IVA usa la condición fiscal de la fecha de arranque.'
probar_control stock-campos-vacios '57-7 · Paso 6: B2 campos vacíos no guardan cero' 'El costo unitario vacío no se guarda como cero.'
probar_control plan-cuentas-sin-filtro-desactivadas 'Plan de cuentas · filtro de desactivadas' 'El filtro de desactivadas viene desmarcado y oculta la cuenta inactiva.'
probar_control plan-cuentas-sin-ocultar-item 'Plan de cuentas · fijo en Configuración y fuera de Personalizar menú' 'Inteligencia artificial sigue oculta cuando el menú la oculta.'
probar_control plan-cuentas-grupo-activo-sin-hijas 'Plan de cuentas · grupo activo con todas sus hijas desactivadas' 'Un grupo activo con todas sus hijas desactivadas sigue visible con Sin cuentas.'
probar_control plan-cuentas-acciones-solo-lectura 'Plan de cuentas · cambio de empresa y solo lectura' 'En solo lectura tampoco aparecen botones en el detalle.'
probar_control plan-cuentas-acciones-protegida 'Plan de cuentas · árbol, búsqueda, detalle y Libro mayor en claro y oscuro' 'Una cuenta mínima protegida no ofrece Renombrar ni Desactivar.'
probar_control fudo-pasos-solo-lectura '310 · Con solo ver' 'Sin permiso para confirmar no aparece la subida.'
probar_control fudo-pasos-salteo-ya-importado '310 · Saltear algo ya importado' 'Saltear Ventas ya importadas para el mes no avisa que faltan.'
probar_control fudo-pasos-archivo-equivocado '310 · Un archivo equivocado' 'El archivo de otro paso dice en cuál va.'
probar_control fudo-pasos-clave-nueva '310 · Si se corta la conexión' 'Reintentar tras un corte devuelve la misma importación.'
probar_control fudo-anteriores-sin-aviso '331 · Un archivo mixto' 'Lo anterior al inicio se avisa en su propia sección.'
probar_control condicion-lectura-hoy '395-B · cargar la condición anterior sin perder' 'La frase mira la condición que cubre el día nuevo, no la actual.'
probar_control condicion-saldos-perdidos '395-B · cargar la condición anterior sin perder' 'Los saldos escritos siguen al volver de la condición.'
probar_control condicion-hasta-vigente '395-B · una condición que no cubre el día' 'Al reabrir, «Hasta» sale de la primera condición registrada.'
probar_control condicion-sin-aviso-stock '395-B · una condición que no cubre el día' 'Si cambia el criterio, se avisa que hay que revisar el stock.'
probar_control condicion-ri-confirmable '395-B · Responsable Inscripto: no se guarda' 'Si la única condición es Responsable Inscripto no se ofrece confirmar.'
probar_control condicion-asume-vacio '395-B · el servidor rechaza vacíos' 'El servidor rechaza una condición vacía en vez de asumir una.'
probar_control condicion-freno-solo-dia-nuevo '395-B · un día intermedio que frena' 'Frena cualquier día que se suma, no solo el día nuevo.'
probar_control no-inscripto-recordatorio '429 · Cambiar de empresa en Inicio' 'El recordatorio de Inicio distingue a quien todavía no está inscripto.'
probar_control conteo-stock-vacio-como-cero 'Conteo de stock · cargar, ver el costo, guardar y corregir a 1280 px' 'Un casillero vacío no cuenta como cero.'
probar_control conteo-stock-frena-cierre 'Conteo de stock · cambia mientras contás' 'El stock sin contar avisa, pero no frena el cierre.'
probar_control conteo-stock-sin-aviso-revisar 'Conteo de stock · cambia mientras contás' 'El cierre avisa qué stock hay que revisar.'
probar_control terceros-degradacion-amplia '490 · Base sin actualizar' 'Un error de permisos no se tapa con el aviso de base sin actualizar.'
probar_control terceros-netea-favor '490 · Listas' 'El saldo a favor no se resta de «Te deben».'
probar_control terceros-reparto-como-debe '490 · Cuenta general sin repartir' 'Después de un reparto la lista dice «Repartido», no «Debe desde».'
probar_control terceros-signo-proveedor '490 · Fichas' 'En proveedores la compra suma y el pago resta.'
probar_control terceros-alta-solo-lectura '491 · Profesional de solo lectura' 'Sin ser la persona dueña no hay formulario de alta.'
probar_control terceros-selector-cuenta-inactiva '491 · Alta de proveedor' 'Una cuenta desactivada no se ofrece.'
probar_control terceros-desactivar-con-saldo '491 · Desactivar y reactivar' 'Con saldo no se ofrece desactivar.'
probar_control terceros-exceso-sin-casilla '492 · Cobro mayor que la deuda' 'Sin marcar la casilla no se puede confirmar el exceso.'
probar_control terceros-fecha-frena-o-falta '492 · Fecha anterior a la deuda' 'El aviso por fecha no frena el guardado.'
probar_control terceros-medio-acreditar '492 · Cobro parcial' 'Una cuenta a acreditar no se ofrece.'
probar_control terceros-compra-preselecciona-inactiva '492 · Cuenta habitual desactivada' 'Una cuenta habitual desactivada no queda elegida.'
probar_control reinicio-interruptor-prendido '497 · Apagado por defecto' 'Sin prender el interruptor, la opción no aparece en el menú.'
probar_control reinicio-visible-no-dueno '497 · Quien no es dueño' 'Quien no es dueño no ve la opción en el menú.'
probar_control reinicio-fudo-deja-seguir '497 · Sin los archivos de Fudo' 'Sin los archivos guardados no se pasa a confirmar.'
probar_control reinicio-clave-nueva-en-reintento '497 · Solo los movimientos' 'Después de un corte se repite el mismo pedido.'
probar_control reinicio-omite-por-completar '497 · Elegir y ver qué sale' 'Antes de confirmar se ve qué hay que completar después.'
probar_control reinicio-direccion-saltea-pasos '497 · La dirección no saltea pasos' 'La dirección sola no saltea los pasos.'
probar_control stock-mes-sin-enviar '508 · Empezar a llevar stock' 'Se guarda el mes elegido.'
probar_control stock-mes-saldo-de-hoy '508 · Cervezas desde el mes' 'El disponible es el del mes elegido, no el de hoy.'
probar_control stock-mes-sin-aviso-compras '508 · Empezar a llevar stock' 'Avisa qué compras anteriores quedan como costo.'
probar_control stock-mes-sin-freno '508 · Empezar a llevar stock' 'Sin contar el mes anterior no se pasa stock.'
probar_control terceros-caja-local-deja-cargar '515 · Ficha: caja local y caja administración' 'Con Caja local no se escribe el importe.'
probar_control terceros-caja-admin-frena-negativo '515 · Ficha: caja local y caja administración' 'El aviso de caja administración no frena el guardado.'
probar_control bandeja-filtro-caja-local '515 · Bandeja filtrada a la caja local' 'El filtro de caja local oculta los movimientos de la caja administración.'
probar_control cierre-caja-admin-sin-control '515 · Cierre con día negativo y nota del saldo inicial' 'El cierre controla la caja administración sin días en negativo.'
probar_control varios-socio-sin-cuenta-personal '#518 · Estados 8 y 9' 'El titular con «Mis finanzas» no envía sin elegir cuenta personal.'
probar_control varios-carga-otro-muestra-personal '#518 · Estado 10' 'Cargar por otra persona no muestra datos personales.'
probar_control varios-desde-cierre-precarga '#518 · Estado 14: desde el cierre' 'El formulario desde el Cierre abre vacío.'
probar_control varios-pase-frena-negativo '#518 · Estados 11 y 12' 'El aviso de caja administración no frena el pase.'
comprobar_arbol_limpio
