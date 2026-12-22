import { listarCuentas, listarMediosPago, type ActorOperacion } from '@finperz/motor';

export type CuentaAceptada = { escribir: string; aclaracion: string | null; codigo: string };

const clave = (nombre: string) => nombre.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');

// Nombres que la planilla puede usar en este libro. Es solo ayuda para mostrar: qué fila entra lo decide el motor.
export async function cuentasAceptadas(persona: ActorOperacion, libroId: string): Promise<CuentaAceptada[]> {
  const [cuentas, medios] = await Promise.all([listarCuentas(persona, libroId), listarMediosPago(persona, libroId)]);
  const dinero = new Map(cuentas
    .filter((c) => c.activa && c.imputable && c.moneda === 'ARS' && /^(1\.1\.01|2\.1\.02)\./.test(c.codigo))
    .map((c) => [c.id, c.codigo]));
  const nombres = [
    ...cuentas.map((c) => ({ nombre: c.nombre, codigo: dinero.get(c.id) })),
    ...medios.filter((m) => m.estado === 'asignado' && m.tipo_destino === 'cuenta')
      .map((m) => ({ nombre: m.nombre, codigo: dinero.get(m.cuenta_id ?? '') })),
  ].flatMap(({ nombre, codigo }) => (codigo ? [{ nombre, codigo }] : []));

  const aceptadas = new Map<string, CuentaAceptada>();
  for (const { nombre, codigo } of nombres) {
    // Si dos cuentas se llaman igual, el nombre no alcanza: se escribe el código.
    const repetido = nombres.some((otro) => otro.codigo !== codigo && clave(otro.nombre) === clave(nombre));
    const escribir = repetido ? codigo : nombre;
    if (!aceptadas.has(clave(escribir))) aceptadas.set(clave(escribir), { escribir, aclaracion: repetido ? nombre : null, codigo });
  }
  return [...aceptadas.values()].sort((a, b) => a.codigo.localeCompare(b.codigo));
}
