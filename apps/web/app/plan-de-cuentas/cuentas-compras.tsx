'use client';

import type { InicioStock } from '@finperz/motor';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { parsearImporteArgentino } from '../empezar/primer-dia/dinero';
import { formatearCentavos, mesArgentinoActual, nombreMes } from '../formato-dinero';
import { accionCuentaCompra, type CuentaCreada } from './acciones';
import type { CuentaVistaPlan } from './vista-plan-cuentas';

type TipoGasto = { nombre: string; detalle: string; ejemplo: string };
export const TIPOS_GASTO: Record<string, TipoGasto> = {
  mercaderia: { nombre: 'Mercadería e insumos', detalle: 'Lo que vendés o usás para prepararlo.', ejemplo: 'Ej. Hielo' },
  sueldos: { nombre: 'Sueldos y personal', detalle: 'Sueldos, cargas sociales, personal eventual.', ejemplo: 'Ej. Uniformes' },
  administrativo: { nombre: 'Administrativo', detalle: 'Alquiler, luz, honorarios.', ejemplo: 'Ej. Fumigación' },
  comercial: { nombre: 'Comercial', detalle: 'Publicidad, promociones, volantes.', ejemplo: 'Ej. Volantes' },
  bancario_financiero: { nombre: 'Bancario y financiero', detalle: 'Intereses y cargos financieros.', ejemplo: 'Ej. Intereses por mora' },
  impuestos: { nombre: 'Impuestos', detalle: 'Monotributo, Ingresos Brutos, tasas.', ejemplo: 'Ej. Sellos' },
};
export const nombreTipoGasto = (tipo: string | null) => (tipo ? TIPOS_GASTO[tipo]?.nombre ?? tipo : 'Sin clasificar');

export type ModoCompra = { tipo: 'crear' } | { tipo: 'clasificar' | 'pasar'; cuenta: CuentaVistaPlan };
type Formulario = { tipo: string; nombre: string; stock: string; mes: string; habia: string; monto: string };
type Errores = Partial<Record<keyof Formulario | 'general', string>>;

const mayuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);
const sinPrefijo = (nombre: string) => nombre.replace(/\s+/g, ' ').replace(/^\s*(compras|stock)\s*-\s*/i, '').trim();

function Opciones({ campo, titulo, opciones, valor, error, nota, ayuda, onElegir, ocultarTitulo }: {
  campo: string; titulo: string; opciones: [valor: string, titulo: string, detalle: string][]; valor: string;
  error?: string; nota?: string; ayuda?: string; onElegir: (valor: string) => void; ocultarTitulo?: boolean;
}) {
  const describe = [error && `compra-error-${campo}`, nota && `compra-nota-${campo}`, ayuda && `compra-ayuda-${campo}`].filter(Boolean).join(' ') || undefined;
  return (
    <fieldset className="campo" data-error={error ? '' : undefined} aria-describedby={describe}>
      <legend className={ocultarTitulo ? 'solo-lectores' : undefined}>{titulo}</legend>
      {nota && <p className="ayuda" id={`compra-nota-${campo}`}>{nota}</p>}
      <div className="opciones">
        {opciones.map(([v, nombre, detalle]) => (
          <label key={v} className="opcion">
            <input type="radio" name={`compra-${campo}`} value={v} checked={valor === v} onChange={() => onElegir(v)} />
            <span className="caja"><strong>{nombre}</strong><small>{detalle}</small></span>
          </label>
        ))}
      </div>
      {ayuda && <p className="ayuda" id={`compra-ayuda-${campo}`}>{ayuda}</p>}
      {error && <p className="error" role="alert" id={`compra-error-${campo}`}>{error}</p>}
    </fieldset>
  );
}

