// Formateo y validación de CUIT/CUIL en pantalla para el cuestionario de entrada.
// La validación real sigue en el motor y en la base (finperz_privado.cuit_con_digito_valido).

const pesosCuit = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const;

export function limpiarCuit(texto: string): string {
  return texto.replace(/\D/g, '').slice(0, 11);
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

// Indica si todos los dígitos de `anterior` siguen en orden dentro de `nuevo`
// (por ejemplo, al teclear un dígito 12 en cualquier posición sin reemplazar los 11 existentes).
function esInsercionSobreValorCompleto(anterior: string, nuevo: string): boolean {
  let i = 0;
  for (let j = 0; j < nuevo.length && i < anterior.length; j += 1) {
    if (nuevo[j] === anterior[i]) i += 1;
  }
  return i === anterior.length;
}

export function aplicarCambioCuit(
  anteriorDigitos: string,
  crudoNuevo: string,
  cursorEnCrudo: number,
): { digitos: string; digitosAntesDelCursor: number } {
  const soloDigitos = crudoNuevo.replace(/\D/g, '');
  const digitosAntes = crudoNuevo.slice(0, cursorEnCrudo).replace(/\D/g, '').length;
  if (
    anteriorDigitos.length === 11 &&
    soloDigitos.length > 11 &&
    esInsercionSobreValorCompleto(anteriorDigitos, soloDigitos)
  ) {
    const excedente = soloDigitos.length - anteriorDigitos.length;
    return {
      digitos: anteriorDigitos,
      digitosAntesDelCursor: Math.max(0, Math.min(digitosAntes - excedente, anteriorDigitos.length)),
    };
  }
  const limpios = soloDigitos.slice(0, 11);
  return {
    digitos: limpios,
    digitosAntesDelCursor: Math.min(digitosAntes, limpios.length),
  };
}
