import { consultarEstadoEfectivoOtrasMonedas, consultarInicioStock, consultarPlanCuentas, ErrorOperacion, RENGLONES_RESULTADO } from '@finperz/motor';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { DisposicionLibro } from '../disposicion-libro';
import { mesArgentinoActual, nombreMes } from '../formato-dinero';
import { VistaDeSesion } from '../historial';
import { resolverLibroActivo } from '../libro-actual';
import './estilos-plan-cuentas.css';
import { VistaPlanCuentas, type CuentaVistaPlan } from './vista-plan-cuentas';

export default async function PaginaPlanCuentas({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const { libro } = await searchParams;
  const activo = await resolverLibroActivo(persona, libro ?? null);
  if (!activo) redirect('/');

  const [plan, estadoEfectivo, inicioStock] = await Promise.all([
    consultarPlanCuentas(persona, activo.libroId),
    consultarEstadoEfectivoOtrasMonedas(persona, activo.libroId).catch((error: unknown) => {
      if (error instanceof ErrorOperacion && error.codigo === 'no_encontrado') return null;
      throw error;
    }),
    activo.esDueno ? consultarInicioStock(persona, activo.libroId) : null,
  ]);
  const nombresRenglon = Object.fromEntries(RENGLONES_RESULTADO.map((r) => [r.codigo, r.nombre]));
  // Solo los campos que usa la pantalla; los de las acciones van únicamente para la persona dueña.
  const cuentas: CuentaVistaPlan[] = plan.cuentas.map((c) => ({
    id: c.id, padre_id: c.padre_id, codigo: c.codigo, nombre: c.nombre, tipo: c.tipo, activa: c.activa,
    imputable: c.imputable, es_base: c.es_base, nombre_original: c.nombre_original, subcuentas: c.subcuentas,
    renglon_resultado: c.renglon_resultado, proteccion: c.proteccion, moneda: c.moneda,
    tipo_gasto: c.tipo_gasto, cuenta_stock_id: c.cuenta_stock_id,
    ...(activo.esDueno ? {
      es_minima: c.es_minima, en_mapa_cobro: c.en_mapa_cobro, saldo_centavos: c.saldo_centavos,
      saldo_original_centavos: c.saldo_original_centavos, admite_alta_libre: c.admite_alta_libre,
      admite_alta_por_tipo: c.admite_alta_por_tipo, siguiente_codigo: c.siguiente_codigo, rol: c.rol,
    } : {}),
  }));

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        <VistaPlanCuentas
          key={activo.libroId}
          libroId={activo.libroId}
          cuentas={cuentas}
          nombresRenglon={nombresRenglon}
          soloLectura={!activo.esDueno}
          mes={nombreMes(mesArgentinoActual()).split(' ')[0]}
          inicioStock={inicioStock}
          monedaBase={activo.esDueno ? plan.moneda_base : undefined}
          estadoEfectivo={estadoEfectivo?.quedo_en_pesos
            ? { cuentaId: estadoEfectivo.cuenta_id, motivos: estadoEfectivo.motivos }
            : null}
        />
      </VistaDeSesion>
    </DisposicionLibro>
  );
}
