'use client';

import type { StockMes } from '@finperz/motor';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { CamposActivos } from '../../campos-activos';
import { formatearInputCentavos, parsearImporteArgentino } from '../../empezar/primer-dia/dinero';
import { formatearCentavos, nombreMes } from '../../formato-dinero';
import { guardarConteo } from './acciones';

type Cuenta = StockMes['cuentas'][number];
const pesos = (centavos: string | bigint) => <span className="monto">{formatearCentavos(centavos)}</span>;
const tope = (cuenta: Cuenta) => BigInt(cuenta.inicial_centavos) + BigInt(cuenta.compras_centavos);
// Sin ningún número escrito (vacío o solo «$») falta el importe: no es cero.
const leer = (texto = '') => /\d/.test(texto) ? parsearImporteArgentino(texto) : null;
const escritos = (stock: StockMes) => Object.fromEntries(stock.cuentas.flatMap((c) =>
  c.contado_centavos === null ? [] : [[c.cuenta_compras_id, formatearInputCentavos(BigInt(c.contado_centavos))]]));
const alDia = (stock: StockMes) => stock.cuentas.length > 0 && stock.cuentas.every((c) => c.situacion === 'contado');

export function Encabezado({ mes, titulo, bajada, children }: { mes: string; titulo: string; bajada?: string; children?: ReactNode }) {
  return <>
    <p className="etiqueta">/ Cierre del mes · {nombreMes(mes)} :</p>
    <h1 className="titulo" tabIndex={-1}>{titulo}</h1>
    {bajada && <p className="bajada">{bajada}</p>}
    {children}
  </>;
}

function SinContar({ cuentas, libro }: { cuentas: StockMes['sin_contar']; libro: string }) {
  if (!cuentas.length) return null;
  return (
    <section className="tarjeta" aria-labelledby="stock-sin-contar">
      <h2 id="stock-sin-contar">Stock que no se puede contar</h2>
      <ul className="conteo-lista">
        {cuentas.map((cuenta) => (
          <li key={cuenta.cuenta_stock_id}><strong>{cuenta.codigo} {cuenta.nombre}</strong>: {pesos(cuenta.saldo_centavos)}.{' '}
            {cuenta.motivo === 'cuenta_desactivada'
              ? 'La cuenta de stock o su cuenta de compras está desactivada. Reactivala en el Plan de cuentas o regularizá el saldo con quien lleva la contabilidad.'
              : 'No tiene una cuenta de compras unida, así que no se ajusta desde acá. Revisá el saldo en el Plan de cuentas con quien lleva la contabilidad.'}</li>
        ))}
      </ul>
      <div className="acciones"><Link className="boton boton--secundario boton--chico" href={`/plan-de-cuentas?${new URLSearchParams({ libro })}`}>Ir al Plan de cuentas</Link></div>
    </section>
  );
}

