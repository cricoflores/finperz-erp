// Formateo y validación de CUIT/CUIL en pantalla para el cuestionario de entrada.
// La validación real sigue en el motor y en la base (finperz_privado.cuit_con_digito_valido).

const pesosCuit = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const;

// Quita guiones, espacios y cualquier carácter no numérico sin truncar:
// si la persona escribió o pegó más de 11 dígitos, se conservan todos para mostrar el error
// y nunca mutar silenciosamente a otro CUIT válido.
export function limpiarCuit(texto: string): string {
  return texto.replace(/\D/g, '');
}

export function formatearCuit(valor: string): string {
  const digitos = limpiarCuit(valor);
  if (digitos.length <= 2) return digitos;
  if (digitos.length <= 10) return `${digitos.slice(0, 2)}-${digitos.slice(2)}`;
  return `${digitos.slice(0, 2)}-${digitos.slice(2, 10)}-${digitos.slice(10)}`;
}

export function digitoVerificadorCuitValido(valor: string): boolean {
  const digitos = limpiarCuit(valor);
  if (digitos.length !== 11) return false;
  let suma = Number(digitos[10]);
  for (let i = 0; i < 10; i += 1) {
    suma += Number(digitos[i]) * pesosCuit[i];
  }
  return suma % 11 === 0;
}

export function errorDeCuit(valor: string, opciones?: { requerido?: boolean }): string | null {
  const digitos = limpiarCuit(valor);
  if (digitos.length === 0) {
    return opciones?.requerido ? 'Ingresá los 11 dígitos del CUIT.' : null;
  }
  if (digitos.length < 11) {
    const faltan = 11 - digitos.length;
    return faltan === 1
      ? 'Falta 1 dígito para completar el CUIT.'
      : `Faltan ${faltan} dígitos para completar el CUIT.`;
  }
  if (digitos.length > 11) {
    const sobran = digitos.length - 11;
    return sobran === 1
      ? 'Sobra 1 dígito: el CUIT tiene 11 dígitos.'
      : `Sobran ${sobran} dígitos: el CUIT tiene 11 dígitos.`;
  }
  if (!digitoVerificadorCuitValido(digitos)) {
    return 'El dígito verificador del CUIT no corresponde. Revisá los números.';
  }
  return null;
}

// Convierte una cantidad de dígitos a su índice correspondiente en el texto formateado con guiones.
export function posicionEnCuitFormateado(cantidadDigitos: number, longitudTotalDigitos: number): number {
  const n = Math.max(0, Math.min(cantidadDigitos, longitudTotalDigitos));
  if (n <= 2) return n;
  if (n <= 10) return n + 1;
  return n + 2;
}
