import {
  consultarApertura, consultarEstructura, consultarInicioNegocio, consultarMapaCobro, consultarPermiso, consultarStockInicial, consultarSujeto, ErrorOperacion, listarSujetos,
  type ActorOperacion, type InicioNegocio,
} from '@finperz/motor';
import type { Cuestionario } from './empezar/cuestionario';
import { listarLibrosVisibles } from './libro-actual';


export type PendienteDelTablero = { codigo: 'stock' | 'datos_fiscales' | 'otras_empresas' | 'profesional'; texto: string; enlace?: { texto: string; ruta: string } };

export type Tablero = {
  sujetoId: string;
  libroId: string;
  negocio: string;
  fechaDeArranque: string;
  mes: string;
  controles: number;
  pendientes: PendienteDelTablero[];
  // Quien entra como profesional ve todo; solo aprueba el cierre si el dueño le dio ese permiso.
  esDueno: boolean;
  apruebaCierre: boolean;
  puedeImportar: boolean;
  usaFudo: boolean;
  abierto: boolean;
  mostrarInicioModular: boolean;
  inicio: InicioNegocio | null;
  pendientesBandeja: number;
  propinasActivadas: boolean;
  propinasPregunta: boolean;
};

const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// Las fechas de negocio viajan como AAAA-MM-DD: se parten como texto, sin pasar por Date.
export function enArgentino(fecha: string) {
  const [anio, mes, dia] = fecha.split('-');
  return `${dia}/${mes}/${anio}`;
}

// Negocios que la persona ve con su propia identidad: los suyos y los de sus clientes si es profesional.
export async function negociosVisibles(persona: ActorOperacion) {
  const sujetos = (await listarSujetos(persona)) as unknown as { id: string; nombre: string; clase?: string }[];
  return sujetos.filter((sujeto) => sujeto.clase === 'negocio');
}

async function puede(persona: ActorOperacion, sujetoId: string, permiso: 'aprobar_cierre' | 'confirmar_propuestas') {
  try {
    await consultarPermiso(persona, sujetoId, permiso);
    return true;
  } catch (error) {
    if (error instanceof ErrorOperacion && error.codigo === 'prohibido') return false;
    throw error;
  }
}

