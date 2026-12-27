'use client';

import Link from 'next/link';
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent } from 'react';
import { CamposActivos } from '../../campos-activos';
import { formatearCentavos } from '../../formato-dinero';
import { Errores, Opciones } from '../controles';
import { formatearInputCentavos, parsearImporteArgentino } from '../primer-dia/dinero';
import { guardarStock, type EstadoStock } from './acciones';
import { parsearCantidadStock, subtotalStockCentavos, UNIDADES_STOCK, type UnidadStock } from './dinero';

type Modo = 'detalle' | 'total' | 'despues';
type Fila = { id: number; insumo: string; unidad: UnidadStock; cantidad: string; costo: string };
type ItemInicial = { insumo: string; unidad: UnidadStock; cantidad: string; costo: string };

const MENSAJE_CANTIDADES = 'Revisá las cantidades marcadas: no pueden ser negativas ni tener más de 3 decimales.';
const nuevoUuid = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID() : '00000000-0000-4000-8000-000000000000');
// Un campo vacío no es un 0 tácito: el 0 solo vale si la persona lo escribe.
const parsearImporteObligatorio = (texto: string) => (texto.trim() === '' ? null : parsearImporteArgentino(texto));

export function FormularioStock({
  libroId, modoInicial, itemsIniciales, totalInicial, condicion, faltanDatosFiscales, rutaFiscal, rutaMapa,
  libroAbierto, sujetoId, claveInicial, situacionFiscal,
}: {
  libroId: string; modoInicial: Modo; itemsIniciales: ItemInicial[]; totalInicial: string; condicion: string | null;
  faltanDatosFiscales: boolean; rutaFiscal: string; rutaMapa: string; libroAbierto: boolean; sujetoId: string | null; claveInicial: string;
  situacionFiscal: 'declarada' | 'no_inscripto' | 'despues' | null;
}) {
  const [estado, enviar, pendiente] = useActionState<EstadoStock, FormData>(guardarStock, {});
  const enviandoRef = useRef(false);
  useEffect(() => { if (!pendiente) enviandoRef.current = false; }, [pendiente]);
  const [modo, setModo] = useState<Modo>(modoInicial);
  const [filas, setFilas] = useState<Fila[]>(() => (itemsIniciales.length > 0 ? itemsIniciales : [
    { insumo: '', unidad: 'u' as UnidadStock, cantidad: '', costo: '' },
  ]).map((fila, indice) => ({ ...fila, id: indice + 1 })));
  const [siguienteId, setSiguienteId] = useState(itemsIniciales.length + 2);
  const [totalTexto, setTotalTexto] = useState(totalInicial);
  const [clave, setClave] = useState(claveInicial);
  const [erroresLocales, setErroresLocales] = useState<string[]>([]);

  const invalidarClave = () => setClave(nuevoUuid());
  const cambiarFila = (id: number, cambio: Partial<Fila>) => {
    setFilas((actuales) => actuales.map((fila) => (fila.id === id ? { ...fila, ...cambio } : fila)));
    invalidarClave();
  };
  const quitarFila = (id: number) => { setFilas((actuales) => actuales.filter((fila) => fila.id !== id)); invalidarClave(); };
  const agregarFila = () => {
    setFilas((actuales) => [...actuales, { id: siguienteId, insumo: '', unidad: 'u', cantidad: '', costo: '' }]);
    setSiguienteId(siguienteId + 1);
    invalidarClave();
  };

  const calculadas = filas.map((fila) => {
    const cantidad = parsearCantidadStock(fila.cantidad), costo = parsearImporteObligatorio(fila.costo);
    return {
      fila, cantidad, costo,
      cantidadInvalida: fila.cantidad.trim() !== '' && cantidad === null,
      costoInvalido: fila.costo.trim() !== '' && costo === null,
      subtotal: cantidad && costo !== null ? subtotalStockCentavos(cantidad.cantidadMilesimas, costo) : 0n,
    };
  });
  const hayCantidadInvalida = modo === 'detalle' && calculadas.some(({ cantidadInvalida }) => cantidadInvalida);
  const totalDetalle = calculadas.reduce((suma, { subtotal }) => suma + subtotal, 0n);
  const totalCalculado = modo === 'total' ? parsearImporteObligatorio(totalTexto) : totalDetalle;
  const conIva = condicion === null || condicion === 'monotributo';
  const valuacion = condicion === null ? 'por el total pagado, con IVA incluido.' : conIva ? 'con IVA incluido.' : 'sin IVA.';
  const opcionesModo: { valor: Modo; titulo: string; detalle: string }[] = [
    { valor: 'detalle', titulo: 'Por detalle', detalle: 'Insumo, cantidad y costo. Es lo que después usa el conteo de fin de mes.' },
    { valor: 'total', titulo: 'Por total', detalle: 'Un solo número, si ya lo tenés calculado.' },
    ...(!libroAbierto ? [{ valor: 'despues' as const, titulo: 'Lo cargo después', detalle: 'Arrancás igual, pero el primer mes no cierra sin él.' }] : []),
  ];

  function armarDatos() {
    if (modo === 'despues') return { libro_id: libroId, modo: 'despues' };
    if (modo === 'total') return { libro_id: libroId, modo: 'total', total_centavos: (parsearImporteObligatorio(totalTexto) ?? 0n).toString() };
    return {
      libro_id: libroId, modo: 'detalle',
      items: filas.map((fila) => ({
        insumo: fila.insumo.trim(), unidad: fila.unidad,
        cantidad: parsearCantidadStock(fila.cantidad)?.texto ?? '0',
        costo_unitario_centavos: (parsearImporteObligatorio(fila.costo) ?? 0n).toString(),
      })),
    };
  }

  function alEnviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (pendiente || enviandoRef.current) return;
    const errores: string[] = [];
    if (modo === 'detalle') {
      if (filas.length === 0) errores.push('Agregá al menos un insumo.');
      filas.forEach((fila, indice) => {
        if (!fila.insumo.trim()) errores.push(`Insumo ${indice + 1}: completá el nombre del insumo.`);
        if (parsearCantidadStock(fila.cantidad) === null) {
          errores.push(fila.cantidad.trim() ? MENSAJE_CANTIDADES : `Cantidad ${indice + 1}: completá la cantidad.`);
        }
        if (parsearImporteObligatorio(fila.costo) === null) {
          errores.push(fila.costo.trim() ? `Costo unitario ${indice + 1}: ingresá un importe válido en formato argentino.`
            : `Costo unitario ${indice + 1}: completá el costo unitario.`);
        }
      });
    } else if (modo === 'total' && parsearImporteObligatorio(totalTexto) === null) {
      errores.push(totalTexto.trim() === '' ? 'Completá el total del stock inicial. Para confirmar stock en cero, escribí 0 o 0,00.'
        : 'Ingresá el total en formato argentino (por ejemplo 1.200.000,00).');
    }
    const unicos = [...new Set(errores)];
    if (unicos.length > 0) {
      setErroresLocales(unicos.filter((mensaje) => !(hayCantidadInvalida && mensaje === MENSAJE_CANTIDADES)));
      return;
    }
    setErroresLocales([]);
    const datosFormulario = new FormData(evento.currentTarget);
    enviandoRef.current = true;
    startTransition(() => enviar(datosFormulario));
  }

  return (
    <form className="formulario" onSubmit={alEnviar} aria-busy={pendiente} noValidate>
      <CamposActivos>
      <input type="hidden" name="clave_idempotencia" value={clave} />
      <input type="hidden" name="datos" value={JSON.stringify(armarDatos())} />
      {sujetoId && <input type="hidden" name="sujeto_id" value={sujetoId} />}
      {faltanDatosFiscales && (
        <p className="aviso">
          {situacionFiscal === 'no_inscripto'
            ? 'Todavía no estás inscripto: valuamos el stock por el total pagado, con IVA incluido. Cuando te inscribas, cargá tu condición y desde cuándo rige.'
            : 'Falta tu condición fiscal: mientras tanto valuamos el stock por el total pagado, con IVA incluido. Completala cuando quieras.'}{' '}
          <Link className="enlace" href={rutaFiscal}>Datos fiscales</Link>.
        </p>
      )}
      {libroAbierto && (
        <p className="aviso">
          El libro ya está abierto: al guardar, registramos el asiento complementario de apertura con la fecha de arranque y contra Capital.
        </p>
      )}
      <Opciones leyenda="Cómo cargás el stock" nombre="stockModo" valor={modo} opciones={opcionesModo}
        alElegir={(valor) => { setModo(valor); invalidarClave(); }} />

      {modo === 'detalle' && (
        <section className="tarjeta">
          <div className="tabla-scroll">
            <table className="items" aria-label="Insumos del stock inicial">
              <thead>
                <tr>
                  <th>Insumo</th><th>Unidad</th><th className="num">Cantidad</th><th className="num">Costo unitario</th><th className="num">Subtotal</th>
                  <th><span className="solo-lectores">Quitar</span></th>
                </tr>
              </thead>
              <tbody>
                {calculadas.map(({ fila, cantidadInvalida, costoInvalido, subtotal }, indice) => (
                  <tr key={fila.id}>
                    <td>
                      <input type="text" className="txt" aria-label={`Insumo ${indice + 1}`} placeholder="Ej.: Café en grano"
                        maxLength={120} value={fila.insumo} onChange={(evento) => cambiarFila(fila.id, { insumo: evento.target.value })} />
                    </td>
                    <td>
                      <select aria-label={`Unidad ${indice + 1}`} value={fila.unidad}
                        onChange={(evento) => cambiarFila(fila.id, { unidad: evento.target.value as UnidadStock })}>
                        {UNIDADES_STOCK.map((unidad) => <option key={unidad} value={unidad}>{unidad}</option>)}
                      </select>
                    </td>
                    <td className="num">
                      <input type="text" className="monto" inputMode="decimal" aria-label={`Cantidad ${indice + 1}`}
                        aria-invalid={cantidadInvalida ? 'true' : undefined} placeholder="0" value={fila.cantidad}
                        onChange={(evento) => cambiarFila(fila.id, { cantidad: evento.target.value })} />
                    </td>
                    <td className="num">
                      <input type="text" className="monto" inputMode="decimal" aria-label={`Costo unitario ${indice + 1}`}
                        aria-invalid={costoInvalido ? 'true' : undefined} placeholder="0,00" value={fila.costo}
                        onChange={(evento) => cambiarFila(fila.id, { costo: evento.target.value })}
                        onBlur={() => {
                          const costo = parsearImporteObligatorio(fila.costo);
                          if (costo !== null) cambiarFila(fila.id, { costo: formatearInputCentavos(costo) });
                        }} />
                    </td>
                    <td className="num"><span className="monto">{formatearCentavos(subtotal)}</span></td>
                    <td><button type="button" className="quitar" aria-label={`Quitar insumo ${indice + 1}`} onClick={() => quitarFila(fila.id)}>×</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="boton boton--secundario boton--chico" style={{ marginBlockStart: 'var(--space-3)' }} onClick={agregarFila}>Agregar insumo</button>
          <div className="total-stock"><span className="etiqueta">/ Stock inicial :</span><span className="kpi">{formatearCentavos(totalDetalle)}</span></div>
          {hayCantidadInvalida && <p className="error" aria-live="polite">{MENSAJE_CANTIDADES}</p>}
          <p className="ayuda">
            <strong>Cómo se valúa:</strong> último costo de compra de cada insumo,{' '}
            {conIva
              ? condicion === null
                ? 'con IVA incluido (por el total pagado: sin condición fiscal no hay crédito que recuperar, así que es costo).'
                : 'con IVA incluido (como monotributista no lo recuperás, así que es costo).'
              : 'sin IVA (lo recuperás como crédito fiscal).'}{' '}
            Sale de la factura, no del precio de venta. Queda escrito en el libro y se usa igual en todos los conteos. Cantidades con hasta 3 decimales, en la unidad del insumo.
          </p>
        </section>
      )}

      {modo === 'total' && (
        <section className="tarjeta">
          <div className="campo">
            <label htmlFor="stock-total">Total del stock inicial</label>
            <input id="stock-total" type="text" inputMode="decimal" className="monto" placeholder="0,00"
              style={{ maxInlineSize: '15rem' }} value={totalTexto}
              onChange={(evento) => { setTotalTexto(evento.target.value); invalidarClave(); }}
              onBlur={() => { const total = parsearImporteObligatorio(totalTexto); if (total !== null) setTotalTexto(formatearInputCentavos(total)); }} />
            <p className="ayuda">
              A último costo de compra, {valuacion}{' '}
              Si después cargás el detalle, tiene que dar este total exacto, al centavo.
            </p>
          </div>
          <div className="total-stock"><span className="etiqueta">/ Stock inicial :</span><span className="kpi">{totalCalculado === null ? '—' : formatearCentavos(totalCalculado)}</span></div>
        </section>
      )}

      {modo === 'despues' && (
        <p className="aviso">
          La apertura sale con la mercadería en $ 0,00 y en el tablero queda pendiente «Falta el stock inicial». Podés cargar el mes, pero no cerrarlo: el costo de mercadería necesita el stock inicial. Cuando lo cargues, armamos un asiento complementario de la apertura, con la fecha de arranque y contra Capital, así no toca el resultado del mes. Contá lo que había el día de arranque; si no podés, conviene mover la fecha de arranque.
        </p>
      )}

      <Errores mensajes={erroresLocales} />
      <Errores mensajes={estado.errores} />
      <div className="acciones">
        <Link className="boton boton--secundario" href={rutaMapa}>Volver</Link>
        {estado.confirmarEnMisFinanzas && <Link className="boton boton--tinta" href="/mis-finanzas">Ir a Mis finanzas</Link>}
        <button className="boton boton--fuego" type="submit" disabled={pendiente}>{pendiente ? 'Guardando…' : 'Seguir'}</button>
      </div>
      </CamposActivos>
    </form>
  );
}
