'use client';

import { startTransition, useActionState, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { CamposActivos } from '../../campos-activos';
import { responderNegocio } from '../acciones';
import { CampoCuit } from '../campo-cuit';
import { Acciones, Errores, ListaDeNombres, Opciones } from '../controles';
import { errorDeCuit, limpiarCuit } from '../cuit';

type Tipo = 'gastronomia' | 'comercio' | 'servicios' | 'otro';
type Armado = 'humana' | 'sociedad';
type Sociedad = 'sas' | 'srl' | 'sa' | 'sau' | 'sociedad_de_hecho' | 'otra';
type Condicion = 'monotributo' | 'responsable_inscripto' | 'exento';
type Socio = { id: number; nombre: string; cuit: string; porcentaje: string };

const categorias = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'];
const normalizarNombre = (nombre: string) => nombre.toLowerCase().replace(/\s+/g, '');
const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

// Suma de porcentajes en centésimos enteros, solo para mostrar el total mientras se escribe. El servidor decide.
function centesimos(texto: string) {
  const partes = /^(\d{1,3})(?:,(\d{1,2}))?$/.exec(texto.trim());
  return partes ? parseInt(partes[1], 10) * 100 + parseInt((partes[2] ?? '').padEnd(2, '0') || '0', 10) : 0;
}
function mostrar(valor: number) {
  const entero = Math.trunc(valor / 100);
  const decimales = valor % 100;
  return decimales ? `${entero},${String(decimales).padStart(2, '0')}` : String(entero);
}

export function FormularioNegocio({
  sinNegocio, avisoDeArca, sujetoId, nombreInicial, cuitInicial,
}: {
  sinNegocio: boolean; avisoDeArca: string; sujetoId?: string; nombreInicial?: string; cuitInicial?: string;
}) {
  const [estado, enviar, pendiente] = useActionState(responderNegocio, {});
  const base = useId();
  const [lleva, elegirLleva] = useState<'si' | 'no' | null>(sujetoId ? 'si' : sinNegocio ? 'no' : null);
  const [propinas, elegirPropinas] = useState<'si' | 'no' | null>(null);
  const [errorPropinas, marcarErrorPropinas] = useState(false);
  const avisoPropinas = useRef<HTMLParagraphElement>(null);
  const enviandoRef = useRef(false);
  const [tipo, elegirTipo] = useState<Tipo | null>(null);
  const [nombre, escribirNombre] = useState(nombreInicial ?? '');
  const [armado, elegirArmado] = useState<Armado | null>(null);
  const [sociedad, elegirSociedad] = useState<Sociedad | null>(null);
  const [haySocios, responderSiHaySocios] = useState<'si' | 'no' | null>(null);
  const [socios, cambiarSocios] = useState<Socio[]>([]);
  const [proximo, avanzar] = useState(0);
  const [retiran, cambiarRetiran] = useState<string[]>([]);
  const [fiscales, elegirFiscales] = useState<'si' | 'despues' | 'no_inscripto' | null>(null);
  const [cuit, escribirCuit] = useState(cuitInicial ?? '');
  const [intentoEnvio, marcarIntentoEnvio] = useState(false);
  const [razon, escribirRazon] = useState('');
  const [condicion, elegirCondicion] = useState<Condicion | null>(null);
  const [categoria, elegirCategoria] = useState('A');
  const [actividad, elegirActividad] = useState<'venta_de_bienes' | 'servicios'>('venta_de_bienes');
  const [iibb, elegirIibb] = useState('');
  const [cierreMes, elegirCierreMes] = useState('12');
  const [cierreDia, escribirCierreDia] = useState('31');

  useEffect(() => {
    if (errorPropinas) avisoPropinas.current?.focus();
  }, [errorPropinas]);
  useEffect(() => { if (!pendiente) enviandoRef.current = false; }, [pendiente]);

  const humana = armado === 'humana';
  const esSociedad = armado === 'sociedad';
  const pideSocios = humana || (esSociedad && sociedad !== null);
  const muestraSocios = esSociedad && haySocios === 'si';
  // Una sociedad no ofrece monotributo: si ya estaba elegido, deja de valer.
  const condicionVigente = esSociedad && condicion === 'monotributo' ? null : condicion;
  const total = socios.reduce((suma, s) => suma + centesimos(s.porcentaje), 0);

  function agregarSocio() { cambiarSocios([...socios, { id: proximo, nombre: '', cuit: '', porcentaje: '' }]); avanzar(proximo + 1); }
  function editarSocio(id: number, cambio: Partial<Socio>) { cambiarSocios(socios.map((s) => (s.id === id ? { ...s, ...cambio } : s))); }

  function pasarRetirantesASocios() {
    const nombres = new Set(socios.map((socio) => normalizarNombre(socio.nombre)));
    const nuevos = retiran.filter((persona) => !nombres.has(normalizarNombre(persona)));
    cambiarSocios([...socios, ...nuevos.map((persona, indice) => ({
      id: proximo + indice, nombre: persona, cuit: '', porcentaje: '',
    }))]);
    avanzar(proximo + nuevos.length);
    cambiarRetiran([]);
    responderSiHaySocios('si');
  }

  function armarDatos() {
    if (lleva !== 'si') return { lleva_negocio: lleva === 'no' ? false : undefined };
    const ahora = fiscales === 'si';
    const datos = {
      ...(sujetoId ? { sujeto_id: sujetoId } : {}),
      lleva_negocio: true,
      ...(!sujetoId && propinas ? { propinas_activadas: propinas === 'si' } : {}),
      tipo_negocio: tipo ?? undefined,
      nombre,
      forma: humana ? 'persona_humana' : esSociedad ? sociedad ?? undefined : undefined,
      ...(muestraSocios ? { socios: socios.map((s) => ({ nombre: s.nombre, cuit: limpiarCuit(s.cuit), porcentaje: s.porcentaje })) } : {}),
      ...(humana ? { personas_que_retiran: retiran.map((n) => ({ nombre: n })) } : {}),
      datos_fiscales: fiscales === null ? undefined : ahora ? 'ahora' : 'despues',
      ...(ahora ? {
        fiscal: {
          cuit: limpiarCuit(cuit), razon_social: razon, condicion_iva: condicionVigente ?? undefined,
          ...(condicionVigente === 'monotributo' ? { categoria, actividad } : {}),
          regimen_iibb: iibb || undefined,
          ...(esSociedad ? { cierre_ejercicio: `${cierreMes.padStart(2, '0')}-${cierreDia.padStart(2, '0')}` } : {}),
        },
      } : {}),
    };
    return fiscales === 'no_inscripto' ? { ...datos, datos_fiscales: 'no_inscripto' } : datos;
  }

  function alEnviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (pendiente || enviandoRef.current) return;
    if (lleva === 'si') {
      if (!sujetoId && propinas === null) {
        marcarErrorPropinas(true);
        avisoPropinas.current?.focus();
        return;
      }
      marcarErrorPropinas(false);
      const cuitNegocioInvalido = fiscales === 'si' && errorDeCuit(cuit, { requerido: true }) !== null;
      const cuitSocioInvalido = muestraSocios && socios.some((s) => errorDeCuit(s.cuit, { requerido: true }) !== null);
      if ((pideSocios && haySocios === null) || cuitNegocioInvalido || cuitSocioInvalido) {
        marcarIntentoEnvio(true);
        return;
      }
    }
    const datos = new FormData(evento.currentTarget);
    enviandoRef.current = true;
    startTransition(() => enviar(datos));
  }

  return (
    <form className="formulario formulario--acotado" onSubmit={alEnviar} aria-busy={pendiente} noValidate>
      <CamposActivos>
      <input type="hidden" name="datos" value={JSON.stringify(armarDatos())} />
      {!sujetoId && (
        <Opciones leyenda="¿Llevás tu negocio?" oculta nombre="lleva-negocio" valor={lleva} alElegir={elegirLleva}
          opciones={[
            { valor: 'si', titulo: 'Sí', detalle: 'Tengo un comercio y quiero cerrar el mes acá.' },
            { valor: 'no', titulo: 'No', detalle: 'Solo mis finanzas personales.' },
          ]} />
      )}

      {lleva === 'no' && (
        <p className="aviso">No armamos mapa, stock ni apertura. Guardamos tus respuestas y te avisamos cuando llegue tu libro personal.</p>
      )}

      {lleva === 'si' && (
        <div className="tarjeta">
          {!sujetoId && (
            <>
              <h2 className="subtitulo">¿Tu negocio maneja propinas?</h2>
              <p className="ayuda">Esto vale para toda la empresa. Más adelante, solo la persona dueña puede cambiarlo.</p>
              {errorPropinas && (
                <p ref={avisoPropinas} className="error" role="alert" tabIndex={-1}>
                  Elegí una opción para poder seguir. No hay ninguna respuesta marcada de antemano.
                </p>
              )}
              <Opciones leyenda="¿Tu negocio maneja propinas?" nombre="propinas" valor={propinas} oculta
                alElegir={(valor) => { elegirPropinas(valor); marcarErrorPropinas(false); }}
                opciones={[
                  { valor: 'si', titulo: 'Sí, maneja propinas', detalle: 'Revisamos las que informa Fudo y registramos las que llegan por Mercado Pago. Las cuentas y los avisos de propinas quedan disponibles.' },
                  { valor: 'no', titulo: 'No, no maneja propinas', detalle: 'No vas a ver cuentas, preguntas ni avisos de propinas. Si un día las necesitás, la persona dueña puede activarlas en Configuración.' },
                ]} />
            </>
          )}
          <Opciones leyenda="¿Qué tipo de negocio es?" nombre="tipo-negocio" valor={tipo} alElegir={elegirTipo}
            opciones={[
              { valor: 'gastronomia', titulo: 'Gastronomía', detalle: 'Café, bar, restaurante, panadería.' },
              { valor: 'comercio', titulo: 'Comercio', detalle: 'Vendés productos.' },
              { valor: 'servicios', titulo: 'Servicios', detalle: 'Vendés horas o trabajos.' },
              { valor: 'otro', titulo: 'Otro' },
            ]} />
          {tipo === 'gastronomia' && (
            <p className="ayuda">Usamos el plan de cuentas de gastronomía y te preguntamos por punto de venta, delivery y mercadería.</p>
          )}
          {tipo !== null && tipo !== 'gastronomia' && (
            <p className="aviso"><strong>Lo anotamos.</strong> Por ahora el plan modelo es de gastronomía: podés seguir y adaptarlo, o esperar al modelo de tu actividad.</p>
          )}

          <div className="campo">
            <label htmlFor={`${base}-negocio`}>¿Cómo se llama?</label>
            <input id={`${base}-negocio`} type="text" value={nombre} maxLength={160} onChange={(evento) => escribirNombre(evento.target.value)} />
            <p className="ayuda">El nombre con el que lo conoce la gente (nombre de fantasía).</p>
          </div>

          <Opciones leyenda="¿Cómo está armado tu negocio?" nombre="armado" valor={armado} alElegir={elegirArmado}
            opciones={[
              { valor: 'humana', titulo: 'A mi nombre', detalle: 'Persona humana.' },
              { valor: 'sociedad', titulo: 'Sociedad', detalle: 'SAS, SRL, SA u otra.' },
            ]} />

          {esSociedad && (
              <Opciones leyenda="¿Qué tipo de sociedad?" nombre="sociedad" valor={sociedad} alElegir={elegirSociedad}
                opciones={[
                  { valor: 'sas', titulo: 'SAS', detalle: 'Por acciones simplificada.' },
                  { valor: 'srl', titulo: 'SRL', detalle: 'Responsabilidad limitada.' },
                  { valor: 'sa', titulo: 'SA', detalle: 'Sociedad anónima.' },
                  { valor: 'sau', titulo: 'SAU', detalle: 'Anónima unipersonal.' },
                  { valor: 'sociedad_de_hecho', titulo: 'De hecho', detalle: 'Sociedad de la Sección IV.' },
                  { valor: 'otra', titulo: 'Otra', detalle: 'Cooperativa, asociación u otra.' },
                ]} />
          )}

          {pideSocios && (
            <Opciones leyenda="¿Tenés socios en la empresa?" nombre="hay-socios" valor={haySocios} alElegir={responderSiHaySocios}
              opciones={[{ valor: 'si', titulo: 'Sí' }, { valor: 'no', titulo: 'No' }]} />
          )}
          {pideSocios && haySocios === null && intentoEnvio && (
            <p className="error" role="alert">Respondé si tenés socios en la empresa.</p>
          )}

          {esSociedad && sociedad === 'sociedad_de_hecho' && retiran.length > 0 && (
            <div className="aviso">
              <p>¿Querés pasar a socios a las personas que retiran? {retiran.join(', ')}.</p>
              <button type="button" className="boton boton--secundario boton--chico"
                onClick={pasarRetirantesASocios}>Pasar a socios</button>
            </div>
          )}

          {muestraSocios && (
              <fieldset className="campo">
                <legend className="leyenda">¿Quiénes son los socios y qué porcentaje tiene cada uno?</legend>
                <p className="ayuda">
                  Los porcentajes tienen que sumar 100 %.
                  {sociedad === 'otra' ? ' Guardamos los integrantes sin abrirles cuentas.' :
                    ' Cada socio tiene una cuenta particular para aportes y gastos personales que paga la sociedad.'}
                </p>
                {socios.map((s, indice) => (
                  <section className="tarjeta tarjeta--interna" key={s.id} aria-label={`Socio ${indice + 1}`}>
                    <div className="campo">
                      <label htmlFor={`${base}-sn-${s.id}`}>Nombre del socio</label>
                      <input id={`${base}-sn-${s.id}`} type="text" value={s.nombre} maxLength={120}
                        onChange={(evento) => editarSocio(s.id, { nombre: evento.target.value })} />
                    </div>
                    <div className="campo">
                      <label htmlFor={`${base}-sc-${s.id}`}>CUIT o CUIL</label>
                      <CampoCuit
                        id={`${base}-sc-${s.id}`}
                        valor={s.cuit}
                        alCambiar={(nuevo) => editarSocio(s.id, { cuit: nuevo })}
                        mostrarError={intentoEnvio}
                        requerido
                      />
                    </div>
                    <div className="campo">
                      <label htmlFor={`${base}-sp-${s.id}`}>Porcentaje</label>
                      <input id={`${base}-sp-${s.id}`} type="text" inputMode="decimal" placeholder="60" value={s.porcentaje}
                        onChange={(evento) => editarSocio(s.id, { porcentaje: evento.target.value })} />
                    </div>
                    <button type="button" className="boton boton--secundario boton--chico"
                      onClick={() => cambiarSocios(socios.filter((x) => x.id !== s.id))}>Quitar socio</button>
                  </section>
                ))}
                <button type="button" className="boton boton--secundario boton--chico" onClick={agregarSocio}>Agregar socio</button>
                <p className="ayuda monto" aria-live="polite" data-testid="total-socios">
                  {socios.length ? `Suman ${mostrar(total)} %.${total < 10000 ? ` Faltan ${mostrar(10000 - total)} %.` : total > 10000 ? ` Sobran ${mostrar(total - 10000)} %.` : ''}` : ''}
                </p>
              </fieldset>
          )}

          {humana && (
            <>
              {haySocios === 'si' && (
                <p className="aviso">
                  Un negocio a tu nombre no tiene socios ante ARCA. Si comparten el negocio y sus ganancias, ante la ley es una
                  sociedad de hecho (Ley General de Sociedades 19.550, Sección IV): elegí <em>Sociedad → De hecho</em>.
                  Si el negocio sigue a tu nombre, cargalos como personas que retiran.
                </p>
              )}
              <ListaDeNombres id={`${base}-retiran`} etiqueta="¿Además de vos, alguien más retira plata del negocio? ¿Quién?"
                ejemplo="Ej.: Persona B" valores={retiran} maximo={20}
                alCambiar={(nombres) => cambiarRetiran(nombres.filter((persona, indice) =>
                  nombres.findIndex((otra) => normalizarNombre(otra) === normalizarNombre(persona)) === indice))} />
              <p className="ayuda">Cada persona que retira tiene su cuenta particular. Ahí podés ver cuánto retiró.</p>
            </>
          )}

          <h2 className="subtitulo">Datos fiscales</h2>
          <Opciones leyenda="¿Querés cargar tus datos fiscales ahora?" nombre="datos-fiscales" valor={fiscales} alElegir={elegirFiscales}
            opciones={[
              { valor: 'si', titulo: 'Sí', detalle: 'Los cargás a mano: traerlos de ARCA todavía no está disponible.' },
              { valor: 'despues', titulo: 'Después', detalle: 'Te lo recordamos en el tablero.' },
              { valor: 'no_inscripto', titulo: 'Todavía no estoy inscripto', detalle: 'Seguís igual: registramos compras y ventas por el total. Cuando te inscribas, cargás tu condición y desde cuándo rige.' },
            ]} />
          {fiscales === 'despues' && (
            <p className="aviso">Podés seguir. Sin la condición fiscal no prendemos el semáforo del monotributo y el plan arranca sin cuentas de impuestos: queda pendiente en el tablero.</p>
          )}
          {fiscales === 'no_inscripto' && (
            <p className="aviso">Podés seguir. Registramos compras y ventas por el total. Cuando te inscribas, cargá tu condición y desde cuándo rige.</p>
          )}

          {fiscales === 'si' && (
            <>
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
                  ...(humana ? [{ valor: 'monotributo' as const, titulo: 'Monotributo', detalle: 'Con su categoría.' }] : []),
                  { valor: 'responsable_inscripto' as const, titulo: 'Responsable inscripto', detalle: 'Paga IVA.' },
                  { valor: 'exento' as const, titulo: 'Exento', detalle: 'No paga IVA.' },
                ]} />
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
              {humana && <p className="ayuda">El ejercicio cierra el 31 de diciembre.</p>}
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
            </>
          )}
        </div>
      )}

      <Errores mensajes={estado.errores} />
      <Acciones atras={sujetoId ? '/empezar/resumen' : '/empezar/finanzas'} pendiente={pendiente} />
      </CamposActivos>
    </form>
  );
}
