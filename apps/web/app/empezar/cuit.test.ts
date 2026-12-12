import { describe, expect, test } from 'vitest';
import {
  aplicarCambioCuit,
  aplicarEntradaCuit,
  digitoVerificadorCuitValido,
  errorDeCuit,
  formatearCuit,
  limpiarCuit,
  posicionEnCuitFormateado,
  reemplazarSeleccionCuit,
} from './cuit';

describe('CUIT en pantalla (#133 parte b)', () => {
  test('limpia letras, símbolos y guiones, y limita a 11 dígitos', () => {
    expect(limpiarCuit('20-12345678-6')).toBe('20123456786');
    expect(limpiarCuit('20a123$456%786')).toBe('20123456786');
    expect(limpiarCuit('20123456786999')).toBe('20123456786');
    expect(limpiarCuit('  20-11111111-2  ')).toBe('20111111112');
  });

  test('formatea con guiones automáticos y sin guiones dobles al pegar', () => {
    expect(formatearCuit('')).toBe('');
    expect(formatearCuit('20')).toBe('20');
    expect(formatearCuit('201')).toBe('20-1');
    expect(formatearCuit('2012345678')).toBe('20-12345678');
    expect(formatearCuit('20123456786')).toBe('20-12345678-6');
    expect(formatearCuit('20-12345678-6')).toBe('20-12345678-6');
    expect(formatearCuit('20--12345678--6')).toBe('20-12345678-6');
    expect(formatearCuit('30712345671')).toBe('30-71234567-1');
  });

  test('valida el dígito verificador con los CUIT inventados de la ficha', () => {
    expect(digitoVerificadorCuitValido('20-12345678-6')).toBe(true);
    expect(digitoVerificadorCuitValido('20123456786')).toBe(true);
    expect(digitoVerificadorCuitValido('20-11111111-2')).toBe(true);
    expect(digitoVerificadorCuitValido('30-71234567-1')).toBe(true);

    expect(digitoVerificadorCuitValido('20-12345678-9')).toBe(false);
    expect(digitoVerificadorCuitValido('20123456789')).toBe(false);
    expect(digitoVerificadorCuitValido('20-12345678')).toBe(false);
    expect(digitoVerificadorCuitValido('')).toBe(false);
  });

  test('devuelve mensajes claros cuando faltan dígitos o falla el dígito verificador', () => {
    expect(errorDeCuit('')).toBeNull();
    expect(errorDeCuit('', { requerido: true })).toMatch(/11 dígitos/);
    expect(errorDeCuit('2012345678')).toBe('Falta 1 dígito para completar el CUIT.');
    expect(errorDeCuit('20123')).toBe('Faltan 6 dígitos para completar el CUIT.');
    expect(errorDeCuit('20-12345678-9')).toMatch(/dígito verificador/i);
    expect(errorDeCuit('20-12345678-6')).toBeNull();
    expect(errorDeCuit('20-11111111-2')).toBeNull();
    expect(errorDeCuit('30-71234567-1')).toBeNull();
  });

  test('calcula la posición del cursor saltando los guiones', () => {
    expect(posicionEnCuitFormateado(0, 11)).toBe(0);
    expect(posicionEnCuitFormateado(2, 11)).toBe(2);
    expect(posicionEnCuitFormateado(3, 11)).toBe(4);
    expect(posicionEnCuitFormateado(10, 11)).toBe(11);
    expect(posicionEnCuitFormateado(11, 11)).toBe(13);
  });

  test('con 11 dígitos completos, escribir un dígito 12 en cualquier posición conserva el CUIT', () => {
    // Inserción en el medio (caso reportado: 20-1|2345678-6 + teclear 9 -> no puede mutar a 20-19234567-8).
    expect(aplicarCambioCuit('20123456786', '20-192345678-6')).toEqual({
      digitos: '20123456786',
      digitosAntesDelCursor: 3,
    });
    // Inserción al principio y al final.
    expect(aplicarCambioCuit('20123456786', '920-12345678-6')).toEqual({
      digitos: '20123456786',
      digitosAntesDelCursor: 0,
    });
    expect(aplicarCambioCuit('20123456786', '20-12345678-69')).toEqual({
      digitos: '20123456786',
      digitosAntesDelCursor: 11,
    });
    // Reemplazo completo por otro CUIT sí actualiza.
    expect(aplicarCambioCuit('20123456786', '20-11111111-2')).toEqual({
      digitos: '20111111112',
      digitosAntesDelCursor: 11,
    });
  });

  test('editar con texto seleccionado conserva los dígitos fuera de la selección', () => {
    // Seleccionando el "2" (índice 3..4) en 20123456786:
    // - escribir una letra no borra ni cambia el valor.
    expect(reemplazarSeleccionCuit('20123456786', 3, 4, 'x')).toEqual({
      digitos: '20123456786',
      digitosAntesDelCursor: 3,
      cambiado: false,
    });
    // - pegar "abc" tampoco cambia el valor.
    expect(reemplazarSeleccionCuit('20123456786', 3, 4, 'abc')).toEqual({
      digitos: '20123456786',
      digitosAntesDelCursor: 3,
      cambiado: false,
    });
    // - pegar "19" (2 dígitos) sobre 1 dígito seleccionado solo inserta 1 y conserva el "6" final.
    expect(reemplazarSeleccionCuit('20123456786', 3, 4, '19')).toEqual({
      digitos: '20113456786',
      digitosAntesDelCursor: 4,
      cambiado: true,
    });
    // - pegar "20-11111111-2" con todo seleccionado reemplaza todo.
    expect(reemplazarSeleccionCuit('20123456786', 0, 11, '20-11111111-2')).toEqual({
      digitos: '20111111112',
      digitosAntesDelCursor: 11,
      cambiado: true,
    });
    // - sin selección y con 11 dígitos completos, escribir un dígito 12 no cambia nada.
    expect(reemplazarSeleccionCuit('20123456786', 3, 3, '9')).toEqual({
      digitos: '20123456786',
      digitosAntesDelCursor: 3,
      cambiado: false,
    });
  });

  test('aplicarEntradaCuit unifica insertText, pegado y borrado con o sin selección', () => {
    expect(aplicarEntradaCuit('20123456786', 3, 4, 'insertText', '19')).toEqual({
      manejado: true,
      digitos: '20113456786',
      digitosAntesDelCursor: 4,
      cambiado: true,
    });
    expect(aplicarEntradaCuit('20123456786', 3, 4, 'insertText', 'x')).toEqual({
      manejado: true,
      digitos: '20123456786',
      digitosAntesDelCursor: 3,
      cambiado: false,
    });
    expect(aplicarEntradaCuit('20123456786', 3, 4, 'insertFromPaste', '19')).toEqual({
      manejado: true,
      digitos: '20113456786',
      digitosAntesDelCursor: 4,
      cambiado: true,
    });
    expect(aplicarEntradaCuit('20123456786', 2, 2, 'deleteContentForward', '')).toEqual({
      manejado: true,
      digitos: '2023456786',
      digitosAntesDelCursor: 2,
      cambiado: true,
    });
    expect(aplicarEntradaCuit('20123456786', 1, 4, 'deleteContentBackward', '')).toEqual({
      manejado: true,
      digitos: '23456786',
      digitosAntesDelCursor: 1,
      cambiado: true,
    });
    expect(aplicarEntradaCuit('20123456786', 11, 11, 'insertLineBreak', '')).toEqual({
      manejado: false,
      digitos: '20123456786',
      digitosAntesDelCursor: 11,
      cambiado: false,
    });
    // Reemplazo parcial sin beforeinput (p. ej. execCommand o autocompletado): conserva dígitos fuera de la selección.
    expect(aplicarCambioCuit('20123456786', '20-119345678-6').digitos).toBe('20113456786');
    expect(aplicarCambioCuit('20123456786', '20-1x345678-6').digitos).toBe('20123456786');
  });
});
