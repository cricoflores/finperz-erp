export type DetalleDescalce = Readonly<{
  apertura_centavos: string;
  entradas_centavos: string;
  devoluciones_centavos: string;
  pendientes_centavos: string;
  manual_negocio_centavos: string;
  manual_negocio_cantidad: number;
  manual_personal_centavos: string;
  manual_personal_cantidad: number;
}>;

const PALABRAS_DESCALCE = {
  inversion_negocios: { entradas: 'aportes', pendientes: 'aportes todavía no anotados en «Mis finanzas»', manual: 'Capital' },
  prestamos_a_negocios: { entradas: 'préstamos', pendientes: 'préstamos todavía no anotados en «Mis finanzas»', manual: 'Deudas con socios' },
  deudas_con_negocios: { entradas: 'préstamos recibidos', pendientes: 'préstamos todavía no anotados en «Mis finanzas»', manual: 'Préstamos y cuentas de socios' },
} as const;

const numeroAr = new Intl.NumberFormat('es-AR');
const pesosDescalce = (centavos: bigint) => {
  const negativo = centavos < 0n;
  const absoluto = negativo ? -centavos : centavos;
  return `${negativo ? '− ' : ''}$ ${numeroAr.format(absoluto / 100n)},${(absoluto % 100n).toString().padStart(2, '0')}`;
};

/** Comprueba con BigInt que el detalle cierre contra el esperado al centavo; si no cierra, no hay detalle (G6). */
export function verificarDetalleDescalce(cuenta: {
  rol: 'inversion_negocios' | 'prestamos_a_negocios' | 'deudas_con_negocios';
  despues_centavos: string;
  detalle?: DetalleDescalce | null;
}): Readonly<{ texto: string; motivo: string }> | null {
  const d = cuenta.detalle;
  if (!d) return null;
  const apertura = BigInt(d.apertura_centavos);
  const entradas = BigInt(d.entradas_centavos);
  const devoluciones = BigInt(d.devoluciones_centavos);
  const pendientes = BigInt(d.pendientes_centavos);
  const manualNegocio = BigInt(d.manual_negocio_centavos);
  const manualPersonal = BigInt(d.manual_personal_centavos);
  if (apertura + entradas - devoluciones - pendientes + manualNegocio !== BigInt(cuenta.despues_centavos)) return null;
  const p = PALABRAS_DESCALCE[cuenta.rol];
  const partes = [
    `apertura ${pesosDescalce(apertura)}`,
    `+ ${p.entradas} ${pesosDescalce(entradas)}`,
    `− devoluciones ${pesosDescalce(devoluciones)}`,
  ];
  if (pendientes > 0n) partes.push(`− ${p.pendientes} ${pesosDescalce(pendientes)}`);
  if (pendientes < 0n) partes.push(`+ devoluciones pendientes en «Mis finanzas» ${pesosDescalce(-pendientes)}`);
  if (d.manual_negocio_cantidad > 0) {
    partes.push(`${manualNegocio < 0n ? '−' : '+'} cargado a mano en ${p.manual} ${pesosDescalce(manualNegocio < 0n ? -manualNegocio : manualNegocio)}`);
  }
  partes.push(`= ${pesosDescalce(BigInt(cuenta.despues_centavos))}`);
  const razones: string[] = [];
  if (d.manual_negocio_cantidad > 0) {
    razones.push(manualNegocio > 0n ? `${pesosDescalce(manualNegocio)} cargados a mano en ${p.manual}`
      : manualNegocio < 0n ? `cargas a mano en ${p.manual} que restan ${pesosDescalce(-manualNegocio)}`
      : `cargas a mano en ${p.manual} que se compensan`);
  }
  if (d.manual_personal_cantidad > 0) {
    razones.push(manualPersonal > 0n ? `${pesosDescalce(manualPersonal)} cargados a mano en «Mis finanzas»`
      : manualPersonal < 0n ? `cargas a mano en «Mis finanzas» que restan ${pesosDescalce(-manualPersonal)}`
      : 'cargas a mano en «Mis finanzas» que se compensan');
  }
  const motivo = razones.length > 0
    ? `No se corrige sola porque hay ${razones.join(' y ')}. Revisá esos movimientos.`
    : 'No se corrige sola: la diferencia no tiene una explicación conocida. Revisá los movimientos de esa cuenta en los dos libros.';
  return { texto: partes.join(' '), motivo };
}

export type CuentaDescalce = {
  rol: 'inversion_negocios' | 'prestamos_a_negocios' | 'deudas_con_negocios';
  cuenta: string;
  causa: 'A' | 'B' | 'C';
  despues_centavos: string;
  detalle?: DetalleDescalce | null;
};

/** Motivo de la diferencia sin corregir: solo cuentas de causa C; con varias cuentas, cada motivo nombra la suya. */
export function notaDescalce(cuentas: readonly CuentaDescalce[], mensaje: string): string {
  const conCausaC = cuentas.filter((c) => c.causa === 'C');
  if (conCausaC.length === 0) return mensaje;
  const detalles = conCausaC.map((c) => verificarDetalleDescalce(c));
  if (detalles.some((d) => d === null)) return mensaje;
  const varias = cuentas.length > 1;
  return detalles.map((d, i) => (varias ? `«${conCausaC[i]!.cuenta}»: ${d!.motivo}` : d!.motivo)).join(' ');
}
