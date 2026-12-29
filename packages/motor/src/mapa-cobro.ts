export type NodoCobro = { nombre: string; cuenta_id: string | null; cuenta_codigo: string | null; cuenta_nombre: string | null };
export type ControlCobro = {
  id: string; desde: number; hasta: number; titulo: string; recorrido: 'R1' | 'R2'; fuentes: string[]; estado: 'pendiente';
};
export type CaminoCobro = { canal: string; nombre: string; nodos: NodoCobro[]; flechas: ControlCobro[] };
export type EstructuraMapaCobro = { punto_venta: string | null; bancos: string[]; cobros: string[]; delivery: string[] };
export type CuentaUsoMixtoMapa = { nombre: string };
export type CuentaPlanMapa = { rol?: string | null; codigo: string; nombre: string; tipo_cuenta?: string | null };

export function tableroDelMapa(caminos: CaminoCobro[] | null) {
  const controles = (caminos ?? []).flatMap(({ flechas }) => flechas);
  return { cantidad_controles: controles.length, controles };
}

const ORDEN_CANALES = [
  'efectivo', 'transferencia', 'mercado_pago', 'payway', 'getnet', 'nave',
  'pedidosya', 'rappi', 'uber_eats', 'mercado_pago_delivery',
] as const;
const CATALOGO_COBRO: Record<string, { rol: string; nombre: string; titulo: string }> = {
  payway: { rol: 'cobro_payway', nombre: 'Payway a acreditar', titulo: 'Payway' },
  getnet: { rol: 'cobro_getnet', nombre: 'Getnet a acreditar', titulo: 'Getnet' },
  nave: { rol: 'cobro_nave', nombre: 'Nave a acreditar', titulo: 'Nave' },
  mercado_pago_delivery: { rol: 'mp_delivery_a_acreditar', nombre: 'Mercado Pago Delivery a acreditar', titulo: 'Mercado Pago Delivery' },
  pedidosya: { rol: 'cobro_pedidosya', nombre: 'PedidosYa a acreditar', titulo: 'PedidosYa' },
  rappi: { rol: 'cobro_rappi', nombre: 'Rappi a acreditar', titulo: 'Rappi' },
  uber_eats: { rol: 'cobro_uber_eats', nombre: 'Uber Eats a acreditar', titulo: 'Uber Eats' },
};
const CANALES_CON_BANCO = new Set([
  'efectivo', 'transferencia', 'mercado_pago', 'payway', 'getnet', 'nave', 'pedidosya', 'rappi', 'uber_eats',
]);
// Los únicos canales que aceptan un banco en destinos: nunca mercado_pago_delivery ni uso_mixto_*.
export const aceptaBancoDestino = (canal: string) => CANALES_CON_BANCO.has(canal);
/** Un control ya funciona en la app cuando no es de un recorrido posterior. */
export const controlYaFunciona = (control: Pick<ControlCobro, 'recorrido'>) => control.recorrido === 'R1';

type CuentaMapa = { codigo: string; nombre: string };
type FlechaDef = [titulo: string, recorrido: 'R1' | 'R2', fuentes: string[]];

const nodo = (nombre: string, cuenta?: CuentaMapa | null): NodoCobro => ({
  nombre, cuenta_id: null, cuenta_codigo: cuenta?.codigo ?? null, cuenta_nombre: cuenta?.nombre ?? null,
});
const camino = (canal: string, nombre: string, nodos: NodoCobro[], flechas: FlechaDef[]): CaminoCobro => ({
  canal, nombre, nodos,
  flechas: flechas.map(([titulo, recorrido, fuentes], indice) => ({
    id: `${canal}:${indice + 1}`, desde: indice, hasta: indice + 1, titulo, recorrido, fuentes, estado: 'pendiente',
  })),
});

