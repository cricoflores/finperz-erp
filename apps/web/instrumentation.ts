import type { Instrumentation } from 'next';

import { lineaDeError } from './registro-errores';

export const onRequestError: Instrumentation.onRequestError = (error, pedido, contexto) => {
  console.error(lineaDeError(error, pedido, contexto));
};
