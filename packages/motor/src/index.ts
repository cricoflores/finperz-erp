import { comoUsuario, sql } from '@finperz/db';
import { z } from 'zod';

import { enviarAccesoPorCorreo, type UsuarioAutenticado } from './auth';
import { ErrorOperacion } from './errores';
import { hoyEnArgentina } from './fecha';

export { UsuarioAutenticado } from './auth';
export { ErrorOperacion } from './errores';

const permiso = z.enum(['ver', 'confirmar_propuestas', 'aprobar_cierre']);
const identificador = z.uuid();
const condicionFiscal = z.object({
  condicion: z.string().trim().min(1).max(80),
  categoria: z.string().trim().min(1).max(40).nullable().default(null),
  desde: z.iso.date(),
});

const datosComando = {
  crear_sujeto: condicionFiscal.extend({
    nombre: z.string().trim().min(1).max(160),
    tipo: z.enum(['persona_humana', 'persona_juridica']),
    cuit: z.string().regex(/^\d{11}$/),
  }),
  cambiar_condicion_fiscal: condicionFiscal.extend({ sujeto_id: identificador }),
  invitar_contador: z.object({ sujeto_id: identificador, correo: z.email().max(254).trim().toLowerCase() }),
  aceptar_invitacion: z.object({ invitacion_id: identificador }),
  cambiar_permisos_contador: z.object({ sujeto_id: identificador, usuario_id: identificador, permisos: z.array(permiso).max(3) }),
};

function validar<T>(forma: z.ZodType<T>, valor: unknown): T {
  const resultado = forma.safeParse(valor);
  if (!resultado.success) throw new ErrorOperacion('entrada', 'Revisá los datos de la solicitud.');
  return resultado.data;
}

export async function ejecutarComando(
  usuario: UsuarioAutenticado,
  comando: keyof typeof datosComando,
  clave: unknown,
  entrada: unknown,
) {
  const idempotencia = validar(identificador, clave);
  const datos = validar(datosComando[comando] as z.ZodType<object>, entrada);
  let resultado: { respuesta: Record<string, string>; repetido: boolean };
  try {
    resultado = await comoUsuario(usuario.id, async (tx) => {
      const consulta = await sql<typeof resultado>`
        select * from public.ejecutar_comando(${idempotencia}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)
      `.execute(tx);
      return consulta.rows[0];
    });
  } catch (error) {
    const codigo = error instanceof Error && 'code' in error ? error.code : undefined;
    if (codigo === '42501') throw new ErrorOperacion('prohibido', 'No tenés permiso para esta operación.');
    if (codigo === 'P0002') throw new ErrorOperacion('no_encontrado', 'No se encontró la membresía.');
    if (codigo === '23505') throw new ErrorOperacion('conflicto', 'La invitación ya se aceptó o la clave se usó con otros datos.');
    if (['22023', '22007', '22008', '23502', '23514'].includes(String(codigo))) {
      throw new ErrorOperacion('entrada', 'Revisá los datos de la solicitud.');
    }
    throw error;
  }

  if (comando === 'invitar_contador' && !resultado.repetido) {
    await enviarAccesoPorCorreo((datos as z.infer<typeof datosComando.invitar_contador>).correo);
  }
  return resultado.respuesta;
}

export function listarSujetos(usuario: UsuarioAutenticado) {
  return comoUsuario(usuario.id, (tx) => tx.selectFrom('sujetos').selectAll().orderBy('nombre').execute());
}

export function consultarSujeto(usuario: UsuarioAutenticado, id: string, enFecha: string | null) {
  const sujetoId = validar(identificador, id);
  const fecha = enFecha === null ? hoyEnArgentina() : validar(z.iso.date(), enFecha);
  return comoUsuario(usuario.id, async (tx) => {
    const sujeto = await tx.selectFrom('sujetos').selectAll().where('id', '=', sujetoId).executeTakeFirst();
    if (!sujeto) throw new ErrorOperacion('no_encontrado', 'No se encontró el sujeto.');

    const libros = await tx.selectFrom('libros').select([
      'id', 'nombre', 'moneda_base', sql<string>`fecha_arranque::text`.as('fecha_arranque'),
    ]).where('sujeto_id', '=', sujetoId).orderBy('nombre').execute();
    const condicion = await tx.selectFrom('condiciones_fiscales').select([
      'condicion', 'categoria', sql<string>`desde::text`.as('desde'), sql<string | null>`hasta::text`.as('hasta'),
    ]).where('sujeto_id', '=', sujetoId)
      .where(sql<boolean>`desde <= ${fecha}::date and (hasta is null or hasta > ${fecha}::date)`)
      .executeTakeFirst();
    const membresias = await tx.selectFrom('membresias as m')
      .leftJoin('invitaciones as i', (unir) => unir
        .onRef('i.sujeto_id', '=', 'm.sujeto_id').onRef('i.aceptada_por', '=', 'm.usuario_id'))
      .select(['m.usuario_id', 'm.rol', 'm.permisos', 'i.id as invitacion_id', 'i.correo'])
      .where('m.sujeto_id', '=', sujetoId).orderBy('m.usuario_id').execute();
    return { ...sujeto, libros, condicion_fiscal: condicion ?? null, membresias };
  });
}

export function consultarPermiso(usuario: UsuarioAutenticado, id: string, operacion: string | null) {
  const sujetoId = validar(identificador, id);
  const permisoSolicitado = validar(permiso, operacion);
  return comoUsuario(usuario.id, async (tx) => {
    const resultado = await sql<{ permitido: boolean }>`
      select public.tiene_permiso(${sujetoId}::uuid, ${permisoSolicitado}) as permitido
    `.execute(tx);
    if (!resultado.rows[0].permitido) throw new ErrorOperacion('prohibido', 'No tenés ese permiso.');
    return { permitido: true };
  });
}

export function listarInvitaciones(usuario: UsuarioAutenticado) {
  return comoUsuario(usuario.id, (tx) => tx.selectFrom('invitaciones').select(['id', 'sujeto_id'])
    .where('aceptada_por', 'is', null).where('correo', '=', sql<string>`public.correo_verificado()`).execute());
}
