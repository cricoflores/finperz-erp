import { consultarCondicionesFiscales, consultarMisFinanzas, consultarSujeto, ErrorOperacion, listarCuentas, listarSujetos, previsualizarCambioInicio } from '@finperz/motor';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { VistaDeSesion } from '../../historial';
import { resolverLibroActivo } from '../../libro-actual';
import { codigoPorRol } from './cuentas-plan';
import { VistaInicioLibro, type CuentaExtra, type FilaInicio } from './vista-inicio-libro';
type CuentaPlan = { codigo: string; nombre: string; tipo: string; naturaleza: string; moneda: string | null; imputable: boolean; activa: boolean; rol: string | null };
export default async function PaginaInicioLibro({ searchParams }: { searchParams: Promise<{ libro?: string; stock?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const { libro, stock } = await searchParams;
  const activo = await resolverLibroActivo(persona, libro ?? null);
  if (!activo) redirect('/');
  if (!activo.esDueno) redirect(`/?sujeto=${encodeURIComponent(activo.sujetoId)}`);
  const marco = { libroId: activo.libroId, sujetoId: activo.sujetoId, esDueno: activo.esDueno, pendientes: activo.pendientes };
  try {
    const [vista, historia, sujetos, cuentas, finanzas, detalleSujeto] = await Promise.all([
      previsualizarCambioInicio(persona, { libro_id: activo.libroId }),
      consultarCondicionesFiscales(persona, activo.sujetoId),
      listarSujetos(persona),
      listarCuentas(persona, activo.libroId) as unknown as Promise<CuentaPlan[]>,
      consultarMisFinanzas(persona).catch(() => null),
      consultarSujeto(persona, activo.sujetoId, null),
    ]);
    const vinculadoMisFinanzas = Boolean(finanzas?.negocios_vinculados.some((n) => n.libro_id === activo.libroId));
    const sujeto = sujetos.find((s) => s.id === activo.sujetoId);
    const otrosNegocios = sujetos.filter((s) => s.id !== activo.sujetoId && s.contribuyente_id && s.contribuyente_id === sujeto?.contribuyente_id).map((s) => s.nombre);
    const planPorCodigo = new Map(cuentas.map((c) => [c.codigo, c]));
    const datosCuenta = (codigo: string, padre?: string | null) => {
      const c = planPorCodigo.get(codigo) ?? (padre ? planPorCodigo.get(padre) : undefined);
      return {
        tipo: c?.tipo === 'pasivo' ? 'pasivo' as const : 'activo' as const,
        naturaleza: c?.naturaleza === 'acreedora' ? 'acreedora' as const : 'deudora' as const,
        moneda: c?.moneda ?? 'ARS',
      };
    };
    const filas: FilaInicio[] = (vista.filas as unknown as Omit<FilaInicio, 'tipo' | 'naturaleza' | 'moneda'>[])
      .map((f) => ({ ...f, ...datosCuenta(f.codigo, f.padre) }));
    const filasConTipo = vista.cuentas.map((c) => ({ ...c, tipo: datosCuenta(c.codigo).tipo, naturaleza: datosCuenta(c.codigo).naturaleza }));
    const codigoCapital = codigoPorRol(cuentas, 'capital');
    const codigoResultados = codigoPorRol(cuentas, 'resultados_acumulados');
    const codigosFilas = new Set(filas.map((f) => f.codigo));
    const padresNuevos = new Set(filas.filter((f) => f.nueva && f.padre).map((f) => f.padre));
    const codigosViejos = new Set(vista.cuentas.filter((c) => !codigosFilas.has(c.codigo) && c.codigo !== codigoCapital && c.codigo !== codigoResultados).map((c) => c.codigo));
    const sinInscripcionPrevia = Boolean((detalleSujeto as unknown as { libros?: { id: string; sin_inscripcion_previa?: boolean }[] }).libros?.find((l) => l.id === activo.libroId)?.sin_inscripcion_previa);
    const cuentasExtra: CuentaExtra[] = cuentas
      .filter((c) => c.imputable && c.activa && ['activo', 'pasivo'].includes(c.tipo) && c.rol !== 'mercaderias'
        && (activo.propinasActivadas || c.rol !== 'propinas') && !codigosFilas.has(c.codigo) && !padresNuevos.has(c.codigo) && !codigosViejos.has(c.codigo))
      .map((c) => ({ codigo: c.codigo, nombre: c.nombre, moneda: c.moneda ?? 'ARS',
        tipo: c.tipo === 'pasivo' ? 'pasivo' as const : 'activo' as const,
        naturaleza: c.naturaleza === 'acreedora' ? 'acreedora' as const : 'deudora' as const }));
    return (
      <DisposicionLibro {...marco}>
        <VistaDeSesion>
          <VistaInicioLibro key={`${activo.libroId}:${vista.fecha_anterior}:${sinInscripcionPrevia ? 'sin' : 'con'}:${vista.bloqueos.map((b) => b.codigo).join(',')}`} libroId={activo.libroId} sujetoId={activo.sujetoId}
            negocio={activo.negocio} fechaActual={vista.fecha_anterior} filas={filas} cuentas={filasConTipo}
            cuentasExtra={cuentasExtra} bloqueosIniciales={vista.bloqueos} historiaInicial={historia} cuit={sujeto?.cuit ?? null} otrosNegocios={otrosNegocios} stockInicial={stock === 'despues'} vinculadoMisFinanzas={vinculadoMisFinanzas} codigoCapital={codigoCapital} codigoResultados={codigoResultados}
            sinInscripcionPrevia={sinInscripcionPrevia} />
        </VistaDeSesion>
      </DisposicionLibro>
    );
  } catch (error) {
    if (error instanceof ErrorOperacion && error.codigo === 'sin_sesion') redirect('/entrar');
    const mensaje = error instanceof ErrorOperacion ? error.message : 'No pudimos cargar el inicio del libro.';
    return (
      <DisposicionLibro {...marco}>
        <VistaDeSesion>
          <p className="etiqueta">/ Configuración · Inicio del libro :</p><h1 className="titulo">Inicio del libro</h1>
          <div className="error" role="alert"><p>{mensaje}</p></div>
        </VistaDeSesion>
      </DisposicionLibro>
    );
  }
}
