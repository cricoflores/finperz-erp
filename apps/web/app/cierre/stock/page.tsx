import {
  consultarPeriodo, consultarPermiso, consultarPlanCuentas, consultarStockMes, consultarSujeto, ErrorOperacion,
} from '@finperz/motor';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { esMesValido, hoyArgentino, mesArgentinoActual } from '../../formato-dinero';
import { VistaDeSesion } from '../../historial';
import { resolverLibroActivo } from '../../libro-actual';
import { ultimoDia } from '../../resultado/modelo';
import { ConteoStock, Encabezado } from './conteo-stock';

type SujetoEnFecha = {
  situacion_fiscal: string | null; condicion_fiscal: { condicion?: string } | null;
  libros: { id: string; sin_inscripcion_previa?: boolean }[];
};

// Cómo se valúa según la condición que rige el último día del mes: con IVA si ese IVA no se recupera.
function comoValuar(sujeto: SujetoEnFecha, libroId: string) {
  const condicion = sujeto.condicion_fiscal?.condicion;
  const sinInscripcion = !condicion && (sujeto.situacion_fiscal === 'no_inscripto'
    || sujeto.libros.some((libro) => libro.id === libroId && libro.sin_inscripcion_previa));
  if (condicion === 'monotributo' || sinInscripcion) return 'Contá lo que quedó al último precio que pagaste, con IVA incluido.';
  if (condicion === 'exento') {
    return 'Contá lo que quedó al último precio que pagaste, con IVA incluido, porque ese IVA no lo recuperás.';
  }
  return 'Contá lo que quedó al último precio que pagaste, igual que cargaste la compra. Si ya le descontaste el IVA, va sin IVA; si la cargaste por el total, va con IVA.';
}

export default async function PaginaStock({ searchParams }: { searchParams: Promise<{ libro?: string; mes?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const query = await searchParams;
  const activo = await resolverLibroActivo(persona, query.libro);
  if (!activo) redirect('/');
  const { libroId, sujetoId } = activo;
  const mes = esMesValido(query.mes) ? query.mes : mesArgentinoActual();
  const siFalla = <T,>(codigos: string[], valor: (error: ErrorOperacion) => T) => (error: unknown) => {
    if (error instanceof ErrorOperacion && codigos.includes(error.codigo)) return valor(error);
    throw error;
  };
  const [stock, periodo, plan, sujeto, puedeGuardar] = await Promise.all([
    consultarStockMes(persona, libroId, mes).catch(siFalla(['entrada', 'conflicto'], (error) => error.message)),
    consultarPeriodo(persona, libroId, mes),
    consultarPlanCuentas(persona, libroId),
    consultarSujeto(persona, sujetoId, ultimoDia(mes)) as unknown as Promise<SujetoEnFecha>,
    consultarPermiso(persona, sujetoId, 'confirmar_propuestas').then(() => true).catch(siFalla(['prohibido'], () => false)),
  ]);
  const selector = (
    <form action="/cierre/stock" className="mov-filtros">
      <input type="hidden" name="libro" value={libroId} />
      <div className="campo">
        <label htmlFor="mes-de-stock">Mes</label>
        <input id="mes-de-stock" name="mes" type="month" defaultValue={mes} required />
      </div>
      <div className="mov-filtros-acciones"><button className="boton boton--secundario">Ver mes</button></div>
    </form>
  );

  return (
    <DisposicionLibro libroId={libroId} sujetoId={sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes} mes={mes}>
      <VistaDeSesion>
        {typeof stock === 'string'
          ? <Encabezado mes={mes} titulo="Stock de fin de mes">{selector}<p className="aviso" role="status">{stock}</p></Encabezado>
          : <ConteoStock key={`${libroId}/${mes}`} libro={libroId} mes={mes} actual={stock} cerrado={periodo.estado === 'cerrado'}
              puedeGuardar={puedeGuardar} anticipado={hoyArgentino() < ultimoDia(mes) ? ultimoDia(mes) : null} valuacion={comoValuar(sujeto, libroId)}
              generalId={plan.cuentas.find((cuenta) => cuenta.rol === 'mercaderias')?.id}>{selector}</ConteoStock>}
      </VistaDeSesion>
    </DisposicionLibro>
  );
}
