'use client';

import type { OpcionesPagoSocio, ResumenCajaAdmin } from '@finperz/motor';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { parsearImporteArgentino } from '../../empezar/primer-dia/dinero';
import { formatearCentavos } from '../../formato-dinero';
import { registrarPagoSocioAccion, type DatosSocio } from '../acciones';

const TIPOS = [['gasto', 'Pagó un gasto', 'Se suma a los gastos del mes'], ['proveedor', 'Pagó a un proveedor', 'Baja lo que le debés'], ['efectivo', 'Puso efectivo en la caja administración', 'Sube lo que hay en esa caja']] as const;
const fechaCorta = (fecha: string) => fecha.split('-').reverse().join('/');
const $ = (v: bigint, signo = false) => formatearCentavos(v, { conSigno: signo });

export function FormularioSocio({ libro, negocio, esDueno, tipoInicial, hoy, opciones, cajaAdmin }: {
  libro: string; negocio: string; esDueno: boolean; tipoInicial: 'gasto' | 'efectivo'; hoy: string; opciones: OpcionesPagoSocio; cajaAdmin: ResumenCajaAdmin | null;
}) {
  const router = useRouter();
  const proveedores = [...opciones.proveedores].sort((a, b) => Number(BigInt(a.saldo_centavos) >= 0n) - Number(BigInt(b.saldo_centavos) >= 0n));
  const etiquetaProveedor = (p: OpcionesPagoSocio['proveedores'][number]) => {
    const saldo = BigInt(p.saldo_centavos);
    return saldo < 0n ? `${p.nombre} · le debés ${$(-saldo)}` : saldo === 0n ? `${p.nombre} · al día` : `${p.nombre} · a favor ${$(saldo)}`;
  };
  const [f, setF] = useState(() => ({ persona: opciones.personas[0]?.id ?? '', tipo: tipoInicial as DatosSocio['destino_tipo'], destino: opciones.cuentas_gasto[0]?.id ?? '', importe: '', fecha: hoy, cuenta: '', detalle: '', sucursal: '', turno: '', acepta: false }));
  const [error, setError] = useState<{ texto: string; campo?: string; exceso?: boolean }>({ texto: '' });
  const [enviando, setEnviando] = useState(false);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const cerrojo = useRef(false);
  const persona = opciones.personas.find((x) => x.id === f.persona);
  const sociedad = opciones.tipo_sujeto === 'persona_juridica';
  const esTitular = Boolean(persona?.es_titular) && !sociedad, conMF = opciones.es_titular_con_mis_finanzas && esTitular;
  const previa = conMF && Boolean(opciones.fecha_arranque_personal) && /^\d{4}-\d{2}-\d{2}$/.test(f.fecha) && f.fecha < opciones.fecha_arranque_personal!;
  const pideCuenta = conMF && !previa, sinMF = esDueno && esTitular && !opciones.es_titular_con_mis_finanzas;
  const pendienteAjeno = !esDueno && esTitular && !sociedad, soloNegocio = sinMF || (!sociedad && !esTitular);
  const sinProveedores = f.tipo === 'proveedor' && proveedores.length === 0;
  const nombre = persona?.nombre ?? '', nombreCorto = nombre.split(' ')[0];
  const centavos = parsearImporteArgentino(f.importe), importe = centavos !== null && centavos > 0n ? centavos : 0n;
  const proveedor = f.tipo === 'proveedor' ? proveedores.find((x) => x.id === f.destino) : undefined;
  const deuda = proveedor && BigInt(proveedor.saldo_centavos) < 0n ? -BigInt(proveedor.saldo_centavos) : 0n, quedaProv = deuda - importe;
  const exceso = f.tipo === 'proveedor' && proveedor && importe > deuda ? importe - deuda : 0n;
  const excede = exceso > 0n || Boolean(error.exceso), frenado = excede && !f.acepta;
  const cuenta = opciones.cuentas_personales_ars.find((c) => c.id === f.cuenta), gasto = opciones.cuentas_gasto.find((g) => g.id === f.destino);
  const cajaAhora = cajaAdmin ? BigInt(cajaAdmin.saldo_centavos) : 0n;

  useEffect(() => {
    if (f.tipo === 'efectivo' || !f.destino) return;
    const existe = f.tipo === 'proveedor' ? opciones.proveedores.some((p) => p.id === f.destino) : opciones.cuentas_gasto.some((g) => g.id === f.destino);
    if (!existe) setF((a) => ({ ...a, destino: '', acepta: false }));
  }, [f.tipo, f.destino, opciones.proveedores, opciones.cuentas_gasto]);

  const cambiar = (parcial: Partial<typeof f>) => {
    setF((a) => ({ ...a, ...parcial, ...('importe' in parcial || 'destino' in parcial || 'tipo' in parcial ? { acepta: false } : {}) }));
    setError((antes) => ('acepta' in parcial && antes.exceso ? antes : { texto: '' })); setClave(crypto.randomUUID());
  };
  const elegirTipo = (tipo: typeof f.tipo) => cambiar({ tipo, destino: tipo === 'proveedor' ? (proveedores[0]?.id ?? '') : (opciones.cuentas_gasto[0]?.id ?? '') });

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (cerrojo.current || frenado || sinProveedores) return;
    const cent = parsearImporteArgentino(f.importe);
    const sinDestino = f.tipo !== 'efectivo' && (!f.destino || (f.tipo === 'proveedor' ? !proveedor : !gasto));
    const falta: [string, string] | null = cent === null || cent <= 0n ? ['Poné un importe mayor que cero.', 'socio-importe']
      : !/^\d{4}-\d{2}-\d{2}$/.test(f.fecha) ? ['Elegí la fecha.', 'socio-fecha']
        : sinDestino ? [f.tipo === 'proveedor' ? 'Elegí un proveedor.' : 'Elegí el tipo de gasto.', 'socio-destino']
          : pideCuenta && !f.cuenta ? ['Elegí de qué cuenta salió la plata.', 'socio-cuenta']
            : excede && !f.acepta ? ['Marcá la casilla para confirmar el pago igual.', 'socio-acepta'] : null;
    if (falta) { setError({ texto: falta[0], campo: falta[1] }); document.getElementById(falta[1])?.focus(); return; }
    const datos: DatosSocio = { libro_id: libro, destino_tipo: f.tipo, importe_centavos: cent!.toString(), fecha: f.fecha, ...(f.detalle.trim() ? { motivo: f.detalle.trim() } : {}) };
    if (sociedad) datos.socio_id = f.persona; else datos.beneficiario_retiro_id = f.persona;
    if (f.tipo === 'gasto') {
      datos.cuenta_id = f.destino;
      if (opciones.sucursales.length >= 2 && f.sucursal) datos.sucursal_id = f.sucursal;
      if (opciones.turnos.length >= 2 && f.turno) datos.turno_id = f.turno;
    }
    if (f.tipo === 'proveedor') { datos.tercero_id = f.destino; if (excede) datos.confirmar_exceso = true; }
    if (pideCuenta) datos.cuenta_personal_id = f.cuenta;
    cerrojo.current = true; setEnviando(true); setError({ texto: '' });
    const r = await registrarPagoSocioAccion(clave, datos).catch(() => ({ error: 'No pudimos anotar la plata del socio. Probá de nuevo.', exceso: false }));
    if (r && 'redirigir' in r && r.redirigir) { window.location.assign(r.redirigir); return; }
    if (!r?.error) return;
    setError({ texto: r.error, exceso: r.exceso });
    if (r.exceso) { setF((a) => ({ ...a, acepta: false })); router.refresh(); }
    cerrojo.current = false; setEnviando(false);
  }

  const haber = esTitular ? `3.1.01 Capital (aporte de ${nombre})` : sociedad ? `1.1.04.x Cuenta del socio ${nombre}` : `3.1.02.x Cuenta particular de ${nombre}`;
  const debe = f.tipo === 'efectivo' ? '1.1.01.07 Caja administración' : f.tipo === 'proveedor' ? `Proveedor ${proveedor?.nombre ?? ''}` : gasto ? `${gasto.codigo} ${gasto.nombre}` : '';
  const frase = f.tipo === 'efectivo' ? 'No cuenta como venta.' : f.tipo === 'proveedor' ? 'Ninguna caja cambia y no se cuenta otra vez como gasto.' : 'Ninguna caja cambia y no cuenta como venta.';
  const volver = `/financieros-varios?${new URLSearchParams({ libro })}`;

  return (
    <div className="terceros varios">
      <Link className="enlace varios-volver" href={volver}>← Volver a movimientos varios</Link>
      <header><p className="etiqueta">/ Movimientos financieros varios · Socios :</p><h1 className="titulo">Un socio puso plata</h1>
        {!esDueno && <p className="bajada">Entraste como profesional de {negocio}.</p>}</header>
      <div className="terceros-alta terceros-movimiento varios-alta">
        <form className="tarjeta" noValidate onSubmit={enviar}>
          <div className="campo"><label htmlFor="socio-persona">¿Quién puso la plata?</label><select id="socio-persona" value={f.persona} onChange={(e) => cambiar({ persona: e.target.value })}>{opciones.personas.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select>{persona?.es_titular && <p className="ayuda">Titular de {negocio}</p>}</div>
          <fieldset className="campo"><legend className="leyenda">¿Qué hizo?</legend><div className="opciones">
              {TIPOS.map(([valor, titulo, detalle]) => <label className="opcion" key={valor}><input type="radio" name="socio-tipo" value={valor} checked={f.tipo === valor} onChange={() => elegirTipo(valor)} /><span className="caja"><strong>{titulo}</strong><small>{detalle}</small></span></label>)}
          </div></fieldset>
          {f.tipo !== 'efectivo' && <div className="campo"><label htmlFor="socio-destino">{f.tipo === 'proveedor' ? 'Proveedor' : 'Tipo de gasto'}</label>
            <select id="socio-destino" value={f.destino} onChange={(e) => cambiar({ destino: e.target.value })} aria-describedby={sinProveedores ? 'socio-sin-proveedores' : undefined}>
              {f.tipo === 'proveedor' ? <><option value="">Elegí un proveedor</option>{proveedores.map((p) => <option key={p.id} value={p.id}>{etiquetaProveedor(p)}</option>)}</> : opciones.cuentas_gasto.map((g) => <option key={g.id} value={g.id}>{g.nombre}</option>)}
            </select>
            {sinProveedores && <p className="ayuda" id="socio-sin-proveedores">No hay proveedores activos. Cargá uno desde Proveedores para registrar este pago.</p>}</div>}
          <div className="terceros-par">
            <div className="campo"><label htmlFor="socio-importe">Importe</label><div className="terceros-importe"><span aria-hidden="true">$</span>
              <input id="socio-importe" type="text" inputMode="decimal" autoComplete="off" required value={f.importe} onChange={(e) => cambiar({ importe: e.target.value })} /></div>
            </div>
            <div className="campo"><label htmlFor="socio-fecha">Fecha</label><input id="socio-fecha" type="date" required value={f.fecha} onChange={(e) => cambiar({ fecha: e.target.value })} /></div>
          </div>
          {f.tipo === 'gasto' && (opciones.sucursales.length >= 2 || opciones.turnos.length >= 2) && <div className="terceros-par">
            {opciones.sucursales.length >= 2 && <div className="campo"><label htmlFor="socio-sucursal">Sucursal</label><select id="socio-sucursal" value={f.sucursal} onChange={(e) => cambiar({ sucursal: e.target.value })}><option value="">Sin asignar</option>{opciones.sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></div>}
            {opciones.turnos.length >= 2 && <div className="campo"><label htmlFor="socio-turno">Turno</label><select id="socio-turno" value={f.turno} onChange={(e) => cambiar({ turno: e.target.value })}><option value="">Sin turno</option>{opciones.turnos.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}</select></div>}
          </div>}
          {pideCuenta && <div className="campo"><label htmlFor="socio-cuenta">¿De qué cuenta salió?</label>
            <select id="socio-cuenta" required aria-required="true" aria-describedby="socio-cuenta-ayuda" value={f.cuenta} onChange={(e) => cambiar({ cuenta: e.target.value })}><option value="">Elegí una cuenta</option>{opciones.cuentas_personales_ars.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>
            <p className="ayuda" id="socio-cuenta-ayuda">Tu efectivo, tus bancos y tus billeteras en pesos, de «Mis finanzas».</p></div>}
          <div className="campo"><label htmlFor="socio-detalle">Detalle (opcional)</label><input id="socio-detalle" type="text" autoComplete="off" maxLength={300} value={f.detalle} onChange={(e) => cambiar({ detalle: e.target.value })} /></div>
          <p className="ayuda">{f.tipo === 'efectivo' ? 'Si la plata entró a la caja local, cargala en Fudo.' : 'Si ese pago también está en Fudo, no lo cargues acá: resolvelo en la Bandeja para no contarlo dos veces.'}</p>
          {excede && <div className="aviso aviso--alerta terceros-exceso">
            <div role="alert">{error.exceso ? <p>{error.texto}</p> : <p><strong>Es más que la deuda</strong> Sobran {$(exceso)}. Quedan a favor en la cuenta de {proveedor?.nombre}.</p>}</div>
            <label className="casilla"><input id="socio-acepta" type="checkbox" checked={f.acepta} disabled={enviando} onChange={(e) => cambiar({ acepta: e.target.checked })} /> Entiendo y quiero registrar el pago igual</label>
            {!f.acepta && <p>Marcá la casilla para confirmar el pago igual.</p>}
          </div>}
          {error.texto && !error.exceso && <p className="error" role="alert" tabIndex={-1}>{error.texto}</p>}
          <div className="acciones"><button type="submit" className="boton boton--tinta" disabled={enviando || frenado || sinProveedores}>{enviando ? 'Anotando…' : 'Anotar'}</button><Link className="boton boton--secundario" href={volver}>Cancelar</Link></div>
        </form>
        <aside className="terceros-lado" aria-live="polite">
          <section className="tarjeta terceros-previa">
            <p className="etiqueta">/ Se anota en el negocio :</p><h2>{negocio}</h2>
            <dl className="terceros-queda">
              {f.tipo === 'efectivo' && <><div><dt>Caja administración ahora</dt><dd>{$(cajaAhora)}</dd></div><div><dt>Pone {nombreCorto}</dt><dd>{$(importe, true)}</dd></div><div><dt>Debería quedar</dt><dd>{$(cajaAhora + importe)}</dd></div></>}
              {f.tipo === 'proveedor' && proveedor && <><div><dt>Le debés a {proveedor.nombre}</dt><dd>{$(deuda)}</dd></div><div><dt>Pagó {nombreCorto}</dt><dd>{$(-importe)}</dd></div><div><dt>{quedaProv < 0n ? 'Queda a favor' : 'Queda por pagar'}</dt><dd>{$(quedaProv < 0n ? -quedaProv : quedaProv)}</dd></div></>}
              {f.tipo === 'gasto' && <div><dt>{gasto?.nombre}</dt><dd>{$(importe, true)}</dd></div>}
            </dl>
            <p className="ayuda">{frase} {sociedad ? `Queda como plata que la sociedad le debe a ${nombreCorto}: se anota solo en el negocio.` : `Queda como plata que ${nombreCorto} puso en el negocio: el negocio no se la debe.`}</p>
            {soloNegocio && <p className="ayuda">Se anota solo en el negocio.</p>}
            {pendienteAjeno && <p className="ayuda">Si {nombreCorto} lleva «Mis finanzas», le queda pendiente elegir de qué cuenta salió.</p>}
            <details><summary>Ver el asiento contable</summary><p className="ayuda"><strong>Debe</strong> {debe} / <strong>Haber</strong> {haber}</p></details>
          </section>
          {conMF && <section className="tarjeta terceros-previa"><p className="etiqueta">/ Se anota en «Mis finanzas» :</p><h2>{nombre}</h2>
            {previa ? <><dl className="terceros-queda varios-queda-previa"><div><dt>Inversión en {negocio} / Patrimonio inicial</dt><dd>Desde el inicio de Mis finanzas · {fechaCorta(opciones.fecha_arranque_personal!)}</dd></div></dl>
              <p className="ayuda">También se suma a tu inversión desde el inicio de Mis finanzas. No sale de ninguna cuenta.</p>
              <details><summary>Ver el asiento contable</summary><p className="ayuda"><strong>Debe</strong> Inversión en {negocio} / <strong>Haber</strong> 3.1.01 Patrimonio inicial</p></details></> : <>
              <dl className="terceros-queda"><div><dt>{cuenta?.nombre ?? 'La cuenta que elijas'}</dt><dd>{$(-importe)}</dd></div><div><dt>Inversión en {negocio}</dt><dd>{$(importe, true)}</dd></div></dl>
              <p className="ayuda">Los dos lados se anotan juntos.{f.tipo === 'efectivo' ? '' : ' Si ya lo habías cargado como gasto personal, primero revertí ese gasto para no contarlo dos veces.'}</p>
              <details><summary>Ver el asiento contable</summary><p className="ayuda"><strong>Debe</strong> Inversión en {negocio} / <strong>Haber</strong> {cuenta?.nombre ?? 'la cuenta que elijas'}</p></details></>}
          </section>}
        </aside>
      </div>
    </div>
  );
}
