import { z } from 'zod';

import { ErrorOperacion } from './errores';

const mensajeEnEspanol = z.locales.es().localeError;
const codigoUuid = z.uuid();
const tiposEnEspanol: Record<string, string> = {
  string: 'texto', int: 'un número entero', number: 'un número', boolean: 'verdadero o falso',
  array: 'una lista', object: 'un objeto JSON',
};

const explicar: z.core.$ZodErrorMap = (problema) => {
  if (problema.input === undefined && (problema.code === 'invalid_type' || problema.code === 'invalid_value')) {
    return 'es obligatorio';
  }
  if (problema.code === 'invalid_type' && Object.hasOwn(tiposEnEspanol, problema.expected)) {
    return `debe ser ${tiposEnEspanol[problema.expected]}`;
  }
  if (problema.code === 'invalid_value' && problema.values.every((valor) => typeof valor === 'string')) {
    return `debe ser ${problema.values.map((valor) => `«${valor}»`).join(' o ')}`;
  }
  if (problema.code === 'invalid_union' && problema.discriminator === 'origen') {
    return problema.input && typeof problema.input === 'object' && Object.hasOwn(problema.input, 'origen')
      ? 'debe ser «manual» o «automatica»'
      : 'es obligatorio (manual o automatica)';
  }
  if (problema.code === 'invalid_format') {
    if (problema.format === 'uuid') return 'debe ser un UUID válido';
    if (problema.format === 'date') return 'debe ser una fecha válida en formato AAAA-MM-DD';
    if (problema.format === 'email') return 'debe ser un correo electrónico válido';
  }
  if (problema.code === 'too_small' || problema.code === 'too_big') {
    const minimo = problema.code === 'too_small';
    const limite = minimo ? problema.minimum : problema.maximum;
    const cantidad = minimo ? 'al menos' : 'como máximo';
    if (problema.origin === 'string') return `debe tener ${cantidad} ${limite} caracteres`;
    if (problema.origin === 'array') {
      return `debe incluir ${cantidad} ${limite} ${limite === 1 ? 'elemento' : 'elementos'}`;
    }
    if (problema.origin === 'number' || problema.origin === 'int') {
      return `debe ser ${minimo ? 'mayor o igual a' : 'menor o igual a'} ${limite}`;
    }
  }
  return mensajeEnEspanol(problema);
};

function ruta(campo: string, partes: readonly PropertyKey[]) {
  return partes.reduce<string>((inicio, parte) => typeof parte === 'number'
    ? `${inicio}[${parte}]`
    : inicio ? `${inicio}.${String(parte)}` : String(parte), campo);
}

function describir(problema: z.core.$ZodIssue, campo: string): string {
  const nombre = ruta(campo, problema.path);
  if (problema.code === 'unrecognized_keys') {
    return problema.keys.map((clave) => `${ruta(nombre, [clave])}: no se admite este campo`).join('. ');
  }
  if (problema.code === 'invalid_union' && problema.errors.length) {
    // La rama más cercana evita mezclar los errores de «debe» y «haber».
    const [rama] = [...problema.errors].sort((a, b) => a.length - b.length);
    return rama.map((error) => describir(error, nombre)).join('. ');
  }
  return `${nombre || 'solicitud'}: ${problema.message.replace(/\.$/, '')}`;
}

export function validarEntrada<S extends z.ZodType>(forma: S, valor: unknown, campo = ''): z.output<S> {
  const resultado = forma.safeParse(valor, { error: explicar });
  if (!resultado.success) {
    throw new ErrorOperacion('entrada', `${resultado.error.issues.map((error) => describir(error, campo)).join('. ')}.`);
  }
  return resultado.data;
}

export function validarClaveIdempotencia(clave: unknown, campo = 'Idempotency-Key') {
  return validarEntrada(codigoUuid, clave ?? undefined, campo);
}