// Todo sale de las consultas del motor: la pantalla no calcula controles ni decide qué puede ver cada persona.
export async function cargarTablero(
  persona: ActorOperacion,
  sujetoId: string,
  cuestionario: Cuestionario | null,
  mesSolicitado?: string | null,
): Promise<Tablero> {
  const delCuestionario = cuestionario?.sujeto?.id === sujetoId
    ? cuestionario.sujeto as unknown as { id: string; nombre: string; cuit: string | null; situacion_fiscal?: string | null; libro_id?: string }
    : null;
  const [sujeto, puedeAprobarCierre, puedeImportar, librosVisibles] = await Promise.all([
    delCuestionario?.libro_id
      ? Promise.resolve({ id: delCuestionario.id, nombre: delCuestionario.nombre, cuit: delCuestionario.cuit, situacion_fiscal: delCuestionario.situacion_fiscal ?? null, libros: [{ id: delCuestionario.libro_id }] })
      : consultarSujeto(persona, sujetoId, null) as unknown as Promise<{
          id: string; nombre: string; cuit: string | null; situacion_fiscal: string | null; libros: { id: string }[];
        }>,
    puede(persona, sujetoId, 'aprobar_cierre'),
    puede(persona, sujetoId, 'confirmar_propuestas'),
    listarLibrosVisibles(persona),
  ]);
  const libroId = sujeto.libros[0].id;
  const apertura = await consultarApertura(persona, libroId) as { abierto: boolean; fecha_arranque?: string };
  const libroVisible = librosVisibles.find((l) => l.libroId === libroId);
  const esDueno = libroVisible?.esDueno ?? cuestionario?.sujeto?.id === sujeto.id;
  const base = {
    sujetoId: sujeto.id, libroId, negocio: sujeto.nombre, esDueno,
    apruebaCierre: esDueno || puedeAprobarCierre,
    puedeImportar,
    pendientesBandeja: libroVisible?.pendientes ?? 0,
    propinasActivadas: libroVisible?.propinasActivadas ?? true,
    propinasPregunta: Boolean(libroVisible?.esDueno && libroVisible.propinasEstado === 'sin_responder'),
  };
  if (!apertura.abierto) {
    return {
      ...base, usaFudo: false, abierto: false, fechaDeArranque: '', mes: '', controles: 0, pendientes: [],
      mostrarInicioModular: false, inicio: null,
    };
  }

  const situacionFiscal = (sujeto as { situacion_fiscal?: string | null }).situacion_fiscal ?? null;
  const rutaDatos = sujeto.id === cuestionario?.sujeto?.id ? '/empezar/datos-fiscales' : `/empezar/datos-fiscales?sujeto=${encodeURIComponent(sujeto.id)}`;
  const pendienteDatosFiscales = (): PendienteDelTablero => {
    if (!esDueno) {
      return {
        codigo: 'datos_fiscales',
        texto: 'Faltan los datos fiscales del negocio: sin ellos no se prende el semáforo del monotributo.',
      };
    }
    return {
      codigo: 'datos_fiscales',
      texto: situacionFiscal === 'no_inscripto'
        ? 'Todavía no estás inscripto: registramos compras y ventas por el total. Cuando te inscribas, cargá tu condición y desde cuándo rige.'
        : situacionFiscal === 'despues'
          ? 'Falta tu condición fiscal: mientras tanto registramos por el total y sin cuentas de IVA. Completala cuando quieras.'
          : 'Faltan tus datos fiscales: sin ellos no prendemos el semáforo del monotributo.',
      enlace: { texto: 'Completar datos fiscales', ruta: rutaDatos },
    };
  };
  const fechaDeArranque = apertura.fecha_arranque!;
  const [mapa, stock, inicio, estructura] = await Promise.all([
    consultarMapaCobro(persona, libroId) as Promise<{ cantidad_controles: number }>,
    consultarStockInicial(persona, libroId) as Promise<{ modo: 'detalle' | 'total' | 'despues' | null }>,
    consultarInicioNegocio(persona, libroId, mesSolicitado ?? null),
    consultarEstructura(persona, sujetoId) as Promise<{ fuente_ventas: 'fudo' | 'venta_manual' | null }>,
  ]);
  const usaFudo = estructura.fuente_ventas === 'fudo';
  const pendientes: PendienteDelTablero[] = [];
  if (stock.modo === 'despues') {
    const rutaStock = sujeto.id === cuestionario?.sujeto?.id ? '/empezar/stock' : `/empezar/stock?sujeto=${encodeURIComponent(sujeto.id)}`;
    pendientes.push({
      codigo: 'stock',
      texto: 'Falta el stock inicial: podés cargar el mes, pero no cerrarlo sin él.',
      ...(esDueno ? { enlace: { texto: 'Cargar tu stock inicial', ruta: rutaStock } } : {}),
    });
  }
  if (!sujeto.cuit) {
    pendientes.push(pendienteDatosFiscales());
  }
  if (sujeto.cuit && situacionFiscal === 'despues') pendientes.push(pendienteDatosFiscales());
  if (esDueno && cuestionario) {
    const otras = (cuestionario.otros_negocios ?? []).filter((otro) => otro.siguiente_paso !== null);
    if (otras.length) {
      pendientes.push({
        codigo: 'otras_empresas',
        texto: `Pendientes de configurar, cada una con su libro: ${otras.map((otro) => otro.nombre).join(', ')}.`,
        enlace: { texto: 'Configurarlas', ruta: '/empezar/resumen' },
      });
    }
    if (cuestionario.sujeto?.id === sujeto.id) {
      pendientes.push({
        codigo: 'profesional',
        texto: cuestionario.profesionales.length
          ? `Invitaste a ${cuestionario.profesionales.map((p) => p.correo).join(' y ')}: le mandamos la invitación al abrir el libro.`
          : 'Ya podés invitar a tu contador.',
      });
    }
  }
  return {
    ...base, usaFudo, abierto: true, fechaDeArranque, mes: meses[parseInt(fechaDeArranque.split('-')[1], 10) - 1],
    controles: mapa.cantidad_controles, pendientes,
    mostrarInicioModular: Boolean(mesSolicitado) || inicio.tiene_actividad,
    inicio,
  };
}

