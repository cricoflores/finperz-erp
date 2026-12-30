import type { CuentaGeneralTerceros, DetalleAsientoLeido, FichaTercero, ListaTerceros, SentidoSaldoTercero, TerceroLeido } from '@finperz/motor';

import { formatearCentavos, nombreMes } from '../formato-dinero';
import type { TipoMovimiento } from './saldo-fecha';

export type Rol = TerceroLeido['rol'];

export const textos = {
  cliente: {
    ruta: '/clientes', plural: 'clientes', titulo: 'Clientes', singular: 'cliente', bajada: 'Lo que te deben tus clientes.', total: 'Te deben',
    ficha: 'Te debe', inicio: 'Lo que te deben', buscar: 'Nombre o contacto', dato: 'Contacto', aFavor: 'a favor de clientes', favorDe: 'del cliente',
    favorSaldo: 'A favor del cliente', deuda: 'con deuda', cero: 'No te debe nada.', vacio: 'Acá vas a ver cuánto te debe cada uno y desde cuándo.',
    primero: 'Cuando cargues el primero, su cuenta corriente se crea sola en el plan. Vos solo ponés el nombre: el resto lo ordena finperz.',
    ejemplo: 'Ej.: Coworking Ejemplo', previa: 'Cuando registres una venta a cuenta o un cobro,',
    contado: 'Las ventas cobradas en el momento no aparecen acá.', movimientos: 'Ventas a cuenta y cobros',
    calculo: 'El saldo se calcula solo: cada venta a cuenta suma y cada cobro resta.',
    suma: ['Venta a cuenta', 'Sube lo que te debe. Se registra cuando ocurre, una sola vez en Ventas.'],
    resta: ['Cobro', 'Baja lo que te debe. Entra en Caja, Banco o Mercado Pago y solo cancela la deuda: no se cuenta otra vez como venta.'],
    asientos: [['Clientes · nombre del cliente', 'Ventas'], ['Caja, Banco o Mercado Pago', 'Clientes · nombre del cliente']],
    aclaracion: 'El cobro no vuelve a sumar al semáforo del monotributo: la venta ya sumó cuando se registró.',
  },
  proveedor: {
    ruta: '/proveedores', plural: 'proveedores', titulo: 'Proveedores', singular: 'proveedor', bajada: 'Lo que les debés a tus proveedores.', total: 'Les debés',
    ficha: 'Le debés', inicio: 'Lo que les debés', buscar: 'Nombre, CUIT o qué le comprás', dato: 'Qué le comprás', aFavor: 'a favor nuestro', favorDe: 'nuestro',
    favorSaldo: 'A favor nuestro', deuda: 'por pagar', cero: 'No le debés nada.', vacio: 'Acá vas a ver cuánto le debés a cada uno y desde cuándo.',
    primero: 'Cargá el primero y su cuenta corriente se crea sola en el plan. Después, cada compra o pago se ordena en su ficha.',
    ejemplo: 'Ej.: Tostadero Ejemplo', previa: 'Cuando registres una compra, un servicio facturado sin pagar o un pago,',
    contado: 'Las compras pagadas en el momento no aparecen acá.', movimientos: 'Compras, servicios y pagos',
    calculo: 'El saldo se calcula solo: cada compra o servicio sin pagar suma y cada pago resta.',
    suma: ['Compra o servicio sin pagar', 'Sube lo que le debés. Se registra cuando ocurre, una sola vez en Compras o en el gasto.'],
    resta: ['Pago', 'Baja lo que le debés. Sale de Caja, Banco o Mercado Pago y solo cancela la deuda: no se cuenta otra vez como gasto.'],
    asientos: [['Compras o gasto', 'Proveedores · nombre del proveedor'], ['Proveedores · nombre del proveedor', 'Caja, Banco o Mercado Pago']],
    aclaracion: 'Un pago que después aparece en el extracto se cruza con este movimiento y no se registra de nuevo.',
  },
} as const;

// El espacio duro mantiene «$» y el número en el mismo renglón.
export const absoluto = (centavos: string | bigint) => formatearCentavos(String(centavos).replace('-', '')).replace(' ', '\u00a0');
export const fechaCorta = (fecha: string) => fecha.split('-').reverse().join('/');
export const enlaceTercero = (rol: Rol, libro: string, id?: string) =>
  `${textos[rol].ruta}${id ? `/${id}` : ''}?libro=${encodeURIComponent(libro)}`;

export const enlaceAlta = (rol: Rol, libro: string) => enlaceTercero(rol, libro, 'nuevo');

const rutasMovimiento = { cobro: 'cobro', pago: 'pago', compra_sin_pagar: 'compra' } as const;
export const enlaceMovimiento = (tipo: TipoMovimiento, libro: string, id: string) =>
  enlaceTercero(tipo === 'cobro' ? 'cliente' : 'proveedor', libro, `${id}/${rutasMovimiento[tipo]}`);

