import { consultarSujeto, ErrorOperacion, listarCuentas, previsualizarCambioInicio } from '@finperz/motor';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { VistaDeSesion } from '../../historial';
import { resolverLibroActivo } from '../../libro-actual';
import { VistaInicioLibro, type CuentaExtra, type FilaInicio } from './vista-inicio-libro';
type CuentaPlan = { codigo: string; nombre: string; tipo: string; moneda: string | null; imputable: boolean; activa: boolean; rol: string | null };
type Sujeto = { condicion_fiscal: { condicion?: string; desde?: string } | null };
export default async function PaginaInicioLibro({ searchParams }: { searchParams: Promise<{ libro?: string; stock?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const { libro, stock } = await searchParams;
  const activo = await resolverLibroActivo(persona, libro ?? null);
  if (!activo) redirect('/');
  if (!activo.esDueno) redirect(`/?sujeto=${encodeURIComponent(activo.sujetoId)}`);
  const marco = { libroId: activo.libroId, sujetoId: activo.sujetoId, esDueno: activo.esDueno, pendientes: activo.pendientes };
  try {
    const [vista, sujeto, cuentas] = await Promise.all([
      previsualizarCambioInicio(persona, { libro_id: activo.libroId }),
      consultarSujeto(persona, activo.sujetoId, null) as unknown as Promise<Sujeto>,
      listarCuentas(persona, activo.libroId) as unknown as Promise<CuentaPlan[]>,
    ]);
    const filas = vista.filas as unknown as FilaInicio[];
    const codigosFilas = new Set(filas.map((f) => f.codigo));
    const padresNuevos = new Set(filas.filter((f) => f.nueva && f.padre).map((f) => f.padre));
    const codigosViejos = new Set(vista.cuentas.filter((c) => !codigosFilas.has(c.codigo) && !['3.1.01', '3.2.01'].includes(c.codigo)).map((c) => c.codigo));
    const cuentasExtra: CuentaExtra[] = cuentas
      .filter((c) => c.imputable && c.activa && ['activo', 'pasivo'].includes(c.tipo) && c.rol !== 'mercaderias' && !codigosFilas.has(c.codigo) && !padresNuevos.has(c.codigo) && !codigosViejos.has(c.codigo))
      .map((c) => ({ codigo: c.codigo, nombre: c.nombre, moneda: c.moneda ?? 'ARS' }));
    return (
      <DisposicionLibro {...marco}>
        <VistaDeSesion>
          <VistaInicioLibro key={`${activo.libroId}:${vista.fecha_anterior}`} libroId={activo.libroId} sujetoId={activo.sujetoId}
            negocio={activo.negocio} fechaActual={vista.fecha_anterior} filas={filas} cuentas={vista.cuentas}
            cuentasExtra={cuentasExtra} bloqueosIniciales={vista.bloqueos} condicionFiscal={sujeto.condicion_fiscal} stockInicial={stock === 'despues'} />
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
