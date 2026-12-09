import { z } from 'zod';

export const catalogoEstructura = {
  bancos: [
    'Banco Nación', 'Banco Provincia', 'Banco Ciudad', 'Bancor (Banco de Córdoba)', 'Banco Galicia', 'Galicia Más',
    'Santander', 'BBVA', 'Banco Macro', 'ICBC', 'Banco Credicoop', 'Banco Supervielle', 'Banco Patagonia',
    'Banco Comafi', 'Banco Hipotecario', 'Banco Santa Fe', 'Banco Entre Ríos', 'Banco San Juan', 'Banco del Chubut',
    'Banco Columbia', 'Banco Industrial (BIND)', 'Brubank', 'Banco del Sol', 'Openbank',
  ],
  billeteras: [
    'Mercado Pago', 'Ualá', 'Naranja X', 'MODO', 'Cuenta DNI', 'Personal Pay', 'Prex', 'Lemon', 'Belo', 'Claro Pay',
    'Bimo', 'Viumi',
  ],
};

const nombreCuenta = z.string().trim().min(1).max(80);
const nombresDeCuentas = z.array(nombreCuenta).max(30).default([]);
const nombreLocal = z.string().trim().min(1).max(120);

export const datosEstructura = z.strictObject({
  locales: z.strictObject({
    cantidad: z.int().min(0).max(2147483647),
    reparto: z.enum(['ventas', 'iguales', 'fijo']).optional(),
    detalle: z.array(z.strictObject({
      nombre: nombreLocal,
      porcentaje_centesimos: z.int().min(0).max(10000).optional(),
    })).default([]),
  }),
  punto_venta: z.enum(['fudo', 'cucina', 'maxirest', 'otro']).nullable(),
  quiere_probar_punto_venta: z.boolean(),
  bancos: nombresDeCuentas,
  billeteras: nombresDeCuentas,
  billeteras_proveedor: z.record(nombreCuenta, z.enum(['mercado_pago', 'otra'])).optional(),
  tarjetas: nombresDeCuentas,
  cobros: z.array(z.enum([
    'efectivo', 'transferencia', 'mercado_pago_qr', 'mercado_pago_point', 'payway', 'getnet', 'nave',
  ])).max(7).transform((codigos) => [...new Set(codigos)]).default([]),
  ecommerce: z.array(z.enum(['empretienda', 'tiendanube', 'wix', 'mercado_libre', 'shopify']))
    .max(5).transform((codigos) => [...new Set(codigos)]).default([]),
  delivery: z.array(z.enum(['rappi', 'pedidosya', 'uber_eats', 'glovo', 'mercado_pago_delivery']))
    .max(5).transform((codigos) => [...new Set(codigos)]).default([]),
});

export type Estructura = z.output<typeof datosEstructura>;
type Cuenta = { tipo: 'banco' | 'billetera' | 'tarjeta'; nombre: string };

export function cuentasDeLaEstructura(estructura: Estructura | null, mixtas: Cuenta[]) {
  const cuentas = new Map<string, Cuenta & { uso_mixto: boolean }>();
  const listas = [
    ['banco', estructura?.bancos ?? []],
    ['billetera', estructura?.billeteras ?? []],
    ['tarjeta', estructura?.tarjetas ?? []],
  ] as const;
  for (const [tipo, nombres] of listas) {
    for (const nombre of nombres) cuentas.set(`${tipo}:${nombre.toLowerCase()}`, { tipo, nombre, uso_mixto: false });
  }
  for (const cuenta of mixtas) {
    cuentas.set(`${cuenta.tipo}:${cuenta.nombre.toLowerCase()}`, { ...cuenta, uso_mixto: true });
  }
  return [...cuentas.values()];
}
