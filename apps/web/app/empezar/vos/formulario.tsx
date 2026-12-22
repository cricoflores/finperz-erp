'use client';

import { useActionState, useId, useState } from 'react';
import { CamposActivos } from '../../campos-activos';
import { responderVos } from '../acciones';
import { Acciones, Errores, Opciones } from '../controles';
import type { Especialidad, Profesional } from '../cuestionario';

type Tarjeta = { id: number; correo: string; especialidad: Especialidad; confirmar: boolean; aprobar: boolean };

const especialidades: { valor: Especialidad; titulo: string }[] = [
  { valor: 'contador', titulo: 'Contador' },
  { valor: 'estudio_contable', titulo: 'Estudio contable' },
  { valor: 'liquidador_de_sueldos', titulo: 'Liquidador de sueldos' },
  { valor: 'asesor', titulo: 'Asesor' },
];

export function FormularioVos({ nombreGuardado, profesionalesGuardados }: {
  nombreGuardado: string | null; profesionalesGuardados: Profesional[];
}) {
  const [estado, enviar, pendiente] = useActionState(responderVos, {});
  const base = useId();
  const [nombre, escribirNombre] = useState(nombreGuardado ?? '');
  const [tiene, elegir] = useState<'si' | 'no' | null>(profesionalesGuardados.length ? 'si' : nombreGuardado ? 'no' : null);
  const [siguiente, avanzar] = useState(profesionalesGuardados.length + 1);
  const [tarjetas, cambiar] = useState<Tarjeta[]>(profesionalesGuardados.map((p, i) => ({
    id: i, correo: p.correo, especialidad: p.especialidad,
    confirmar: p.permisos.includes('confirmar_propuestas'), aprobar: p.permisos.includes('aprobar_cierre'),
  })));

  function elegirContador(valor: 'si' | 'no') {
    elegir(valor);
    if (valor === 'si' && tarjetas.length === 0) { cambiar([nueva(0)]); avanzar(1); }
  }
  function nueva(id: number): Tarjeta {
    return { id, correo: '', especialidad: 'contador', confirmar: false, aprobar: false };
  }
  function editar(id: number, cambio: Partial<Tarjeta>) {
    cambiar(tarjetas.map((t) => (t.id === id ? { ...t, ...cambio } : t)));
  }

  const datos = JSON.stringify({
    nombre,
    profesionales: tiene === 'si' ? tarjetas.map((t) => ({
      correo: t.correo, especialidad: t.especialidad, confirmar_propuestas: t.confirmar, aprobar_cierre: t.aprobar,
    })) : [],
  });

  return (
    <form className="formulario" action={enviar} aria-busy={pendiente} noValidate>
      <CamposActivos>
      <input type="hidden" name="datos" value={datos} />
      <div className="campo">
        <label htmlFor={`${base}-nombre`}>Nombre</label>
        <input id={`${base}-nombre`} type="text" value={nombre} maxLength={80} autoComplete="given-name"
          onChange={(evento) => escribirNombre(evento.target.value)} />
      </div>

      <Opciones leyenda="¿Tenés contador o estudio? Invitalo." nombre="tiene-contador" valor={tiene} alElegir={elegirContador}
        opciones={[
          { valor: 'si', titulo: 'Sí', detalle: 'Lo invito ahora.' },
          { valor: 'no', titulo: 'No, por ahora', detalle: 'Lo podés invitar cuando quieras.' },
        ]} />

      {tiene === 'si' && (
        <div className="profesionales">
          {tarjetas.map((t, indice) => (
            <section className="tarjeta" key={t.id} aria-label={`Profesional ${indice + 1}`}>
              <div className="campo">
                <label htmlFor={`${base}-correo-${t.id}`}>Email de tu contador o estudio</label>
                <input id={`${base}-correo-${t.id}`} type="email" inputMode="email" autoComplete="off" autoCapitalize="none"
                  placeholder="nombre@estudio.com" value={t.correo} maxLength={254}
                  onChange={(evento) => editar(t.id, { correo: evento.target.value })} />
                {t.correo.trim() && (
                  <p className="ayuda" role="status">
                    Le mandamos una invitación a {t.correo.trim()} cuando abras el libro. La acepta desde su cuenta de
                    finperz o creando su perfil de profesional.
                  </p>
                )}
              </div>
              <div className="campo">
                <label htmlFor={`${base}-especialidad-${t.id}`}>Qué hace</label>
                <select id={`${base}-especialidad-${t.id}`} value={t.especialidad}
                  onChange={(evento) => editar(t.id, { especialidad: evento.target.value as Especialidad })}>
                  {especialidades.map((e) => <option key={e.valor} value={e.valor}>{e.titulo}</option>)}
                </select>
              </div>
              <fieldset className="campo">
                <legend className="leyenda">Qué puede hacer</legend>
                <div className="verificaciones">
                  <label><input type="checkbox" checked disabled /> Ver todo</label>
                  <label><input type="checkbox" checked={t.confirmar} onChange={(evento) => editar(t.id, { confirmar: evento.target.checked })} />
                    {' '}Confirmar propuestas (asientos que arma finperz o la bandeja)</label>
                  <label><input type="checkbox" checked={t.aprobar} onChange={(evento) => editar(t.id, { aprobar: evento.target.checked })} />
                    {' '}Aprobar el cierre del mes (con segundo factor)</label>
                </div>
              </fieldset>
              {tarjetas.length > 1 && (
                <button type="button" className="boton boton--secundario boton--chico"
                  onClick={() => cambiar(tarjetas.filter((x) => x.id !== t.id))}>Quitar</button>
              )}
            </section>
          ))}
          <button type="button" className="boton boton--secundario boton--chico" disabled={tarjetas.length >= 5}
            onClick={() => { cambiar([...tarjetas, nueva(siguiente)]); avanzar(siguiente + 1); }}>
            Sumar otro profesional
          </button>
          <p className="ayuda">
            Solo necesitamos su email. Le llega una invitación: si ya usa finperz, la acepta y tu negocio pasa a su lista
            de clientes; si no, crea su perfil de profesional. Arranca viendo todo; lo demás, solo si vos lo marcás. La
            invitación sale cuando abrís el libro.
          </p>
        </div>
      )}

      <p className="ayuda">Después te preguntamos por tus finanzas personales y por tu negocio. Cada uno va en un libro separado.</p>
      <Errores mensajes={estado.errores} />
      <Acciones atras="/empezar" pendiente={pendiente} />
      </CamposActivos>
    </form>
  );
}
