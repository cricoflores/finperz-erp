import { consultarCuestionario } from '@finperz/motor';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../auth/sesion';

export type Especialidad = 'contador' | 'estudio_contable' | 'liquidador_de_sueldos' | 'asesor';
export type TipoDeCuenta = 'banco' | 'billetera' | 'inversion' | 'tarjeta';

export type Profesional = { correo: string; especialidad: Especialidad; permisos: string[] };
export type Cuenta = { tipo: TipoDeCuenta; nombre: string };
export type Finanzas = { lleva_finanzas_personales: boolean; cuentas_personales: Cuenta[]; uso_mixto: Cuenta[] };
export type Socio = { nombre: string; cuit: string; porcentaje_centesimos: number };
export type Sujeto = {
  id: string; nombre: string; forma: string | null; tipo_negocio: string | null; cuit: string | null;
  razon_social: string | null; condicion: string | null; categoria: string | null; actividad: string | null;
  regimen_iibb: string | null; cierre_ejercicio: string | null; semaforo_monotributo: boolean;
  situacion_fiscal: 'declarada' | 'no_inscripto' | 'despues' | null; sin_inscripcion_previa: boolean;
  socios: Socio[]; personas_que_retiran: { nombre: string }[]; uso_mixto: Cuenta[];
};

export type OtroNegocio = {
  sujeto_id: string; nombre: string; libro_id: string; siguiente_paso: 'negocio' | 'estructura' | null;
};

// Lo que devuelve la consulta del cuestionario, con los campos que usan las pantallas.
export type Cuestionario = {
  nombre: string | null;
  profesionales: Profesional[];
  finanzas: Finanzas | null;
  negocio: { lleva_negocio: boolean } | null;
  sujeto: Sujeto | null;
  siguiente_paso?: 'vos' | 'finanzas' | 'negocio' | 'estructura' | null;
  pendientes: { codigo: string; texto: string }[];
  avisos?: string[];
  otros_negocios?: OtroNegocio[];
  arca: { disponible: boolean; aviso: string };
};

export const rutaDelPaso = {
  vos: '/empezar/vos', finanzas: '/empezar/finanzas', negocio: '/empezar/negocio', estructura: '/empezar/estructura',
} as const;

// La persona ya pasó por el segundo factor: el motor lo verifica. Sin sesión, vuelve al ingreso.
export async function leerCuestionario() {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  return { persona, cuestionario: (await consultarCuestionario(persona)) as unknown as Cuestionario };
}

export function estaCompleto(cuestionario: Cuestionario) {
  return cuestionario.negocio !== null && cuestionario.siguiente_paso !== 'estructura';
}
