// Capital y resultados acumulados se ubican por el rol del plan base, nunca por un código fijo.
export function codigoPorRol(cuentas: { codigo: string; rol: string | null }[], rol: string): string | null {
  return cuentas.find((c) => c.rol === rol)?.codigo ?? null;
}