function Texto({ campo, titulo, valor, error, ayuda, onEscribir, ...resto }: {
  campo: string; titulo: string; valor: string; error?: string; ayuda?: string; onEscribir: (valor: string) => void;
  className?: string; inputMode?: 'decimal'; placeholder: string; maxLength?: number;
}) {
  const describe = [error && `compra-error-${campo}`, ayuda && `compra-ayuda-${campo}`].filter(Boolean).join(' ') || undefined;
  return (
    <div className="campo" data-error={error ? '' : undefined}>
      <label htmlFor={`compra-${campo}`}>{titulo}</label>
      <input {...resto} id={`compra-${campo}`} type="text" autoComplete="off" value={valor} aria-invalid={error ? true : undefined}
        aria-describedby={describe} onChange={(e) => onEscribir(e.target.value)} />
      {error && <p className="error" role="alert" id={`compra-error-${campo}`}>{error}</p>}
      {ayuda && <p className="ayuda" id={`compra-ayuda-${campo}`}>{ayuda}</p>}
    </div>
  );
}

function Tarjeta({ codigo, nombre, texto }: { codigo?: string; nombre: string; texto: string }) {
  return <li>{codigo && <span className="plan-codigo">{codigo}</span>}<strong>{nombre}</strong><span className="ayuda">{texto}</span></li>;
}

