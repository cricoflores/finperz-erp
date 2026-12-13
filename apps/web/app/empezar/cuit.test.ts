import { describe, expect, test } from 'vitest';
import {
  digitoVerificadorCuitValido,
  errorDeCuit,
  formatearCuit,
  limpiarCuit,
  posicionEnCuitFormateado,
} from './cuit';

describe('CUIT en pantalla (#133 parte b)', () => {
  test('quita guiones, espacios y caracteres no numéricos sin truncar dígitos de más', () => {
    expect(limpiarCuit('20-12345678-6')).toBe('20123456786');
    expect(limpiarCuit('20a123$456%786')).toBe('20123456786');
    expect(limpiarCuit('  20 - 11111111 - 2  ')).toBe('20111111112');
    // No trunca a 11: conservar los 12+ dígitos impide mutar silenciosamente a otro CUIT válido.
    expect(limpiarCuit('20-192345678-6')).toBe('201923456786');
    expect(limpiarCuit('20123456786999')).toBe('20123456786999');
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
    expect(formatearCuit('201923456786')).toBe('20-19234567-86');
  });

  test('valida el dígito verificador con los CUIT inventados de la ficha', () => {
    expect(digitoVerificadorCuitValido('20-12345678-6')).toBe(true);
    expect(digitoVerificadorCuitValido('20123456786')).toBe(true);
    expect(digitoVerificadorCuitValido('20-11111111-2')).toBe(true);
    expect(digitoVerificadorCuitValido('30-71234567-1')).toBe(true);

    expect(digitoVerificadorCuitValido('20-12345678-9')).toBe(false);
    expect(digitoVerificadorCuitValido('20123456789')).toBe(false);
    expect(digitoVerificadorCuitValido('20-12345678')).toBe(false);
    expect(digitoVerificadorCuitValido('20-19234567-86')).toBe(false);
    expect(digitoVerificadorCuitValido('')).toBe(false);
  });

  test('devuelve mensajes claros cuando faltan dígitos, sobran dígitos o falla el verificador', () => {
    expect(errorDeCuit('')).toBeNull();
    expect(errorDeCuit('', { requerido: true })).toMatch(/11 dígitos/);
    expect(errorDeCuit('2012345678')).toBe('Falta 1 dígito para completar el CUIT.');
    expect(errorDeCuit('20123')).toBe('Faltan 6 dígitos para completar el CUIT.');
    expect(errorDeCuit('20-19234567-86')).toBe('Sobra 1 dígito: el CUIT tiene 11 dígitos.');
    expect(errorDeCuit('2012345678699')).toBe('Sobran 2 dígitos: el CUIT tiene 11 dígitos.');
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
    expect(posicionEnCuitFormateado(12, 12)).toBe(14);
  });
});
