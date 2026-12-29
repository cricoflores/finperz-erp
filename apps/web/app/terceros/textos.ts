import type { CuentaGeneralTerceros, ListaTerceros, SentidoSaldoTercero, TerceroLeido } from '@finperz/motor';

import { formatearCentavos } from '../formato-dinero';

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
export const absoluto = (centavos: string) => formatearCentavos(centavos.replace('-', '')).replace(' ', '\u00a0');
export const fechaCorta = (fecha: string) => fecha.split('-').reverse().join('/');
export const enlaceTercero = (rol: Rol, libro: string, id?: string) =>
  `${textos[rol].ruta}${id ? `/${id}` : ''}?libro=${encodeURIComponent(libro)}`;

export const enlaceAlta = (rol: Rol, libro: string) => enlaceTercero(rol, libro, 'nuevo');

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
