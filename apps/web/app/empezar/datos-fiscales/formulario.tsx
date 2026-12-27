'use client';

import Link from 'next/link';
import { startTransition, useActionState, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { CamposActivos } from '../../campos-activos';
import { hoyArgentino } from '../../formato-dinero';
import { completarDatosFiscales } from '../acciones';
import { CampoCuit } from '../campo-cuit';
import { Acciones, Errores, Opciones } from '../controles';
import { errorDeCuit, limpiarCuit } from '../cuit';

type Condicion = 'monotributo' | 'responsable_inscripto' | 'exento';

const categorias = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];
const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

export function FormularioDatosFiscales({
  sujetoId, esSociedad, cuitInicial = '', avisoDeArca, atras = '/empezar/resumen',
}: {
  sujetoId: string;
  esSociedad: boolean;
  cuitInicial?: string;
  avisoDeArca: string;
  atras?: string;
}) {
  const [estado, enviar, pendiente] = useActionState(completarDatosFiscales, {});
  const enviandoRef = useRef(false);
  useEffect(() => { if (!pendiente) enviandoRef.current = false; }, [pendiente]);
  const base = useId();
  const [erroresLocales, setErroresLocales] = useState<string[]>([]);
  const [desde, setDesde] = useState(() => hoyArgentino());
  const [cuit, escribirCuit] = useState(() => limpiarCuit(cuitInicial));
  const [intentoEnvio, marcarIntentoEnvio] = useState(false);
  const [razon, escribirRazon] = useState('');
  const [condicion, elegirCondicion] = useState<Condicion | null>(null);
  const [categoria, elegirCategoria] = useState('A');
  const [actividad, elegirActividad] = useState<'venta_de_bienes' | 'servicios'>('venta_de_bienes');
  const [iibb, elegirIibb] = useState('');
  const [cierreMes, elegirCierreMes] = useState('12');
  const [cierreDia, escribirCierreDia] = useState('31');

  const condicionVigente = esSociedad && condicion === 'monotributo' ? null : condicion;

  function armarDatos() {
    return {
      sujeto_id: sujetoId,
      fiscal: {
        cuit: limpiarCuit(cuit),
        razon_social: razon,
        desde,
        condicion_iva: condicionVigente ?? undefined,
        ...(condicionVigente === 'monotributo' ? { categoria, actividad } : {}),
        regimen_iibb: iibb || undefined,
        ...(esSociedad ? { cierre_ejercicio: `${cierreMes.padStart(2, '0')}-${cierreDia.padStart(2, '0')}` } : {}),
      },
    };
  }

  function alEnviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (pendiente || enviandoRef.current) return;
    const cuitInvalido = errorDeCuit(cuit, { requerido: true }) !== null;
    if (cuitInvalido) marcarIntentoEnvio(true);
    const errores = /^\d{4}-\d{2}-\d{2}$/.test(desde) ? [] : ['Indicá desde cuándo rige la condición fiscal.'];
    setErroresLocales(errores);
    if (cuitInvalido || errores.length > 0) return;
    const datos = new FormData(evento.currentTarget);
    enviandoRef.current = true;
    startTransition(() => enviar(datos));
  }

  if (estado.avisos && estado.avisos.length > 0) {
    return (
      <section className="tarjeta" aria-label="Datos fiscales guardados">
        <p className="etiqueta">Datos fiscales</p>
        <h2 className="subtitulo" style={{ marginBlockStart: 0 }}>Guardamos tus datos fiscales.</h2>
        {estado.avisos.map((aviso) => <p className="aviso" key={aviso}>{aviso}</p>)}
        <div className="acciones">
          <Link className="boton boton--fuego" href={estado.siguiente ?? atras}>Seguir</Link>
        </div>
      </section>
    );
  }

  return (
    <form className="formulario formulario--acotado" onSubmit={alEnviar} aria-busy={pendiente} noValidate>
      <CamposActivos>
      <input type="hidden" name="datos" value={JSON.stringify(armarDatos())} />
      <div className="tarjeta">
        <div className="campo">
          <label htmlFor={`${base}-cuit`}>CUIT</label>
          <CampoCuit
            id={`${base}-cuit`}
            valor={cuit}
            alCambiar={escribirCuit}
            placeholder={esSociedad ? '30-00000000-0' : '20-00000000-0'}
            ariaDescribedBy={`${base}-arca`}
            mostrarError={intentoEnvio}
            requerido
            juntoA={
              <button type="button" className="boton boton--secundario boton--chico" disabled aria-describedby={`${base}-arca`}>Traer de ARCA</button>
            }
          />
          <p className="ayuda" id={`${base}-arca`}>{avisoDeArca}</p>
        </div>

        <div className="campo">
          <label htmlFor={`${base}-razon`}>Razón social</label>
          <input id={`${base}-razon`} type="text" value={razon} maxLength={160} onChange={(evento) => escribirRazon(evento.target.value)} />
        </div>

        <Opciones leyenda="Condición en IVA" nombre="condicion" valor={condicionVigente} alElegir={elegirCondicion}
          opciones={[
            ...(!esSociedad ? [{ valor: 'monotributo' as const, titulo: 'Monotributo', detalle: 'Con su categoría.' }] : []),
            { valor: 'responsable_inscripto' as const, titulo: 'Responsable inscripto', detalle: 'Paga IVA.' },
            { valor: 'exento' as const, titulo: 'Exento', detalle: 'No paga IVA.' },
          ]} />

        <div className="campo">
          <label htmlFor={`${base}-desde`}>Vigente desde</label>
          <input id={`${base}-desde`} type="date" value={desde} onChange={(evento) => setDesde(evento.target.value)} />
          <p className="ayuda">La fecha desde la que rige esta condición. Si ya era la misma antes del inicio, poné esa fecha.</p>
        </div>

        {condicionVigente === 'monotributo' && (
          <>
            <div className="campo">
              <label htmlFor={`${base}-categoria`}>Categoría</label>
              <select id={`${base}-categoria`} value={categoria} onChange={(evento) => elegirCategoria(evento.target.value)}>
                {categorias.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="campo">
              <label htmlFor={`${base}-actividad`}>Actividad para el monotributo</label>
              <select id={`${base}-actividad`} value={actividad}
                onChange={(evento) => elegirActividad(evento.target.value as 'venta_de_bienes' | 'servicios')}>
                <option value="venta_de_bienes">Venta de bienes</option>
                <option value="servicios">Servicios</option>
              </select>
            </div>
            <p className="ayuda">Prendemos el semáforo del monotributo. Al final te pedimos lo que facturaste en los últimos 12 meses.</p>
          </>
        )}

        {condicionVigente === 'responsable_inscripto' && (
          <p className="aviso">Guardamos el dato, pero el modelo con IVA todavía no está disponible: no armamos cuentas de IVA.</p>
        )}

        <div className="campo">
          <label htmlFor={`${base}-iibb`}>Ingresos Brutos</label>
          <select id={`${base}-iibb`} value={iibb} onChange={(evento) => elegirIibb(evento.target.value)}>
            <option value="">Elegí una opción</option>
            <option value="simplificado_cordoba">Régimen simplificado de Córdoba</option>
            <option value="contribuyente_local">Contribuyente local</option>
            <option value="convenio_multilateral">Convenio Multilateral</option>
          </select>
        </div>

        {!esSociedad && <p className="ayuda">El ejercicio cierra el 31 de diciembre.</p>}
        {esSociedad && (
          <fieldset className="campo">
            <legend className="leyenda">Cierre del ejercicio</legend>
            <div className="agregar agregar--ancho">
              <label className="solo-lectores" htmlFor={`${base}-mes`}>Mes del cierre</label>
              <select id={`${base}-mes`} value={cierreMes} onChange={(evento) => elegirCierreMes(evento.target.value)}>
                {meses.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
              </select>
              <label className="solo-lectores" htmlFor={`${base}-dia`}>Día del cierre</label>
              <input id={`${base}-dia`} type="text" inputMode="numeric" value={cierreDia} maxLength={2}
                onChange={(evento) => escribirCierreDia(evento.target.value)} />
            </div>
          </fieldset>
        )}
      </div>

      <Errores mensajes={[...erroresLocales, ...(estado.errores ?? [])]} />
      <Acciones atras={atras} pendiente={pendiente} siguiente="Guardar datos fiscales" />
      </CamposActivos>
    </form>
  );
}
