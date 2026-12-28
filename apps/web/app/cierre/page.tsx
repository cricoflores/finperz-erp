import { consultarControlCierreFudo, consultarPendientesCierre, consultarPeriodo, consultarPermiso, ErrorOperacion } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { authDePantalla, leerPersona } from '../../auth/sesion';
import { DisposicionLibro } from '../disposicion-libro';
import { esMesValido, mesArgentinoActual, nombreMes } from '../formato-dinero';
import { VistaDeSesion } from '../historial';
import { resolverLibroActivo } from '../libro-actual';
import { elegirMesCierre } from './acciones';
import { ControlesDelMes } from './controles';

export default async function PaginaCierre({ searchParams }: {
  searchParams: Promise<{ libro?: string; mes?: string }>;
}) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const query = await searchParams;
  const activo = await resolverLibroActivo(persona, query.libro);
  if (!activo) redirect('/');

  const { libroId, monedaBase, negocio, sujetoId } = activo;
  const mes = esMesValido(query.mes) ? query.mes : mesArgentinoActual();
  const puede = async (permiso: 'aprobar_cierre' | 'confirmar_propuestas') => {
    try {
      await consultarPermiso(persona, sujetoId, permiso);
      return true;
    } catch (error) {
      if (error instanceof ErrorOperacion && error.codigo === 'prohibido') return false;
      throw error;
    }
  };

  const factorPendiente = (await authDePantalla()).mfa.listFactors()
    .then((resultado) => resultado.data?.totp[0]?.id)
    .catch(() => undefined);
  const [periodo, pendientes, puedeAprobar, puedePreparar, stock] = await Promise.all([
    consultarPeriodo(persona, libroId, mes),
    consultarPendientesCierre(persona, libroId, mes).catch((error: unknown) => {
      if (error instanceof ErrorOperacion && error.codigo === 'entrada') return null;
      throw error;
    }),
    puede('aprobar_cierre'),
    puede('confirmar_propuestas'),
    // Solo avisa: si no se puede consultar, el cierre sigue igual.
    consultarControlCierreFudo(persona, libroId, mes, 'stock').catch(() => null),
  ]);
  const factor = puedeAprobar && periodo.estado !== 'cerrado' ? await factorPendiente : undefined;
  const cerrado = periodo.estado === 'cerrado' && 'aprobado_en' in periodo
    ? { por: periodo.nombre_aprobador, cuando: periodo.aprobado_en }
    : null;
  const pedidoInicial = periodo.estado === 'listo_para_cerrar' && 'id' in periodo ? periodo.id : undefined;

  return (
    <DisposicionLibro libroId={libroId} sujetoId={sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes} mes={mes}>
      <VistaDeSesion>
        <p className="etiqueta">/ Cierre del mes · {negocio} :</p>
        <h1 className="titulo">Cierre de {nombreMes(mes)}</h1>
        <form action={elegirMesCierre} className="mov-filtros">
          <input type="hidden" name="libro" value={libroId} />
          <div className="campo">
            <label htmlFor="mes-de-cierre">Mes</label>
            <input id="mes-de-cierre" name="mes" type="month" defaultValue={mes} required />
          </div>
          <div className="mov-filtros-acciones">
            <button className="boton boton--secundario">Ver mes</button>
          </div>
        </form>
        {pendientes === null ? (
          <p className="aviso">Elegí un mes desde el inicio del libro.</p>
        ) : (
          <>
          <p><Link className="enlace" href={`/cierre/stock?${new URLSearchParams({ libro: libroId, mes })}`}>Stock de fin de mes</Link></p>
          <ControlesDelMes key={`${libroId}/${mes}`} libro={libroId} mes={mes} moneda={monedaBase}
            cerrado={cerrado} stockInicial={stock} pedidoInicial={pedidoInicial} esDueno={activo.esDueno}
            puedePreparar={puedePreparar || puedeAprobar} puedeAprobar={puedeAprobar} factor={factor}
            mesAnteriorPendiente={pendientes.primer_mes_anterior_pendiente}
            faltaStock={'stock_inicial_pendiente' in pendientes ? pendientes.stock_inicial_pendiente : undefined} />
          </>
        )}
      </VistaDeSesion>
    </DisposicionLibro>
  );
}
