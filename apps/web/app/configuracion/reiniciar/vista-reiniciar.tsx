'use client';

import type { PreviaReinicio, ResultadoReinicio } from '@finperz/motor';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  createContext, useContext, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type InputHTMLAttributes, type ReactNode, type RefObject,
} from 'react';
import { confirmarReinicioAccion, iniciarGoogleReinicioAccion, type EstadoReinicio } from './acciones';

type Modo = 'todo' | 'movimientos';
type Paso = 'portada' | 'modo' | 'cantidades' | 'confirmar';
type Empresa = { libroId: string; sujetoId: string; negocio: string; otras: boolean; secundaria: boolean };
type Final = { empresa: Empresa; previa: PreviaReinicio; ok: ResultadoReinicio };
type Errores = Partial<Record<'modo' | 'archivos' | 'nombre' | 'contrasena' | 'google' | 'codigo' | 'general', string>>;
export type VueltaGoogle = 'ok' | 'otra-cuenta' | 'error' | null;

const NO_VUELVE = 'Lo cargado sale de la app y no lo vas a poder recuperar desde acá.';
const CORTE = 'Se cortó la conexión y no sabemos si el reinicio llegó a hacerse. Probá de nuevo: repetir el pedido no reinicia dos veces.';
const GOOGLE_NO: Record<'otra-cuenta' | 'error', string> = {
  'otra-cuenta': 'Elegiste otra cuenta de Google. Elegí la misma con la que entrás a finperz.',
  error: 'No pudimos confirmar con Google, o pasaron más de 5 minutos. Probá de nuevo.',
};
const SALE: [keyof PreviaReinicio['sale_de_la_app'], string][] = [
  ['asientos', 'Movimientos'], ['importaciones', 'Importaciones'], ['propuestas_pendientes', 'Pendientes de la Bandeja'],
  ['meses_cerrados', 'Meses cerrados'], ['arqueos', 'Arqueos de caja'], ['invitaciones_pendientes', 'Invitaciones pendientes'],
  ['agentes', 'Agentes'], ['credenciales', 'Claves de agentes'],
];
const SALE_CON_TODO: typeof SALE = [
  ['cuentas_propias', 'Cuentas propias'], ['sucursales_turnos', 'Sucursales y turnos'], ['otras_personas', 'Otras personas con acceso'],
];
const COMPLETAR: [keyof PreviaReinicio['por_completar'], string][] = [
  ['medios_pago', 'Medios de pago sin cuenta'], ['billeteras', 'Billeteras sin sus cuentas'],
  ['compra_habitual', 'Proveedores sin su cuenta de compra habitual'], ['uso_mixto', 'Gastos de uso mixto sin cuenta'],
  ['reglas_sin_destino', 'Reglas que no pasan porque su cuenta no pasa'], ['reglas_desactivadas', 'Reglas desactivadas, que no pasan'],
  ['cuentas_provisorias', 'Cuentas que no pasan'],
];
const contar = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

const Marco = createContext<{ final: Final | null; terminar: (final: Final) => void; enviando: RefObject<boolean> } | null>(null);
const useMarco = () => useContext(Marco)!;

export function MarcoReinicio({ children }: { children: ReactNode }) {
  const [final, terminar] = useState<Final | null>(null);
  const enviando = useRef(false);
  return <Marco value={{ final, terminar, enviando }}>{children}</Marco>;
}

/** Una pantalla del recorrido: título con foco al llegar y, si algo falla, foco en lo que hay que corregir. */
function Pantalla({ etiqueta, titulo, bajada, foco = true, errores, enviar, children }: {
  etiqueta: string; titulo: string; bajada?: string; foco?: boolean; errores?: Errores;
  enviar?: (evento: FormEvent) => void; children: ReactNode;
}) {
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (foco) h1.current?.focus(); }, [foco]);
  useEffect(() => {
    const falla = h1.current?.parentElement?.querySelector<HTMLElement>('[data-falla]');
    (falla?.querySelector<HTMLElement>('input:checked') ?? falla?.querySelector<HTMLElement>('input, button') ?? falla)?.focus();
  }, [errores]);
  return (
    <div className="reinicio">
      <p className="etiqueta">/ {etiqueta} :</p>
      <h1 className="titulo" ref={h1} tabIndex={-1}>{titulo}</h1>
      {bajada && <p className="bajada">{bajada}</p>}
      {errores?.general && <Alerta falla><p>{errores.general}</p></Alerta>}
      {enviar ? <form noValidate onSubmit={enviar}>{children}</form> : children}
    </div>
  );
}

