import { createHash } from 'node:crypto';
import { canjearHashAsistente } from '@finperz/db';

import type { ActorOperacion } from './auth';
import { ErrorOperacion } from './errores';
import { esCredencialAsistente } from './formato-credencial';

export type ActorMcp = ActorOperacion & { readonly sujetoId: string };

export async function canjearCredencialAsistente(token: string | undefined): Promise<ActorMcp> {
  if (!esCredencialAsistente(token)) {
    throw new ErrorOperacion('sin_sesion', 'Necesitás una credencial del asistente de IA.');
  }
  const hash = createHash('sha256').update(token).digest('hex');
  const sesion = await canjearHashAsistente(hash);
  if (!sesion) throw new ErrorOperacion('sin_sesion', 'La credencial del asistente no es válida.');
  return Object.freeze({
    id: sesion.usuario_id,
    sujetoId: sesion.sujeto_id,
    contexto: Object.freeze({ actor_tipo: 'ia', canal: 'mcp', credencial_id: sesion.credencial_id }),
    async confirmarSegundoFactor() {
      throw new ErrorOperacion('prohibido', 'Solo una persona puede confirmar con segundo factor.');
    },
  });
}