// Textos aprobados en docs/diseno/clientes-y-proveedores (estados 6, 7, 10 y 11). `deuda` y `queda` negativos son saldo a favor.
export const textosMovimiento = {
  cobro: {
    titulo: 'Registrar cobro', boton: 'Registrar cobro', miga: 'Cobro', importe: 'Importe que te paga', este: 'Este cobro', fecha: 'Fecha',
    parcial: 'Podés poner un importe menor que la deuda: es un cobro parcial.', queda: 'Queda por cobrar',
    cuenta: '¿Dónde entró el cobro?', sinCuenta: 'Elegí dónde entró el cobro.',
    cajaLocal: 'La caja que llevás en Fudo', cajaAdmin: 'El efectivo que manejás fuera de Fudo',
    enFudo: 'Cargá el cobro en Fudo como entrada de caja.',
    yaEsta: 'Si ya lo confirmaste como venta, no lo cargues de nuevo en Fudo.',
    baja: 'lo que te debe',
    nota: 'Entra en el medio elegido y baja la deuda. No se cuenta otra vez como venta.',
    notaFavor: 'Entra entero en la misma cuenta. La próxima venta a cuenta descuenta el saldo a favor sola, sin asiento aparte. Si le devolvés esa plata, no es un gasto ni cambia tus ventas: solo baja el saldo a favor.',
    exceso: (nombre: string, deuda: bigint, importe: bigint, favor: bigint) =>
      `${nombre} ${deuda > 0n ? `te debe ${absoluto(deuda)}` : deuda < 0n ? `ya tiene ${absoluto(deuda)} a favor` : 'no te debe nada'}. Si registrás ${absoluto(importe)}, entra entero en la misma cuenta y queda con saldo a favor del cliente por ${absoluto(favor)}. La próxima venta a cuenta lo descuenta sola, sin asiento aparte.`,
    descuenta: () => '',
  },
  pago: {
    titulo: 'Registrar pago', boton: 'Registrar pago', miga: 'Pago', importe: 'Importe que le pagás', este: 'Este pago', fecha: 'Fecha',
    parcial: 'Podés poner un importe menor que la deuda: es un pago parcial.', queda: 'Queda por pagar',
    cuenta: '¿De dónde salió el pago?', sinCuenta: 'Elegí de dónde salió el pago.',
    cajaLocal: 'La caja que llevás en Fudo', cajaAdmin: 'El efectivo que manejás fuera de Fudo',
    enFudo: 'Cargá el pago en Fudo como salida de caja.',
    yaEsta: 'Si ya lo confirmaste como gasto, no lo cargues de nuevo en Fudo.',
    baja: 'lo que le debés',
    nota: 'Sale entero de la misma cuenta y baja la deuda. No se cuenta otra vez como gasto.',
    notaFavor: 'Queda entero en la cuenta del proveedor como saldo a favor nuestro. La próxima compra sin pagar lo descuenta sola. Si te devuelve esa plata, no es una venta ni un ingreso: solo baja el saldo a favor.',
    exceso: (nombre: string, deuda: bigint, importe: bigint, favor: bigint) =>
      `${deuda > 0n ? `Le debés ${absoluto(deuda)} a ${nombre}` : deuda < 0n ? `Ya tenés ${absoluto(deuda)} a favor con ${nombre}` : `No le debés nada a ${nombre}`}. Si registrás ${absoluto(importe)}, entra entero en la misma cuenta y queda un saldo a favor nuestro por ${absoluto(favor)}. La próxima compra sin pagar lo descuenta sola.`,
    descuenta: () => '',
  },
  compra_sin_pagar: {
    titulo: 'Compra o servicio sin pagar', boton: 'Guardar compra o servicio', miga: 'Compra o servicio', importe: 'Importe de la compra o servicio',
    este: 'Esta compra', fecha: 'Fecha de la compra o servicio', parcial: '', queda: 'Queda por pagar',
    cuenta: '¿Qué compraste o qué servicio es?', sinCuenta: 'Elegí la cuenta de compras o de gasto.',
    nota: 'Suma a lo que le debés y se cuenta ahora, una sola vez, en la cuenta elegida. Cuando la pagues, no se cuenta otra vez como gasto.',
    notaFavor: '', exceso: () => '',
    descuenta: (nombre: string, deuda: bigint, queda: bigint) =>
      `Tenés ${absoluto(deuda)} a favor con ${nombre}. Esta compra lo descuenta y ${queda < 0n ? `te quedan ${absoluto(queda)} a favor` : queda > 0n ? `vas a quedar debiendo ${absoluto(queda)}` : 'la cuenta queda al día'}.`,
  },
} as const;

export const avisoCajaAdmin = (fecha: string, saldo: bigint) =>
  `La caja administración queda en ${formatearCentavos(saldo)} el ${fechaCorta(fecha).slice(0, 5)}. No había tanta plata ese día. Podés anotarlo igual, pero ${nombreMes(fecha.slice(0, 7)).split(' ')[0]} no se cierra hasta que anotes de dónde salió.`;