const Tarjeta = ({ titulo, children }: { titulo: string; children: ReactNode }) =>
  <section className="tarjeta"><h2 className="reinicio-titulo">{titulo}</h2>{children}</section>;
const Alerta = ({ children, falla }: { children: ReactNode; falla?: boolean }) =>
  <div className="aviso aviso--alerta" role="alert" tabIndex={-1} data-falla={falla ? '' : undefined}>{children}</div>;
const Lista = ({ items }: { items: (string | false)[] }) =>
  <ul className="reinicio-lista">{items.map((item) => item && <li key={item}>{item}</li>)}</ul>;

function Campo({ id, etiqueta, ayuda, error, ...input }: { id: string; etiqueta: ReactNode; ayuda?: string; error?: string }
  & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="campo" data-falla={error ? '' : undefined}>
      <label htmlFor={id}>{etiqueta}</label>
      <input id={id} aria-invalid={Boolean(error)} aria-describedby={`${ayuda ? `${id}-ayuda ` : ''}${id}-error`} {...input} />
      {ayuda && <p className="ayuda" id={`${id}-ayuda`}>{ayuda}</p>}
      <p className="error" id={`${id}-error`} role="alert">{error}</p>
    </div>
  );
}

function Opciones<T extends string>({ nombre, leyenda, visible, ayuda, opciones, valor, elegir, error }: {
  nombre: string; leyenda: string; visible?: boolean; ayuda?: string; opciones: [T, string, string?][]; valor: T | null;
  elegir: (valor: T) => void; error?: string;
}) {
  return (
    <fieldset className="campo" role="radiogroup" aria-invalid={Boolean(error)} aria-describedby={`${nombre}-error`} data-falla={error ? '' : undefined}>
      <legend className={visible ? 'reinicio-titulo' : 'solo-lectura'}>{leyenda}</legend>
      {ayuda && <p className="ayuda">{ayuda}</p>}
      <div className="opciones">
        {opciones.map(([clave, titulo, detalle]) => (
          <label className="opcion" key={clave}>
            <input type="radio" name={nombre} value={clave} checked={valor === clave} onChange={() => elegir(clave)} />
            <span className="caja"><strong>{titulo}</strong>{detalle && <small>{detalle}</small>}</span>
          </label>
        ))}
      </div>
      <p className="error" id={`${nombre}-error`} role="alert">{error}</p>
    </fieldset>
  );
}

function Cantidades({ previa, modo }: { previa: PreviaReinicio; modo: Modo }) {
  const filas = modo === 'todo' ? [...SALE, ...SALE_CON_TODO] : SALE;
  return (
    <>
      <dl className="reinicio-cantidades">
        {filas.map(([clave, etiqueta]) => <div key={clave}><dt>{etiqueta}</dt><dd>{previa.sale_de_la_app[clave].toLocaleString('es-AR')}</dd></div>)}
      </dl>
      {modo === 'todo' && <p className="ayuda">Las cuentas, las sucursales y los turnos cuentan también lo desactivado. «Cuentas propias» incluye las que la app creó sola.</p>}
    </>
  );
}

function PorCompletar({ previa }: { previa: PreviaReinicio }) {
  const faltan = COMPLETAR.filter(([clave]) => previa.por_completar[clave].cantidad > 0);
  if (!faltan.length) return null;
  const detalle = faltan.map(([clave, etiqueta]) => `${etiqueta} (${previa.por_completar[clave].cantidad}): ${previa.por_completar[clave].nombres.join(', ')}.`);
  return <Tarjeta titulo="Qué vas a tener que completar después"><Lista items={detalle} /></Tarjeta>;
}