export function ConteoStock({ libro, mes, actual, cerrado, puedeGuardar, anticipado, valuacion, generalId, children }: {
  libro: string; mes: string; actual: StockMes; cerrado: boolean; puedeGuardar: boolean; anticipado: string | null;
  valuacion: string; generalId?: string; children: ReactNode;
}) {
  const [guardado, setGuardado] = useState<StockMes | null>(null);
  const [vista, setVista] = useState<'carga' | 'previa' | 'guardado'>(alDia(actual) ? 'guardado' : 'carga');
  const [valores, setValores] = useState<Record<string, string>>(() => escritos(actual));
  const [errores, setErrores] = useState<Record<string, ReactNode>>({});
  const [fallo, setFallo] = useState<{ texto: string; cambio?: boolean } | null>(null);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [enviando, setEnviando] = useState(false);
  const cerrojo = useRef(false);
  const contenido = useRef<HTMLDivElement>(null);
  const primera = useRef(true);
  const router = useRouter();

  useEffect(() => {
    if (primera.current) { primera.current = false; return; }
    contenido.current?.querySelector<HTMLElement>('h1')?.focus();
  }, [vista]);
  useEffect(() => {
    if (Object.keys(errores).length) contenido.current?.querySelector<HTMLElement>('input[aria-invalid="true"]')?.focus();
  }, [errores]);

  const stock = guardado ?? actual;
  const { cuentas } = stock;
  const mesTexto = nombreMes(mes).split(' ')[0];
  const editable = puedeGuardar && !cerrado;
  const faltan = cuentas.filter((c) => c.situacion === 'falta').length;
  const revisar = cuentas.filter((c) => c.situacion === 'revisar').map((c) => c.nombre);
  const hayErrores = Object.keys(errores).length;
  const errorDe = (cuenta: Cuenta): ReactNode => tope(cuenta) < 0n
    ? 'Devolviste más de lo que había y lo que compraste. Revisá esa devolución antes de contar.' : errores[cuenta.cuenta_compras_id];
  // Otro dato es otro pedido: la clave se repite solo si se reintenta lo mismo.
  const otroPedido = (siguiente: typeof vista) => { setClave(crypto.randomUUID()); setFallo(null); setVista(siguiente); };

  function calcular(evento: FormEvent) {
    evento.preventDefault();
    const nuevos: Record<string, ReactNode> = {};
    for (const cuenta of cuentas) {
      const texto = valores[cuenta.cuenta_compras_id] ?? '';
      const quedo = leer(texto);
      const error = tope(cuenta) < 0n ? errorDe(cuenta)
        : !texto.replace(/[\s$]/g, '') ? 'Falta este dato. Si no quedó nada, escribí 0.'
          : quedo === null ? 'Escribilo en pesos. Ej. 5.000,00.'
            : quedo > tope(cuenta) ? <><strong>Revisá el conteo o faltan compras.</strong> Entre lo que había y lo que compraste suman {pesos(tope(cuenta))}: no puede quedar más que eso.</>
              : null;
      if (error) nuevos[cuenta.cuenta_compras_id] = error;
    }
    setErrores(nuevos);
    if (!Object.keys(nuevos).length) { setFallo(null); setVista('previa'); }
  }

  async function guardar() {
    if (cerrojo.current) return;
    cerrojo.current = true;
    setEnviando(true);
    setFallo(null);
    const respuesta = await guardarConteo(clave, { libro_id: libro, mes, huella: stock.huella,
      conteos: cuentas.map((c) => ({ cuenta_compras_id: c.cuenta_compras_id, contado: String(leer(valores[c.cuenta_compras_id])) })),
    }).catch((): Awaited<ReturnType<typeof guardarConteo>> => ({ error: 'No pudimos guardar el conteo. Probá de nuevo.' }));
    cerrojo.current = false;
    setEnviando(false);
    if (respuesta.stock) {
      setGuardado(respuesta.stock);
      setValores(escritos(respuesta.stock));
      otroPedido('guardado');
    } else setFallo({ texto: respuesta.error!, cambio: respuesta.cambio });
  }

  const actualizar = () => { setGuardado(null); setErrores({}); otroPedido('carga'); router.refresh(); };
  const avisoFallo = fallo && (
    <div className="aviso aviso--alerta" role="alert"><p>{fallo.texto}</p>
      {fallo.cambio && <button type="button" className="boton boton--secundario boton--chico" onClick={actualizar}>Actualizar lista</button>}</div>
  );
  const avisoLectura = !editable && <p className="aviso">{cerrado
    ? `${mesTexto[0].toUpperCase()}${mesTexto.slice(1)} está cerrado: podés ver el conteo, pero no cambiarlo.`
    : 'Podés ver el conteo, pero no cargarlo: hace falta el permiso para confirmar movimientos.'}</p>;
  const avisoAnticipado = editable && anticipado && <p className="aviso"><strong>Estás contando antes de que termine {mesTexto}.</strong> Si guardás hoy, el ajuste ya queda en el Resultado de {mesTexto} (con fecha {anticipado.split('-').reverse().join('/')}) y el conteo queda en «Revisar» hasta volver a confirmarlo al cierre del mes.</p>;

  if (!cuentas.length) {
    return <div className="conteo" ref={contenido}><Encabezado mes={mes} titulo="Stock de fin de mes">{children}</Encabezado>
      {!stock.sin_contar.length && <p className="aviso">No hay stock para contar en {nombreMes(mes)}: ninguna cuenta con stock tiene saldo ni compras.</p>}
      <SinContar cuentas={stock.sin_contar} libro={libro} /></div>;
  }

  if (vista === 'carga') {
    return (
      <div className="conteo" ref={contenido}>
        <Encabezado mes={mes} titulo="Stock de fin de mes" bajada="¿Cuánto vale lo que quedó, al último precio de compra?">{children}</Encabezado>
        {avisoLectura}
        {hayErrores > 0
          ? <p className="aviso aviso--alerta" role="alert"><strong>{hayErrores === 1 ? 'Hay un dato para revisar.' : `Hay ${hayErrores} datos para revisar.`}</strong> Miramos cada cuenta por separado. Todavía no se guardó nada.</p>
          : faltan > 0 && <p className="aviso"><strong>Falta contar el stock de {faltan} {faltan === 1 ? 'cuenta' : 'cuentas'}.</strong> {cerrado ? 'El' : 'Hasta que lo guardes, el'} costo de {faltan === 1 ? 'esa cuenta' : 'esas cuentas'} es solo lo que compraste.</p>}
        {revisar.length > 0 && <p className="aviso"><strong>Para revisar: {revisar.join(', ')}.</strong> Cambiaron las compras o el stock después de contar, o el conteo se hizo antes del último día del mes.{editable && ' Confirmá cuánto quedó y guardá de nuevo.'}</p>}
        {avisoAnticipado}
        <form className="tarjeta" noValidate onSubmit={calcular}>
          <CamposActivos disabled={!editable}>
            <table className="conteo-tabla">
              <caption className="solo-lectores">Stock de fin de mes por cuenta, en pesos</caption>
              <thead><tr><th scope="col">Cuenta</th><th scope="col">Había al empezar</th><th scope="col">Compraste</th><th scope="col">Quedó</th></tr></thead>
              {cuentas.map((cuenta) => {
                const id = cuenta.cuenta_compras_id;
                const error = errorDe(cuenta);
                return (
                  <tbody key={id}>
                    <tr>
                      <th scope="row">{cuenta.nombre}{cuenta.cuenta_stock_id === generalId && <small>Todo lo que no tiene cuenta propia</small>}</th>
                      <td data-etiqueta="Había al empezar">{pesos(cuenta.inicial_centavos)}</td>
                      <td data-etiqueta="Compraste">{pesos(cuenta.compras_centavos)}</td>
                      <td data-etiqueta="Quedó">
                        <label className="solo-lectores" htmlFor={`quedo-${id}`}>Cuánto vale lo que quedó de {cuenta.nombre}</label>
                        <input id={`quedo-${id}`} type="text" inputMode="decimal" autoComplete="off" placeholder="Sin cargar" value={valores[id] ?? ''}
                          aria-invalid={error ? true : undefined} aria-describedby={error ? `error-${id}` : undefined}
                          onChange={(e) => { setValores({ ...valores, [id]: e.target.value }); setErrores({}); setClave(crypto.randomUUID()); }} />
                      </td>
                    </tr>
                    {error && <tr className="conteo-error"><td colSpan={4}><p className="error" id={`error-${id}`}>{error}</p></td></tr>}
                  </tbody>
                );
              })}
            </table>
          </CamposActivos>
          <ul className="conteo-lista">
            <li>{valuacion} Usá la misma forma todos los meses.</li>
            <li>No cuentes lo vencido ni lo roto.</li>
            <li>Si no quedó nada, escribí 0. Un casillero vacío no cuenta como cero.</li>
            <li>«Compraste» es neto: ya tiene descontado lo que devolviste.</li>
          </ul>
          {editable && <div className="acciones"><button className="boton boton--tinta">Calcular el costo</button></div>}
        </form>
        <SinContar cuentas={stock.sin_contar} libro={libro} />
      </div>
    );
  }

  const listo = vista === 'guardado';
  const porRevisar = listo && !alDia(stock);
  const filas = cuentas.map((c) => {
    const quedo = listo ? BigInt(c.contado_centavos ?? '0') : leer(valores[c.cuenta_compras_id]) ?? 0n;
    return { id: c.cuenta_compras_id, nombre: c.nombre, corrige: !listo && c.contado_centavos !== null, inicial: BigInt(c.inicial_centavos), compras: BigInt(c.compras_centavos), quedo,
      costo: listo && c.costo_centavos !== null ? BigInt(c.costo_centavos) : tope(c) - quedo };
  });
  const suma = (campo: 'inicial' | 'compras' | 'quedo' | 'costo') => filas.reduce((total, f) => total + f[campo], 0n);
  const total = { id: 'total', nombre: 'Total', corrige: false, inicial: suma('inicial'), compras: suma('compras'), quedo: suma('quedo'), costo: suma('costo') };
  const renglon = (f: typeof total) => (
    <tr key={f.id}><th scope="row">{f.nombre}</th><td data-etiqueta="Había">{pesos(f.inicial)}</td><td data-etiqueta="+ Compraste">{pesos(f.compras)}</td>
      <td data-etiqueta="− Quedó">{pesos(-f.quedo)}</td><td data-etiqueta="= Costo"><strong>{pesos(f.costo)}</strong></td></tr>
  );
  const [anio, numero] = mes.split('-').map(Number);
  const siguiente = nombreMes(new Date(Date.UTC(anio, numero, 1)).toISOString().slice(0, 7)).split(' ')[0];

  return (
    <div className="conteo" ref={contenido}>
      <Encabezado mes={mes} titulo={porRevisar ? 'Guardado — Revisar al cierre del mes' : listo ? 'Stock guardado' : 'Costo del mes'}
        bajada={porRevisar ? `El ajuste ya figura en el Resultado de ${mesTexto}. Cuando termine el mes, volvé a confirmar cuánto quedó.`
          : listo ? `Lo que quedó pasa a ser lo que hay al empezar ${siguiente}.` : 'Revisalo antes de guardar.'}>{listo && children}</Encabezado>
      {avisoLectura}
      {!listo && avisoAnticipado}
      {avisoFallo}
      <section className="tarjeta" aria-labelledby="conteo-costo">
        <div className="conteo-total"><h2 id="conteo-costo">Costo de las cuentas con stock</h2><strong>{formatearCentavos(total.costo)}</strong>
          <p className="ayuda">Lo que había, más lo que compraste, menos lo que quedó.</p></div>
        <table className="conteo-tabla">
          <caption className="solo-lectores">Costo por cuenta, en pesos</caption>
          <thead><tr><th scope="col">Cuenta</th><th scope="col">Había</th><th scope="col">+ Compraste</th><th scope="col">− Quedó</th><th scope="col">= Costo</th></tr></thead>
          <tbody>{filas.map(renglon)}</tbody>
          <tfoot>{renglon(total)}</tfoot>
        </table>
      </section>
      <section className="tarjeta" aria-labelledby="conteo-cambia">
        <h2 id="conteo-cambia">{listo ? 'Qué cambió' : 'Qué cambia al guardar'}</h2>
        <p className="ayuda">Tus compras ya estaban en el costo del mes: no se suman de nuevo. Solo se ajusta la diferencia de stock.</p>
        <ul className="conteo-lista">
          {/* Al corregir ya hay un ajuste guardado: comparar con el inicio del mes no dice qué cambia. */}
          {filas.map(({ id, nombre, quedo, inicial, costo, corrige }) => <li key={id}>{nombre}: {corrige ? <>el costo del mes queda en {pesos(costo)}.</> : quedo === inicial ? 'quedó lo mismo que al empezar, no cambia nada.'
            : <>quedó {pesos(quedo < inicial ? inicial - quedo : quedo - inicial)} {quedo < inicial ? 'menos' : 'más'} que al empezar. El costo {quedo < inicial ? 'sube' : 'baja'} eso.</>}</li>)}
        </ul>
        {listo && editable && <p className="ayuda">¿Contaste mal? Mientras {mesTexto} siga abierto lo podés corregir: se anula este ajuste y se hace uno nuevo.</p>}
        {editable && <div className="acciones">
          {!listo && <button type="button" className="boton boton--tinta" disabled={enviando} onClick={() => void guardar()}>{enviando ? 'Guardando…' : 'Guardar stock y costo'}</button>}
          <button type="button" className="boton boton--secundario" disabled={enviando} onClick={() => { setFallo(null); setVista('carga'); }}>{listo ? 'Corregir el conteo' : 'Corregir'}</button>
        </div>}
      </section>
      <SinContar cuentas={stock.sin_contar} libro={libro} />
    </div>
  );
}
