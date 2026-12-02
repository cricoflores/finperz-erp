// Retención de D-004: las 30 copias diarias más recientes y las 12 mensuales más recientes.
export const diariasRetenidas = 30;
export const mensualesRetenidas = 12;

export function fechaArgentina(instante: Date) {
  const partes = Object.fromEntries(new Intl.DateTimeFormat('en', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(instante).map(({ type, value }) => [type, value]));
  return `${partes.year}-${partes.month}-${partes.day}`;
}

// Recibe las claves del destino y devuelve las que sobran según la retención.
export function clavesVencidas(claves: string[]) {
  const grupos = (tipo: 'diarias' | 'mensuales') => [...new Set(claves
    .filter((clave) => clave.startsWith(`${tipo}/`)).map((clave) => clave.split('/')[1]))].sort().reverse();
  const conservar = new Set([
    ...grupos('diarias').slice(0, diariasRetenidas).map((fecha) => `diarias/${fecha}/`),
    ...grupos('mensuales').slice(0, mensualesRetenidas).map((mes) => `mensuales/${mes}/`),
  ]);
  return claves.filter((clave) => (clave.startsWith('diarias/') || clave.startsWith('mensuales/'))
    && ![...conservar].some((prefijo) => clave.startsWith(prefijo)));
}