const Enlaces = ({ principal, otro }: { principal: [string, string]; otro?: [string, string] }) => (
  <div className="acciones">
    <Link className="boton boton--tinta" href={principal[1]}>{principal[0]}</Link>
    {otro && <Link className="boton boton--secundario" href={otro[1]}>{otro[0]}</Link>}
  </div>
);

function Resultado({ final: { empresa: { negocio, secundaria }, previa, ok } }: { final: Final }) {
  const reversas = <p className="ayuda">{ok.asientos_revertidos + ok.propuestas_descartadas === 0 ? '«Mis finanzas» no cambió.'
    : `En «Mis finanzas»: ${contar(ok.asientos_revertidos, 'movimiento dado vuelta', 'movimientos dados vuelta')} y ${
      contar(ok.propuestas_descartadas, 'propuesta descartada', 'propuestas descartadas')}.`}</p>;
  if (ok.sujeto_nuevo_id) {
    const nueva = `sujeto=${encodeURIComponent(ok.sujeto_nuevo_id)}`;
    return (
      <Pantalla etiqueta={`Configuración · ${negocio}`} titulo={`${negocio} quedó sin movimientos`}
        bajada="Tus cuentas, la configuración, las reglas activas y las personas con acceso siguen como estaban.">
        <Tarjeta titulo="Lo que salió de la app"><Cantidades previa={previa} modo="movimientos" />{reversas}</Tarjeta>
        <PorCompletar previa={previa} />
        <p>Ahora cargá de nuevo la fecha de inicio, los saldos y el stock inicial. Después ya podés importar tus archivos de Fudo.</p>
        <Enlaces principal={['Cargar fecha de inicio y saldos', `/empezar/primer-dia?${nueva}`]} otro={['Ir al Inicio', `/?${nueva}`]} />
      </Pantalla>
    );
  }
  return (
    <Pantalla etiqueta={negocio} titulo={`${negocio} empieza de cero`} bajada={`Los movimientos, las cuentas, las reglas y la configuración salieron de la app. ${
      secundaria ? `Tus otras empresas siguen activas. Para volver a usar ${negocio}, sumala como empresa adicional.` : 'Para usarla de nuevo, hacé la introducción.'}`}>
      {reversas}
      {secundaria ? <Enlaces principal={['Ir al Inicio', '/']} otro={['Sumar como empresa adicional', '/empezar/estructura']} />
        : <Enlaces principal={['Empezar la introducción', '/empezar']} />}
    </Pantalla>
  );
}

/** La empresa de la dirección ya no se ve: o recién se reinició, y va el resultado, o no hay nada para hacer acá. */
export function SinEmpresa({ libroId }: { libroId: string }) {
  const { final, enviando } = useMarco();
  const router = useRouter();
  const propio = final?.empresa.libroId === libroId ? final : null;
  useEffect(() => { if (!propio && !enviando.current) router.replace('/'); }, [propio, enviando, router]);
  return propio ? <Resultado final={propio} /> : <Link className="enlace" href="/">Ir al Inicio</Link>;
}