/** El aviso de éxito sale del asiento guardado y de la operación ya comprobada, no de lo que diga el enlace. */
export function avisoRegistrado(
  { nombre, cuenta_id: cuenta, saldo_centavos: saldo, sentido, movimientos }: FichaTercero, tipo: TipoMovimiento, asiento: DetalleAsientoLeido,
  cajaAdmin?: string | null,
): string | null {
  const movimiento = movimientos.find((m) => m.asiento_id === asiento.id);
  const otro = asiento.renglones.find((r) => r.cuenta_id !== cuenta);
  const otra = otro?.cuenta;
  if (!movimiento || !otra || asiento.revertido_por) return null;
  const importe = absoluto(movimiento.importe_centavos);
  const enCaja = otro.rol === 'caja_admin' && cajaAdmin ? ` En la caja administración deberían quedar ${formatearCentavos(cajaAdmin)}.` : '';
  if (tipo === 'cobro') {
    const queda = sentido === 'debe' ? `La deuda de ${nombre} baja a ${absoluto(saldo)}.` : sentido === 'al_dia' ? `La cuenta de ${nombre} queda al día.`
      : `La cuenta de ${nombre} queda con saldo a favor del cliente por ${absoluto(saldo)}. La próxima venta a cuenta lo descuenta sola, sin asiento aparte.`;
    return `Cobro registrado: ${importe} en ${otra}. ${queda} No se crea una venta nueva.${enCaja}`;
  }
  const compra = tipo === 'compra_sin_pagar';
  const queda = sentido === 'saldo_a_favor' ? `Queda un saldo a favor nuestro de ${absoluto(saldo)} con ${nombre}.`
    : sentido === 'al_dia' ? `La cuenta de ${nombre} queda al día.` : `La deuda con ${nombre} ${compra ? 'queda en' : 'baja a'} ${absoluto(saldo)}.`;
  return compra ? `Compra o servicio sin pagar registrado: ${importe} en ${otra}. ${queda}`
    : `Pago registrado: ${importe} desde ${otra}. ${queda} No se crea un gasto nuevo.${enCaja}`;
}

/** Nunca un negativo suelto: el saldo a favor se dice en palabras. */
export function saldoCorrido(rol: Rol, centavos: string, sentido: SentidoSaldoTercero): string {
  if (sentido === 'al_dia') return `${absoluto(centavos)} · Al día`;
  return sentido === 'saldo_a_favor' ? `${absoluto(centavos)} · ${textos[rol].favorSaldo}` : absoluto(centavos);
}

type Desde = Pick<TerceroLeido, 'rol' | 'sentido' | 'desde' | 'desde_tipo'>;

export function desdeEnLista({ sentido, desde, desde_tipo: tipo }: Desde): string {
  if (sentido === 'al_dia' || !desde) return 'Al día';
  const fecha = fechaCorta(desde);
  if (tipo === 'reclasificacion') return `Repartido el ${fecha}`;
  if (tipo === 'apertura') return `Saldo inicial (${fecha})`;
  if (sentido === 'saldo_a_favor') return `A favor desde el ${fecha}`;
  return `${sentido === 'debe' ? 'Debe' : 'Le debés'} desde el ${fecha}`;
}

export function desdeEnFicha({ rol, sentido, desde, desde_tipo: tipo }: Desde): string {
  if (sentido === 'al_dia' || !desde) return textos[rol].cero;
  const fecha = fechaCorta(desde);
  const favor = sentido === 'saldo_a_favor' ? ` · ${textos[rol].favorSaldo}` : '';
  if (tipo === 'reclasificacion') return `Saldo repartido el ${fecha} (es la fecha del reparto, no la de la deuda original)${favor}`;
  if (tipo === 'apertura') return `Desde la apertura (${fecha})${favor}`;
  return favor ? `Saldo a favor ${textos[rol].favorDe} desde el ${fecha}` : `Desde el ${fecha}`;
}

export function conteoActivos(rol: Rol, { total, con_deuda: deuda, a_favor: favor, al_dia: alDia }: ListaTerceros['activos']): string {
  return [`${total} ${total === 1 ? textos[rol].singular : textos[rol].plural}`, `${deuda} ${textos[rol].deuda}`, ...(favor > 0 ? [`${favor} a favor`] : []), `${alDia} al día`].join(' · ');
}

/** Saldo de la cuenta general, si lo hay: importe absoluto y, si es contrario, a favor de quién. */
export function sinRepartir(rol: Rol, general: CuentaGeneralTerceros | null) {
  if (!general || general.sentido === 'al_dia') return null;
  const contrario = general.sentido === 'saldo_a_favor';
  return { ...general, contrario, importe: `${absoluto(general.saldo_centavos)}${contrario ? ` ${textos[rol].aFavor}` : ''}` };
}
