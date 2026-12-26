import Link from 'next/link';
import { redirect } from 'next/navigation';
import { consultarPermiso, ErrorOperacion, listarBilleterasMp, listarCuentas, listarMediosPago } from '@finperz/motor';

import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { VistaDeSesion } from '../../historial';
import { listarLibrosVisibles } from '../../libro-actual';
import {
  ListaMediosPago, type AvisoCuenta, type CuentaOpcion, type GrupoCuenta, type GuiaDestino, type MedioPagoItem,
} from './formulario';

type CuentaRaw = {
  id: string; padre_id: string | null; codigo: string; nombre: string; activa: boolean; imputable: boolean;
  moneda: string | null; rol: string | null; tipo_cuenta: string | null;
};
type BilleteraRaw = { cuenta_acreditar_id: string; cuenta_disponible_id: string };

const ROLES_DELIVERY = new Set(['mp_delivery_a_acreditar', 'cobro_pedidosya', 'cobro_rappi', 'cobro_uber_eats']);
const ROLES_ACREDITAR = new Set(['cobro_payway', 'cobro_getnet', 'cobro_nave']);

function armarDestino(cuentas: CuentaRaw[], billeteras: BilleteraRaw[]) {
  const porId = new Map(cuentas.map((c) => [c.id, c]));
  const acreditarIds = new Set(billeteras.map((b) => b.cuenta_acreditar_id));
  const disponiblesIds = new Set(billeteras.map((b) => b.cuenta_disponible_id));
  const rolesAncestros = (c: CuentaRaw) => {
    const roles: string[] = [];
    let padre = c.padre_id;
    for (let saltos = 0; padre && saltos < 20; saltos += 1) {
      const actual = porId.get(padre);
      if (!actual) break;
      if (actual.rol) roles.push(actual.rol);
      padre = actual.padre_id;
    }
    return roles;
  };
  const grupoDe = (c: CuentaRaw): GrupoCuenta => {
    if (acreditarIds.has(c.id)) return 'acreditar';
    if (disponiblesIds.has(c.id)) return 'disponible';
    if (c.rol === 'caja') return 'efectivo';
    if (c.tipo_cuenta === 'pasarela_cobro' || c.tipo_cuenta === 'plataforma_delivery'
      || ROLES_ACREDITAR.has(c.rol ?? '') || ROLES_DELIVERY.has(c.rol ?? '')) return 'acreditar';
    if (c.tipo_cuenta === 'bancos' || c.rol === 'bancos_plataformas'
      || (rolesAncestros(c).includes('bancos_plataformas') && c.tipo_cuenta !== 'billetera_mp')) return 'bancos';
    if (c.tipo_cuenta === 'billetera_mp') return 'disponible';
    return 'otras';
  };
  const cuentasOpcion: CuentaOpcion[] = cuentas
    .filter((c) => c.activa && c.imputable && c.moneda === 'ARS')
    .map((c) => ({ id: c.id, codigo: c.codigo, nombre: c.nombre, grupo: grupoDe(c) }));
  const porGrupo = (grupo: GrupoCuenta) => cuentasOpcion.filter((c) => c.grupo === grupo).sort((a, b) => a.codigo.localeCompare(b.codigo));
  const texto = (c?: CuentaOpcion) => (c ? `${c.codigo} · ${c.nombre}` : undefined);
  const esDelivery = (c: CuentaOpcion) => {
    const raw = porId.get(c.id);
    return raw?.tipo_cuenta === 'plataforma_delivery' || ROLES_DELIVERY.has(raw?.rol ?? '');
  };
  const acreditarConBilletera = billeteras
    .map((b) => cuentasOpcion.find((c) => c.id === b.cuenta_acreditar_id))
    .find((c): c is CuentaOpcion => c !== undefined && !esDelivery(c));
  const acreditar = acreditarConBilletera ?? porGrupo('acreditar').find((c) => !esDelivery(c));
  const delivery = porGrupo('acreditar').find((c) => {
    const raw = porId.get(c.id);
    return raw?.tipo_cuenta === 'plataforma_delivery' || ROLES_DELIVERY.has(raw?.rol ?? '');
  });
  const banco = porGrupo('bancos').find((c) => porId.get(c.id)?.tipo_cuenta === 'bancos') ?? porGrupo('bancos')[0];
  const efectivo = porGrupo('efectivo')[0];
  const guia: GuiaDestino = {
    efectivo: texto(efectivo), acreditar: texto(acreditar), delivery: texto(delivery), banco: texto(banco),
  };
  const disponibleAviso: Record<string, AvisoCuenta> = {};
  for (const billetera of billeteras) {
    const acreditarDeBilletera = cuentasOpcion.find((c) => c.id === billetera.cuenta_acreditar_id);
    if (acreditarDeBilletera) {
      disponibleAviso[billetera.cuenta_disponible_id] = {
        codigo: acreditarDeBilletera.codigo, nombre: acreditarDeBilletera.nombre,
      };
    }
  }
  return { cuentasOpcion, guia, disponibleAviso };
}

