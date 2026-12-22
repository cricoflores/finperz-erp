'use server';

import { randomUUID } from 'node:crypto';
import { centavosDesdeDecimal, consultarAlcanceLoteFudo, ejecutarComando, ErrorOperacion } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';

export async function revisar(_: string | null, campos: FormData): Promise<string | null> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const libro_id = campos.get('libro_id');
  const propuesta_id = campos.get('propuesta_id');
  const clave = campos.get('clave') || randomUUID();
  const accion = campos.get('accion');
  const confirmar = () => ejecutarComando(persona, 'confirmar_propuestas', clave, { libro_id, propuestas: [propuesta_id] });
  const corregir = (datos: object) => ejecutarComando(persona, 'corregir_propuesta', clave, { propuesta_id, ...datos });

  try {
    switch (accion) {
      case 'confirmar':
        await confirmar();
        break;
      case 'corregir':
        await corregir({ contrapartida_id: campos.get('cuenta'), confirmar: true });
        break;
      case 'ensenar':
        await corregir({ contrapartida_id: campos.get('cuenta'), confirmar: true,
          campo_regla_fudo: campos.get('campo'), ensenar_regla: campos.get('texto') });
        break;
      case 'si_fue_venta':
      case 'no_fue_venta':
        await ejecutarComando(persona, 'resolver_venta_fudo', clave, { libro_id, propuesta_id, decision: accion });
        break;
      case 'descartar_anulacion_consumo_interno':
      case 'descartar_propina_mp':
        await ejecutarComando(persona, accion, clave, { libro_id, propuesta_id });
        break;
      case 'resumen':
        await ejecutarComando(persona, 'confirmar_resumen_ventas_fudo', clave, { libro_id, fecha: campos.get('fecha') });
        break;
      case 'cliente':
        await corregir({ cliente_cuenta_id: campos.get('cuenta') });
        break;
      case 'revisar_propina':
        await corregir({ aprobar_revision_propina: true });
        break;
      case 'costo': {
        const pesos = String(campos.get('costo') ?? '').trim();
        await corregir({ costo_centavos: centavosDesdeDecimal(pesos).toString() });
        break;
      }
      case 'asignar_persona': {
        const personaClave = String(campos.get('persona') ?? '').trim();
        const clasificacion = String(campos.get('clasificacion') ?? '').trim();
        const [tipoPersona, personaId] = personaClave.split(':');
        if (!personaId || (tipoPersona !== 'socio' && tipoPersona !== 'beneficiario')) {
          return 'Elegí una persona para asignar esta salida.';
        }
        await corregir({
          ...(tipoPersona === 'socio' ? { socio_id: personaId } : { beneficiario_retiro_id: personaId }),
          ...(clasificacion ? { clasificacion_retiro: clasificacion } : {}),
          confirmar: true,
        });
        break;
      }
      default:
        return 'Elegí qué hacer con la propuesta.';
    }
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return error.message;
    }
    if (accion === 'costo' && error instanceof RangeError) return 'Indicá un costo mayor que cero, en pesos. Por ejemplo 1500,50.';
    return 'No pudimos guardar el cambio. Probá de nuevo.';
  }

  revalidatePath('/bandeja');
  revalidatePath('/');
  revalidatePath('/importar/fudo');
  return null;
}

export async function confirmarLote(_: string | null, campos: FormData): Promise<string | null> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const libro_id = String(campos.get('libro_id') ?? '');
  const mes = String(campos.get('mes') ?? '');
  const clave = String(campos.get('clave') || randomUUID());
  try {
    // Se confirma solo lo que la persona leyó: si el lote cambió, o abarca filas de otras páginas, no alcanza con el clic.
    const { huella } = await consultarAlcanceLoteFudo(persona, libro_id, mes);
    if (huella !== campos.get('alcance')) {
      revalidatePath('/bandeja');
      return 'El lote cambió mientras lo mirabas y no se confirmó con este clic. Revisá los datos y volvé a confirmar.';
    }
    if (campos.get('fuera') !== '0' && campos.get('alcance_confirmado') !== 'si') {
      return 'Hay propuestas del lote en otras páginas. Marcá que querés confirmar todo el alcance.';
    }
    await ejecutarComando(persona, 'confirmar_resumenes_ventas_fudo_lote', clave, { libro_id, mes });
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return error.message;
    }
    return 'No pudimos confirmar los resúmenes. Probá de nuevo.';
  }
  revalidatePath('/bandeja');
  revalidatePath('/');
  revalidatePath('/cierre');
  revalidatePath('/importar/fudo');
  return null;
}

export async function elegirMes(campos: FormData) {
  const libro = String(campos.get('libro') ?? '');
  const mes = String(campos.get('mes') ?? '');
  redirect(`/bandeja?${new URLSearchParams({ libro, mes })}`);
}
