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

export function reemplazarSeleccionCuit(
  digitosActuales: string,
  inicioDigitos: number,
  finDigitos: number,
  textoInsertado: string,
): { digitos: string; digitosAntesDelCursor: number; cambiado: boolean } {
  const actual = limpiarCuit(digitosActuales);
  const inicio = Math.max(0, Math.min(inicioDigitos, actual.length));
  const fin = Math.max(inicio, Math.min(finDigitos, actual.length));
  const nuevosDigitos = textoInsertado.replace(/\D/g, '');
  // Letras, símbolos o texto sin dígitos nunca alteran el valor ni borran lo seleccionado.
  if (nuevosDigitos.length === 0) {
    return { digitos: actual, digitosAntesDelCursor: inicio, cambiado: false };
  }
  const prefijo = actual.slice(0, inicio);
  const sufijo = actual.slice(fin);
  const espacioDisponible = Math.max(0, 11 - prefijo.length - sufijo.length);
  if (espacioDisponible === 0) {
    return { digitos: actual, digitosAntesDelCursor: inicio, cambiado: false };
  }
  const aInsertar = nuevosDigitos.slice(0, espacioDisponible);
  return {
    digitos: prefijo + aInsertar + sufijo,
    digitosAntesDelCursor: prefijo.length + aInsertar.length,
    cambiado: true,
  };
}

// Resuelve toda edición de beforeinput (teclado, insertText, pegado, dictado y borrado) en un solo lugar.
export function aplicarEntradaCuit(
  digitosActuales: string,
  inicioDigitos: number,
  finDigitos: number,
  tipoEntrada: string,
  textoInsertado: string,
): { manejado: boolean; digitos: string; digitosAntesDelCursor: number; cambiado: boolean } {
  const actual = limpiarCuit(digitosActuales);
  const inicio = Math.max(0, Math.min(inicioDigitos, actual.length));
  const fin = Math.max(inicio, Math.min(finDigitos, actual.length));

  if (tipoEntrada.startsWith('insert')) {
    // En un <input type="text"> de una sola línea, Enter (insertLineBreak/insertParagraph) debe seguir enviando el formulario.
    if (tipoEntrada === 'insertLineBreak' || tipoEntrada === 'insertParagraph') {
      return { manejado: false, digitos: actual, digitosAntesDelCursor: inicio, cambiado: false };
    }
    const resultado = reemplazarSeleccionCuit(actual, inicio, fin, textoInsertado);
    return { manejado: true, ...resultado };
  }

  if (tipoEntrada.startsWith('delete')) {
    if (inicio < fin) {
      return {
        manejado: true,
        digitos: actual.slice(0, inicio) + actual.slice(fin),
        digitosAntesDelCursor: inicio,
        cambiado: true,
      };
    }
    if (tipoEntrada.includes('Forward')) {
      if (inicio >= actual.length) {
        return { manejado: true, digitos: actual, digitosAntesDelCursor: inicio, cambiado: false };
      }
      return {
        manejado: true,
        digitos: actual.slice(0, inicio) + actual.slice(inicio + 1),
        digitosAntesDelCursor: inicio,
        cambiado: true,
      };
    }
    if (tipoEntrada.includes('Backward')) {
      if (inicio === 0) {
        return { manejado: true, digitos: actual, digitosAntesDelCursor: 0, cambiado: false };
      }
      return {
        manejado: true,
        digitos: actual.slice(0, inicio - 1) + actual.slice(inicio),
        digitosAntesDelCursor: inicio - 1,
        cambiado: true,
      };
    }
  }

  return { manejado: false, digitos: actual, digitosAntesDelCursor: inicio, cambiado: false };
}

// Respaldo para cambios sin beforeinput (execCommand, autocompletado o relleno programático):
// deduce el rango reemplazado comparando con el texto formateado anterior y aplica la misma regla que beforeinput.
export function aplicarCambioCuit(
  anteriorDigitos: string,
  crudoNuevo: string,
): { digitos: string; digitosAntesDelCursor: number } {
  const actual = limpiarCuit(anteriorDigitos);
  const anteriorTexto = formatearCuit(actual);

  let prefijo = 0;
  const maxPrefijo = Math.min(anteriorTexto.length, crudoNuevo.length);
  while (prefijo < maxPrefijo && anteriorTexto[prefijo] === crudoNuevo[prefijo]) {
    prefijo += 1;
  }

  let sufijo = 0;
  const maxSufijo = Math.min(anteriorTexto.length - prefijo, crudoNuevo.length - prefijo);
  while (
    sufijo < maxSufijo &&
    anteriorTexto[anteriorTexto.length - 1 - sufijo] === crudoNuevo[crudoNuevo.length - 1 - sufijo]
  ) {
    sufijo += 1;
  }

  const inicioDigitos = anteriorTexto.slice(0, prefijo).replace(/\D/g, '').length;
  const finDigitos = anteriorTexto.slice(0, anteriorTexto.length - sufijo).replace(/\D/g, '').length;
  const textoInsertado = crudoNuevo.slice(prefijo, crudoNuevo.length - sufijo);

  if (textoInsertado.length === 0) {
    return {
      digitos: actual.slice(0, inicioDigitos) + actual.slice(finDigitos),
      digitosAntesDelCursor: inicioDigitos,
    };
  }

  const resultado = reemplazarSeleccionCuit(actual, inicioDigitos, finDigitos, textoInsertado);
  return {
    digitos: resultado.digitos,
    digitosAntesDelCursor: resultado.digitosAntesDelCursor,
  };
}