export function VistaReiniciar({ empresa, previa, conContrasena, modoInicial, google }: {
  empresa: Empresa; previa: PreviaReinicio; conContrasena: boolean; modoInicial: Modo | null; google: VueltaGoogle;
}) {
  const { negocio, sujetoId, libroId, otras, secundaria } = empresa;
  const { final, terminar, enviando: enCurso } = useMarco();
  const router = useRouter();
  const deshabilitado = previa.motivos.some(({ codigo }) => codigo === 'deshabilitado');
  const [pasoElegido, setPaso] = useState<Paso | null>(modoInicial && 'confirmar');
  const paso = deshabilitado ? null : pasoElegido;
  const [modo, setModo] = useState(modoInicial);
  const [archivos, setArchivos] = useState<'si' | 'no' | null>(null);
  const [datos, setDatos] = useState({ nombre: '', contrasena: '', codigo: '' });
  const [googleUsado, setGoogleUsado] = useState(false);
  const googleListo = google === 'ok' && modo === modoInicial && !googleUsado;
  const [errores, setErrores] = useState<Errores>(google && google !== 'ok' ? { general: GOOGLE_NO[google] } : {});
  const [enviando, setEnviando] = useState(false);
  const [incierto, setIncierto] = useState<string | null>(null);
  const [motivo, setMotivo] = useState<string | null>(null);
  // La clave cambia solo con la empresa, el modo o el nombre, y sobrevive a la ida a Google.
  const guardada = `finperz-reinicio:${sujetoId}:${modo}:${negocio}`;

  useEffect(() => { if (sessionStorage.getItem(`${guardada}:incierto`)) setIncierto((actual) => actual ?? CORTE); }, [guardada]);

  if (final && (final.ok.libro_nuevo_id ?? final.empresa.libroId) === libroId) return <Resultado final={final} />;

  const ir = (destino: Paso) => {
    setErrores({});
    setPaso(destino);
  };
  const seguir = (evento: FormEvent, falla: Errores | null, destino: Paso) => {
    evento.preventDefault();
    if (falla) return setErrores(falla);
    if (destino === 'cantidades') router.refresh(); // Las cantidades y los motivos, a este momento.
    ir(destino);
  };
  const conCorte = (texto: string) => {
    sessionStorage.setItem(`${guardada}:incierto`, 'si');
    setIncierto(texto);
  };
  /** Un pedido por vez. Devuelve null si se cortó o si el servidor mandó a otra página. */
  const pedir = async <T,>(accion: () => Promise<T>, alCortar: () => void): Promise<T | null> => {
    if (enCurso.current) return null;
    enCurso.current = true;
    setEnviando(true);
    setErrores({});
    try {
      return await accion();
    } catch (error) {
      if (!String((error as { digest?: unknown }).digest).startsWith('NEXT_REDIRECT')) alCortar();
      return null;
    } finally {
      enCurso.current = false;
      setEnviando(false);
    }
  };
  const irAGoogle = async () => {
    const fallo = await pedir(() => iniciarGoogleReinicioAccion({ sujeto_id: sujetoId, modo }), () => setErrores({ google: 'No pudimos abrir Google. Probá de nuevo.' }));
    if (fallo) setErrores({ google: fallo.error });
  };
  const reiniciar = async (evento: FormEvent) => {
    evento.preventDefault();
    const { nombre, contrasena, codigo } = datos;
    const faltan: Errores = {
      ...(nombre !== negocio && { nombre: `El nombre no coincide. Escribilo igual: ${negocio}.` }),
      ...(conContrasena && !contrasena && { contrasena: 'Escribí tu contraseña.' }),
      ...(!conContrasena && !googleListo && { google: 'Confirmá con Google antes de seguir.' }),
      ...(!/^\d{6}$/.test(codigo) && { codigo: 'El código tiene 6 números.' }),
    };
    if (Object.keys(faltan).length) return setErrores(faltan);
    const clave_idempotencia = sessionStorage.getItem(guardada) ?? crypto.randomUUID();
    sessionStorage.setItem(guardada, clave_idempotencia);
    const estado = await pedir<EstadoReinicio>(async () => {
      const respuesta = await confirmarReinicioAccion({ sujeto_id: sujetoId, modo, nombre, codigo, contrasena, clave_idempotencia });
      if ('ok' in respuesta) {
        sessionStorage.removeItem(guardada);
        sessionStorage.removeItem(`${guardada}:incierto`);
        terminar({ empresa, previa, ok: respuesta.ok });
      }
      return respuesta;
    }, () => conCorte(CORTE));
    setDatos({ nombre, contrasena: '', codigo: '' });
    // «Solo los movimientos» sigue en la empresa nueva, con su menú.
    if (estado && 'ok' in estado && estado.ok.libro_nuevo_id) router.replace(`/configuracion/reiniciar?libro=${estado.ok.libro_nuevo_id}`);
    if (!estado || 'ok' in estado) return;
    if (estado.incierto) return conCorte(estado.error);
    if (estado.campo === 'google') setGoogleUsado(true);
    // Después de un corte no se afirma que no pasó nada: el primer envío pudo haber llegado.
    const error = incierto || estado.estado === 409 ? estado.error.replace('No se reinició nada.', '').trim() : estado.error;
    if (estado.estado === 409 && !incierto) return setMotivo(error);
    setErrores({ [estado.campo ?? 'general']: error });
  };

  const paraPantalla = (n: number) => ({ etiqueta: `Reiniciar la empresa · Paso ${n} de 3`, errores });
  const botones = (seguirCon: string, atras: Paso | null) => (
    <div className="acciones">
      <button className="boton boton--tinta" disabled={enviando} aria-busy={enviando}>{seguirCon}</button>
      {atras && <button className="boton boton--secundario" type="button" disabled={enviando} onClick={() => ir(atras)}>Volver</button>}
    </div>
  );
  const campo = (id: keyof typeof datos) => ({
    id, value: datos[id], error: errores[id], onChange: (evento: ChangeEvent<HTMLInputElement>) => setDatos({ ...datos, [id]: evento.target.value }),
  });

  if (motivo || (!previa.puede && !deshabilitado && !incierto)) {
    return (
      <Pantalla key="frenado" etiqueta={`Reiniciar la empresa · ${negocio}`} titulo="No se puede reiniciar">
        <Alerta><p><strong>No se reinició nada.</strong> {negocio} y «Mis finanzas» siguen como estaban.</p></Alerta>
        <Tarjeta titulo="Por qué">
          <Lista items={motivo ? [motivo] : previa.motivos.map(({ mensaje }) => mensaje)} />
          <Enlaces principal={['Ver «Mis finanzas»', '/mis-finanzas']} otro={['Volver', `/?sujeto=${encodeURIComponent(sujetoId)}`]} />
        </Tarjeta>
      </Pantalla>
    );
  }
  if (paso === 'modo') {
    return (
      <Pantalla key={paso} {...paraPantalla(1)} titulo="¿Qué querés reiniciar?"
        enviar={(evento) => seguir(evento, modo ? null : { modo: 'Elegí qué querés reiniciar.' }, 'cantidades')}>
        <Opciones nombre="modo" leyenda={`Qué reiniciar en ${negocio}`} valor={modo} elegir={(valor) => { setModo(valor); setErrores({}); }} error={errores.modo} opciones={[
          ['movimientos', 'Solo los movimientos', 'Quedan tus cuentas, la configuración, las reglas activas y las personas con acceso. Salen los movimientos, los saldos, la fecha de inicio, el stock inicial, las invitaciones pendientes y los agentes.'],
          ['todo', 'Todo', `Salen también tus cuentas, las reglas, la configuración y el acceso de las otras personas. ${secundaria
            ? 'Tus otras empresas y la introducción no cambian: para volver a cargarla, la agregás como empresa adicional.' : 'Volvés a la introducción.'}`],
        ]} />
        {botones('Ver qué sale', 'portada')}
      </Pantalla>
    );
  }
  if (paso === 'cantidades' && modo) {
    const { asientos_a_revertir: aRevertir, propuestas_a_descartar: aDescartar } = previa.mis_finanzas;
    const sinArchivos = archivos === 'si' ? null
      : { archivos: archivos ? 'Bajá los archivos desde Fudo y guardalos antes de seguir.' : 'Contestá si guardaste tus archivos.' };
    return (
      <Pantalla key={paso} {...paraPantalla(2)} titulo={`Qué sale de ${negocio}`}
        enviar={(evento) => seguir(evento, sinArchivos, 'confirmar')}>
        <Tarjeta titulo={modo === 'todo' ? 'Todo' : 'Solo los movimientos'}>
          <Cantidades previa={previa} modo={modo} />
          <Lista items={[
            'Las invitaciones pendientes, los agentes y sus claves no pasan. Si los necesitás, los creás de nuevo.',
            modo === 'movimientos' ? 'Las personas que ya aceptaron conservan el acceso.' : 'Las otras personas pierden el acceso, aunque ya lo hayan aceptado.',
            modo === 'movimientos' && 'La fecha de inicio, los saldos y el stock inicial los volvés a cargar.',
            modo === 'todo' && secundaria && `Tus otras empresas no se tocan y la introducción no se reinicia. Si después querés volver a usar ${negocio}, la sumás como empresa adicional.`,
          ]} />
        </Tarjeta>
        {modo === 'movimientos' && <PorCompletar previa={previa} />}
        <Tarjeta titulo="Qué pasa en «Mis finanzas»">
          <Lista items={aRevertir + aDescartar === 0 ? ['«Mis finanzas» no cambia.'] : [
            `Se dan vuelta, con su fecha original, los movimientos que anotó ${negocio}, para que la plata no se cuente dos veces: ${aRevertir}.`,
            `Se descartan las propuestas sin confirmar que mandó ${negocio}: ${aDescartar}.`,
            previa.aviso_mis_finanzas !== null && `${previa.aviso_mis_finanzas} También puede quedar en negativo.`,
            'El resto de «Mis finanzas» no cambia.',
          ]} />
        </Tarjeta>
        <Opciones nombre="archivos" leyenda="¿Guardaste tus archivos de Fudo?" visible ayuda="Los vas a necesitar para volver a importar."
          opciones={[['si', 'Sí, los tengo'], ['no', 'Todavía no']]} valor={archivos} elegir={(valor) => { setArchivos(valor); setErrores({}); }} error={errores.archivos} />
        {botones('Seguir', 'modo')}
      </Pantalla>
    );
  }
  if (paso === 'confirmar') {
    return (
      <Pantalla key={paso} {...paraPantalla(3)} titulo="Confirmá que sos vos" enviar={reiniciar}>
        <p className="aviso aviso--alerta"><strong>Vas a reiniciar {modo === 'todo' ? 'todo lo' : 'los movimientos'} de {negocio}.</strong> {NO_VUELVE}</p>
        <Campo {...campo('nombre')} etiqueta={<>Escribí el nombre del negocio: <strong>{negocio}</strong></>} type="text" autoComplete="off" />
        {conContrasena ? <Campo {...campo('contrasena')} etiqueta="Tu contraseña" type="password" autoComplete="current-password" /> : (
          <div className="campo" data-falla={errores.google ? '' : undefined}>
            <p className="ayuda" id="google-ayuda">
              Entrás con Google, así que no tenés contraseña en finperz. Elegí tu cuenta de Google y escribí un código nuevo del autenticador.
              Si se corta la conexión, puede que no puedas recuperar la respuesta desde acá, y después de 5 minutos seguro que no: fijate en el Inicio cómo quedó.
            </p>
            <div><button className="boton boton--secundario" type="button" disabled={enviando} onClick={irAGoogle} aria-describedby="google-ayuda google-error">Volver a entrar con Google</button></div>
            <p className="ayuda" role="status">{googleListo && 'Listo: confirmaste con Google.'}</p>
            <p className="error" id="google-error" role="alert">{errores.google}</p>
          </div>
        )}
        <Campo {...campo('codigo')} etiqueta="Código del autenticador" ayuda="Son los 6 números de tu app de códigos." className="campo-codigo" type="text"
          inputMode="numeric" maxLength={6} autoComplete="one-time-code" />
        {incierto && <Alerta><p>{incierto}</p><Link className="enlace" href="/">Comprobar en el Inicio cómo quedó</Link></Alerta>}
        {botones(enviando ? 'Reiniciando…' : modo === 'todo' ? 'Reiniciar todo' : 'Reiniciar los movimientos', incierto ? null : 'cantidades')}
      </Pantalla>
    );
  }
  return (
    <Pantalla key="portada" etiqueta={`Configuración · ${negocio}`} titulo="Reiniciar la empresa" foco={paso !== null} errores={deshabilitado ? undefined : errores}
      bajada={`Para empezar de nuevo con ${negocio}. ${NO_VUELVE}`}>
      {deshabilitado ? <Alerta><p>Reiniciar la empresa no está habilitado en esta base.</p></Alerta> : (
        <Tarjeta titulo="Cómo es">
          <Lista items={[
            'Elegís qué reiniciar y ves cuánto sale de la app.', 'Escribís el nombre del negocio y confirmás que sos vos.',
            `${otras ? 'Tus otras empresas no cambian. ' : ''}De «Mis finanzas» se da vuelta solo lo que anotó ${negocio}.`,
          ]} />
          <div className="acciones"><button className="boton boton--tinta" type="button" onClick={() => ir('modo')}>Elegir qué reiniciar</button></div>
        </Tarjeta>
      )}
    </Pantalla>
  );
}