export function CuentasCompras({ libroId, modo, general, rubroCostos, yaEstan, mes, inicio, onCerrar, onListo }: {
  libroId: string; modo: ModoCompra; general: CuentaVistaPlan; rubroCostos: CuentaVistaPlan | null; yaEstan: { para: string; cuenta: CuentaVistaPlan }[]; mes: string;
  inicio: InicioStock | null;
  onCerrar: () => void; onListo: (cuentas: CuentaCreada[]) => void;
}) {
  const cuenta = modo.tipo === 'crear' ? null : modo.cuenta;
  const [paso, setPaso] = useState<'tipo' | 'datos' | 'resumen'>('tipo');
  const [f, setF] = useState<Formulario>({ tipo: cuenta?.tipo_gasto ?? '', nombre: '', stock: '', mes: inicio?.mes_propuesto ?? '', habia: '', monto: '' });
  const [err, setErr] = useState<Errores>({});
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [enviando, setEnviando] = useState(false);
  const cerrojo = useRef(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  const vista = useRef<HTMLDivElement>(null);

  useEffect(() => { titulo.current?.focus(); }, [paso]);
  useEffect(() => {
    vista.current?.querySelector<HTMLElement>('p[data-error], [data-error] input:checked, [data-error] input')?.focus();
  }, [err]);

  // Otro dato es otro pedido: la clave se repite solo si se reintenta lo mismo.
  const cambiar = (dato: Partial<Formulario>) => { setF((antes) => ({ ...antes, ...dato })); setErr({}); setClave(crypto.randomUUID()); };
  const merc = f.tipo === 'mercaderia';
  const conStock = modo.tipo === 'pasar' || (merc && f.stock === 'si');
  const nombre = cuenta ? sinPrefijo(cuenta.nombre) : merc ? sinPrefijo(f.nombre) : f.nombre.replace(/\s+/g, ' ').trim();
  // Sin ningún número escrito (vacío o solo «$») falta el importe: no es cero.
  const inicial = f.habia === 'nada' ? 0n : /\d/.test(f.monto) ? parsearImporteArgentino(f.monto) : null;

  // Desde qué mes se cuenta (#508). Sin la consulta en la base (inicio null) queda como antes: rige el mes en curso.
  const meses = inicio?.meses ?? [];
  const varios = meses.length > 1;
  // Con más de un año abierto, el nombre del mes solo no alcanza para distinguirlo.
  const corto = (m: string) => meses.length > 12 ? nombreMes(m) : nombreMes(m).split(' ')[0];
  const elegido = meses.find((m) => m.mes === f.mes);
  const anterior = meses[meses.findIndex((m) => m.mes === f.mes) - 1];
  const desde = elegido ? corto(elegido.mes) : mes;
  const alEmpezar = varios || (elegido && elegido.mes !== mesArgentinoActual()) ? desde : 'este mes';
  const todoCerrado = inicio !== null && !elegido;
  const sinContar = f.habia === 'mercaderias' ? elegido?.mes_anterior_sin_contar ?? null : null;
  const frenado = todoCerrado || sinContar !== null || f.habia === 'sin-cargar';
  const mesInicio = elegido ? { mes_inicio: elegido.mes } : {};
  const comprasAntes = Object.entries((cuenta && inicio?.compras_por_cuenta[cuenta.id]) || {}).filter(([m]) => m < f.mes).sort(([a], [b]) => a < b ? -1 : 1);
  const listar = (partes: string[]) => partes.length > 1 ? `${partes.slice(0, -1).join(', ')} y ${partes.at(-1)}` : partes[0];

  const erroresInicial = (): Errores => ({
    ...(f.habia ? {} : { habia: 'Elegí una opción.' }),
    ...(f.habia === 'mercaderias' && inicial === null ? { monto: 'Escribí cuánto valía. Ej. 10.000,00. Si no había nada, escribí 0.' } : {}),
  });
  const seguir = (errores: Errores, siguiente: () => void) => { if (Object.keys(errores).length) setErr(errores); else { setErr({}); siguiente(); } };

  async function enviar(comando: Parameters<typeof accionCuentaCompra>[0], datos: Record<string, unknown>) {
    if (cerrojo.current) return;
    cerrojo.current = true;
    setEnviando(true);
    const r = await accionCuentaCompra(comando, clave, { libro_id: libroId, ...datos })
      .catch(() => ({ error: 'No pudimos guardar el cambio. Probá de nuevo.' } as Awaited<ReturnType<typeof accionCuentaCompra>>));
    if (r.cuentas) { onListo(r.cuentas); return; }
    cerrojo.current = false;
    setEnviando(false);
    // El motor decide; acá solo se vuelve a los datos, que siguen escritos.
    const texto = r.error ?? 'No pudimos guardar el cambio. Probá de nuevo.';
    if (modo.tipo === 'crear') setPaso('datos');
    setErr(modo.tipo === 'crear' && texto.includes('con ese nombre') ? { nombre: texto } : { general: texto });
  }
  const crear = () => enviar('crear_cuenta_compra', {
    nombre, tipo_gasto: f.tipo, ...(merc ? { lleva_stock: conStock } : {}), ...(conStock ? { stock_inicial: String(inicial), ...mesInicio } : {}),
  });

  const pantalla = (volver: ReactNode, etiqueta: string, encabezado: string, bajada: string, cuerpo: ReactNode) => (
    <div className="plan-pagina" ref={vista}>
      {volver}
      <header className="plan-cabecera"><div>
        <p className="etiqueta">/ {etiqueta} :</p>
        <h1 className="titulo" ref={titulo} tabIndex={-1}>{encabezado}</h1>
        <p className="bajada">{bajada}</p>
      </div></header>
      {err.general && <p className="aviso aviso--alerta" role="alert" tabIndex={-1} data-error="">{err.general}</p>}
      {cuerpo}
    </div>
  );
  const boton = (texto: string, onClick: () => void) => (
    <button type="button" className="plan-volver" disabled={enviando} onClick={onClick}>← {texto}</button>
  );
  const formulario = (alEnviar: () => void, texto: string, cuerpo: ReactNode, frenado = false) => (
    <form className="tarjeta plan-compra" noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); alEnviar(); }}>
      {cuerpo}
      <div className="acciones">
        <button type="submit" className="boton boton--tinta" disabled={enviando || frenado}>{enviando ? 'Guardando…' : texto}</button>
        <button type="button" className="boton boton--secundario" disabled={enviando} onClick={onCerrar}>Cancelar</button>
      </div>
    </form>
  );
  const elegirTipo = (pregunta: string) => (
    <Opciones campo="tipo" titulo={pregunta} ocultarTitulo valor={f.tipo} error={err.tipo} onElegir={(tipo) => cambiar({ tipo })}
      opciones={Object.entries(TIPOS_GASTO).map(([id, t]) => [id, t.nombre, t.detalle])} />
  );
  const preguntaMes = varios ? <>
    <Opciones campo="mes" titulo="¿Desde qué mes contamos el stock?" valor={f.mes} ayuda="Los meses cerrados no se pueden elegir."
      // Otro mes es otra pregunta: lo que había se responde de nuevo.
      onElegir={(m) => cambiar({ mes: m, habia: '', monto: '' })}
      opciones={meses.map(({ mes: m }, i) => [m, mayuscula(nombreMes(m)),
        i === 0 ? 'Es el más viejo sin cerrar.' : m === mesArgentinoActual() ? 'Es el mes en curso.' : 'Sigue abierto.'])} />
    {comprasAntes.length > 0 && (
      <p className="aviso" role="status"><strong>Las compras de {listar(comprasAntes.map(([m]) => corto(m)))} quedan enteras como costo.</strong>{' '}
        {mayuscula(listar(comprasAntes.map(([m, importe], i) => `en ${corto(m)} ${i ? '' : 'cargaste '}${formatearCentavos(importe)}`)))} de {nombre}.
        {' '}Si querés descontar lo que quedó a fin de {corto(comprasAntes[0][0])}, elegí {corto(comprasAntes[0][0])}.</p>
    )}
  </> : elegido && <p>Contamos el stock desde {nombreMes(elegido.mes)}.</p>;
  const preguntaInicial = todoCerrado ? (
    <p className="aviso aviso--alerta" role="alert"><strong>No hay ningún mes abierto.</strong> Para empezar a llevar stock hace falta un mes sin cerrar.</p>
  ) : (
    <div className="plan-compra-sub">
      {preguntaMes}
      {elegido?.tiene_conteo && <p className="aviso" role="status">Ya contaste el stock de {desde}. Si esto lo cambia, te vamos a pedir que lo revises.</p>}
      <Opciones campo="habia" titulo={`¿Cuánto había al empezar ${alEmpezar}?`} valor={f.habia} error={err.habia} onElegir={(habia) => cambiar({ habia })}
        nota={anterior && `Si te quedaba algo de las compras de ${corto(anterior.mes)}, elegí ${corto(anterior.mes)}: se descuenta cuando contás.`}
        opciones={[
          ['nada', 'No había nada', 'Arranca en cero.'],
          ['mercaderias', `Había, y está en ${general.nombre}`, 'Lo pasamos de ahí a la cuenta nueva.'],
          ['sin-cargar', 'Había, pero nunca se cargó', 'Por ahora se resuelve a mano.'],
        ]} />
      {sinContar && (
        <p className="aviso aviso--alerta" role="alert"><strong>Para pasar stock desde {desde}, primero contá el stock de {corto(sinContar)}.</strong> O elegí {corto(meses[0].mes)}.</p>
      )}
      {f.habia === 'mercaderias' && !sinContar && (
        <Texto campo="monto" titulo="¿Cuánto valía, en pesos?" className="monto" inputMode="decimal" placeholder="0,00" valor={f.monto} error={err.monto}
          onEscribir={(monto) => cambiar({ monto })}
          ayuda={elegido
            ? `Desde ${desde} podés pasar hasta ${formatearCentavos(elegido.disponible_centavos)} de ${general.nombre}. El total no cambia.`
            : `Hoy ${general.nombre} tiene ${formatearCentavos(general.saldo_centavos ?? '0')}. El total de tu stock no cambia.`} />
      )}
      {f.habia === 'sin-cargar' && (
        <p className="aviso aviso--alerta" role="alert"><strong>Esto todavía no se puede hacer desde acá.</strong> Hablalo con quien lleva la contabilidad: primero hay que cargar lo que había. Después volvés y seguís.</p>
      )}
      <p className="ayuda">Si {alEmpezar === 'este mes' ? alEmpezar : `desde ${desde}`} ya cargaste compras de {nombre || 'esto'} en otra cuenta, también hay que acomodarlas a mano.</p>
    </div>
  );
  const guarda = 'Guarda lo que quedó de un mes para el otro.';

  if (cuenta && modo.tipo === 'clasificar') {
    return pantalla(boton('Volver a la cuenta', onCerrar), `Plan de cuentas · ${cuenta.codigo}`, cuenta.nombre,
      `¿Qué estás pagando con esta cuenta? Hoy figura ${cuenta.tipo_gasto ? `en ${nombreTipoGasto(cuenta.tipo_gasto)}` : 'sin clasificar'}.`,
      formulario(() => seguir(f.tipo ? {} : { tipo: 'Elegí una opción.' }, () => void enviar('asignar_tipo_gasto', { cuenta_id: cuenta.id, tipo_gasto: f.tipo })), 'Guardar', <>
        {elegirTipo('¿Qué estás pagando con esta cuenta?')}
        <p className="aviso" role="note"><strong>No cambia dónde aparece en el Resultado.</strong> La cuenta sigue en el mismo lugar, con el mismo código y los mismos movimientos. Los números que ya cargaste no cambian.</p>
        {merc && rubroCostos && cuenta.padre_id !== rubroCostos.id && (
          <p className="ayuda">Esta cuenta no va a llevar stock: por ahora solo se puede en las cuentas de {rubroCostos.codigo} {rubroCostos.nombre}.</p>
        )}
      </>));
  }
  if (cuenta) {
    return pantalla(boton('Volver a la cuenta', onCerrar), `Plan de cuentas · ${cuenta.codigo}`, `Empezar a llevar stock de ${nombre}`,
      varios ? 'Elegí el mes y decinos cuánto había. Después, a fin de cada mes te vamos a pedir cuánto quedó.'
        : `Desde ${desde}, lo que tenés guardado va en una cuenta aparte.`,
      formulario(() => seguir(erroresInicial(), () => void enviar('llevar_stock_cuenta', { cuenta_id: cuenta.id, stock_inicial: String(inicial), ...mesInicio })), 'Empezar a llevar stock', <>
        {preguntaInicial}
        <div className="plan-compra-resumen">
          <h2 className="plan-seccion-titulo">Cómo queda</h2>
          <ul className="plan-compra-par">
            <Tarjeta codigo={cuenta.codigo} nombre={cuenta.nombre} texto="Ya existe. Las compras se siguen cargando acá." />
            <Tarjeta nombre={`Stock - ${nombre}`} texto={`Se crea ahora. ${guarda}`} />
          </ul>
        </div>
        <p className="aviso" role="note"><strong>Los meses cerrados no se tocan.</strong> Las compras de los meses cerrados quedan donde están.</p>
      </>, frenado));
  }
  if (paso === 'tipo') {
    return pantalla(boton('Volver al plan de cuentas', onCerrar), 'Cuenta nueva · Paso 1 de 3', '¿Qué estás pagando?', 'Elegí una opción. Así sabemos dónde crear la cuenta.',
      formulario(() => seguir(f.tipo ? {} : { tipo: 'Elegí una opción.' }, () => setPaso('datos')), 'Seguir', <>
        {elegirTipo('¿Qué estás pagando?')}
        {yaEstan.length > 0 && (
          <div className="aviso" role="note"><strong>Estas cuentas ya están, no crees otra:</strong>
            <ul className="plan-compra-lista">{yaEstan.map(({ para, cuenta: c }) => <li key={c.id}>{para}: <strong>{c.codigo} {c.nombre}</strong>.</li>)}</ul>
          </div>
        )}
        <p className="aviso" role="note"><strong>¿Es algo que te va a durar años?</strong> Una heladera, una máquina de café o un mueble no van acá: se cargan aparte, como bienes del negocio (bienes de uso).</p>
      </>));
  }
  if (paso === 'datos') {
    const errores = (): Errores => ({
      ...(nombre ? {} : { nombre: 'Escribí un nombre.' }), ...(merc && !f.stock ? { stock: 'Elegí una opción.' } : {}), ...(conStock ? erroresInicial() : {}),
    });
    return pantalla(boton('Cambiar qué estás pagando', () => { setErr({}); setPaso('tipo'); }), 'Cuenta nueva · Paso 2 de 3', nombreTipoGasto(f.tipo),
      merc ? 'Ponele nombre y decinos si a fin de mes contás lo que quedó.' : 'Ponele nombre a la cuenta.',
      formulario(() => seguir(errores(), () => setPaso('resumen')), 'Ver resumen', <>
        <Texto campo="nombre" titulo={merc ? '¿Qué comprás?' : 'Nombre de la cuenta'} maxLength={100} placeholder={TIPOS_GASTO[f.tipo].ejemplo}
          valor={f.nombre} error={err.nombre} onEscribir={(n) => cambiar({ nombre: n })} />
        {merc && (
          <Opciones campo="stock" titulo="¿Lleva stock?" valor={f.stock} error={err.stock} onElegir={(stock) => cambiar({ stock })} opciones={[
            ['si', 'Sí, a fin de mes cuento lo que quedó', 'El costo del mes es lo que usaste.'],
            ['no', 'No, se usa enseguida', 'Toda la compra va al costo del mes.'],
          ]} />
        )}
        {conStock && preguntaInicial}
      </>, conStock && frenado));
  }
  const corregir = () => setPaso('datos');
  return pantalla(boton('Volver a los datos', corregir), 'Cuenta nueva · Paso 3 de 3', 'Revisá antes de crear',
    conStock ? 'Son dos cuentas que trabajan juntas.' : 'Es una sola cuenta.',
    <section className="tarjeta plan-compra-resumen" aria-labelledby="compra-resumen">
      <h2 className="plan-seccion-titulo" id="compra-resumen">{conStock ? 'Se van a crear' : 'Se va a crear'}</h2>
      <ul className="plan-compra-par">
        <Tarjeta nombre={merc ? `Compras - ${nombre}` : nombre} texto={`${nombreTipoGasto(f.tipo)}.`} />
        {conStock && <Tarjeta nombre={`Stock - ${nombre}`} texto={guarda} />}
      </ul>
      <ul className="plan-compra-lista">
        {conStock ? <>
          <li>Las compras de {nombre} se cargan siempre en la primera.</li>
          <li>{inicial
            ? <>Pasamos <span className="monto">{formatearCentavos(inicial)}</span> de {general.nombre} a la cuenta de stock. Es lo que había al empezar {desde}: el Resultado no cambia.</>
            : <>El stock arranca en <span className="monto">{formatearCentavos(0n)}</span>.</>}</li>
          <li>{varios && elegido ? <>Contamos el stock <strong>desde {nombreMes(elegido.mes)}</strong>. A fin de cada mes</> : 'A fin de mes'} te pedimos cuánto quedó y calculamos el costo.</li>
        </> : merc ? <>
          <li>Toda la compra va al costo del mes de su fecha.</li>
          <li>Si más adelante querés contar lo que queda, lo cambiás desde la cuenta.</li>
        </> : <li>No lleva stock: el gasto cuenta en el mes de su fecha.</li>}
      </ul>
      <div className="acciones">
        <button type="button" className="boton boton--tinta" disabled={enviando} onClick={() => void crear()}>
          {enviando ? 'Creando…' : conStock ? 'Crear las dos cuentas' : 'Crear cuenta'}</button>
        <button type="button" className="boton boton--secundario" disabled={enviando} onClick={corregir}>Corregir</button>
      </div>
    </section>);
}