export default async function PaginaConfiguracionFudo({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const { libro } = await searchParams;
  const libros = await listarLibrosVisibles(persona);
  const activo = libro ? libros.find((l) => l.libroId === libro) : libros[0];
  if (!activo) redirect('/');

  const [mediosRaw, cuentasRaw, billeterasRaw] = await Promise.all([
    listarMediosPago(persona, activo.libroId),
    listarCuentas(persona, activo.libroId),
    listarBilleterasMp(persona, activo.libroId),
  ]);

  const medios = mediosRaw as unknown as MedioPagoItem[];
  const cuentas = cuentasRaw as unknown as CuentaRaw[];
  const billeteras = billeterasRaw as unknown as BilleteraRaw[];
  const cuentasDestino = activo.propinasActivadas ? cuentas : cuentas.filter((c) => c.rol !== 'propinas');
  const { cuentasOpcion, guia, disponibleAviso } = armarDestino(cuentasDestino, billeteras);
  const cuentasEnDolares = cuentas
    .filter((c) => c.activa && c.imputable && c.moneda && c.moneda !== activo.monedaBase)
    .map((c) => ({ codigo: c.codigo, nombre: c.nombre }))
    .sort((a, b) => a.codigo.localeCompare(b.codigo));
  const puedeAsignar = await consultarPermiso(persona, activo.sujetoId, 'confirmar_propuestas')
    .then(() => true).catch((error: unknown) => {
      if (error instanceof ErrorOperacion && error.codigo === 'prohibido') return false;
      throw error;
    });

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        {libros.length > 1 && (
          <nav className="acciones" aria-label="Elegir negocio">
            {libros.map((item) => (
              <Link
                key={item.libroId}
                href={`/configuracion/fudo?libro=${encodeURIComponent(item.libroId)}`}
                className={item.libroId === activo.libroId ? 'boton boton--tinta boton--chico' : 'boton boton--secundario boton--chico'}
                aria-current={item.libroId === activo.libroId ? 'page' : undefined}
              >
                {item.negocio}
              </Link>
            ))}
          </nav>
        )}
        <p className="etiqueta">/ Configuración · {activo.negocio} :</p>
        <h1 className="titulo">Configuración de Fudo</h1>
        <p className="bajada">
          Asigná adónde va cada medio que aparece en las ventas de Fudo. Lo que falta asignar va primero y los medios ya asignados se pueden cambiar.
        </p>

        <ListaMediosPago libroId={activo.libroId} medios={medios} cuentas={cuentasOpcion}
          guia={guia} disponibleAviso={disponibleAviso} cuentasEnDolares={cuentasEnDolares} puedeAsignar={puedeAsignar} />

        <div className="acciones">
          <Link className="boton boton--secundario" href={`/importar/fudo?libro=${encodeURIComponent(activo.libroId)}`}>
            Importar archivos de Fudo
          </Link>
          <Link className="boton boton--secundario" href={`/?sujeto=${encodeURIComponent(activo.sujetoId)}`}>
            Volver al inicio
          </Link>
        </div>
      </VistaDeSesion>
    </DisposicionLibro>
  );
}