// Espeja los canales, nodos y controles de finperz_privado.guardar_mapa_cobro sin escribir en la base.
export function previsualizarMapaCobro(
  estructura: EstructuraMapaCobro,
  cuentasUsoMixto: CuentaUsoMixtoMapa[] = [],
  destinos: Record<string, string> = {},
  plan: CuentaPlanMapa[] = [],
) {
  const porRol = (rol: string): CuentaMapa | null => {
    const cuenta = plan.find((c) => c.rol === rol);
    return cuenta ? { codigo: cuenta.codigo, nombre: cuenta.nombre } : null;
  };
  const porCanal = (canal: string): CuentaMapa | null => {
    const def = CATALOGO_COBRO[canal];
    const cuenta = plan.find((c) => c.rol === def.rol);
    return cuenta ? { codigo: cuenta.codigo, nombre: cuenta.nombre } : null;
  };
  const cuentaQr = (): CuentaMapa | null => {
    const cuenta = plan.find((c) => c.tipo_cuenta === 'pasarela_cobro' && c.rol == null);
    return cuenta ? { codigo: cuenta.codigo, nombre: cuenta.nombre } : null;
  };
  const caja = porRol('caja');
  const bancos = porRol('bancos_plataformas');
  const ventasDelivery = porRol('ventas_delivery');
  const retiros = porRol('retiros_titular');
  const fuente = estructura.punto_venta === 'fudo' ? 'fudo' : 'venta_manual';
  const venta = nodo(fuente === 'fudo' ? 'Venta en Fudo' : 'Venta cargada a mano');
  const billetera = nodo('Mercado Pago disponible', bancos);
  const liquidacion = nodo('Liquidación');
  const bancoNodo = (canal: string) => {
    const elegido = destinos[canal] && estructura.bancos.includes(destinos[canal]) ? destinos[canal] : estructura.bancos[0];
    return nodo(elegido ?? 'Banco por definir', elegido === estructura.bancos[0] ? bancos : null);
  };
  const canales = ORDEN_CANALES.filter((canal) => estructura.cobros.includes(canal) || estructura.delivery.includes(canal)
    || (canal === 'mercado_pago' && (estructura.cobros.includes('mercado_pago_qr') || estructura.cobros.includes('mercado_pago_point'))));
  const caminos: CaminoCobro[] = [];
  for (const canal of canales) {
    if (canal === 'efectivo') {
      caminos.push(camino(canal, 'Efectivo', [venta, nodo('Caja', caja), bancoNodo(canal)], [
        ['Caja contada contra el efectivo de ventas', 'R1', [fuente, 'conteo_caja']],
        ['Depósitos de caja contra el extracto del banco', 'R2', ['depositos_caja', 'extracto_bancario']],
      ]));
    } else if (canal === 'transferencia') {
      caminos.push(camino(canal, 'Transferencias', [venta, bancoNodo(canal)], [
        ['Transferencias de ventas contra el extracto del banco', 'R2', [fuente, 'extracto_bancario']],
      ]));
    } else if (canal === 'mercado_pago') {
      caminos.push(camino(canal, 'Mercado Pago · QR y Point', [venta, nodo('QR y Point a acreditar', cuentaQr()), billetera, bancoNodo(canal)], [
        ['Cobros con punto de venta contra el reporte de Mercado Pago', 'R2', [fuente, 'reporte_mercado_pago']],
        ['Liberaciones contra el saldo disponible de la billetera', 'R2', ['reporte_mercado_pago', 'saldo_disponible_mp']],
        ['Retiros de la billetera contra el extracto del banco', 'R2', ['reporte_mercado_pago', 'extracto_bancario']],
      ]));
    } else if (canal === 'payway' || canal === 'getnet' || canal === 'nave') {
      const def = CATALOGO_COBRO[canal];
      caminos.push(camino(canal, def.titulo, [venta, nodo(def.nombre, porCanal(canal)), liquidacion, bancoNodo(canal)], [
        ['Ventas contra lotes del procesador, día por día', 'R2', [fuente, `lotes_${canal}`]],
        ['Cuadre de la liquidación y tope de arancel', 'R2', [`liquidacion_${canal}`]],
        ['Neto del procesador contra lo acreditado en el banco', 'R2', [`liquidacion_${canal}`, 'extracto_bancario']],
      ]));
    } else {
      const def = CATALOGO_COBRO[canal], esDeliveryMp = canal === 'mercado_pago_delivery';
      caminos.push(camino(canal, def.titulo, [
        nodo(`Venta en ${def.titulo}`, ventasDelivery), nodo(def.nombre, porCanal(canal)), liquidacion,
        esDeliveryMp ? billetera : bancoNodo(canal),
      ], [
        ['Ventas contra el reporte de la plataforma', 'R2', ['ventas_libro', `reporte_${canal}`]],
        ['Cuadre y antigüedad de lo pendiente de la plataforma', 'R2', [`liquidacion_${canal}`]],
        esDeliveryMp
          ? ['Neto de Delivery contra créditos de su origen en la billetera', 'R2', [`liquidacion_${canal}`, 'reporte_mercado_pago']]
          : ['Neto de la plataforma contra lo acreditado en el banco', 'R2', [`liquidacion_${canal}`, 'extracto_bancario']],
      ]));
    }
  }
  cuentasUsoMixto.forEach((mixta, indice) => {
    caminos.push(camino(`uso_mixto_${indice + 1}`, mixta.nombre, [nodo(mixta.nombre), nodo('Negocio o cuenta particular', retiros)],
      [['Todos los movimientos clasificados', 'R2', ['bandeja_uso_mixto']]]));
  });
  return { caminos, ...tableroDelMapa(caminos) };
}
