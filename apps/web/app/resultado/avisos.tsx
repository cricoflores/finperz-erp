import { margenDecimas, type AvisoResultado, type ColumnaEstadoResultados, type EstadoResultados } from '@finperz/motor';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { formatearCentavos, nombreMes } from '../formato-dinero';
import { Flecha } from './flecha';
import { avisoDe, decimasEnTexto, mayuscula } from './modelo';

type Texto = { titulo: string; detalle: ReactNode; accion?: { texto: string; href: string } };
const listar = (partes: string[]) => (partes.length < 2 ? partes.join('') : `${partes.slice(0, -1).join(', ')} y ${partes.at(-1)}`);
const FIRMES = new Set(['mes_sin_ventas', 'reparto_partes_iguales']);

function textoDe(aviso: AvisoResultado, columna: ColumnaEstadoResultados, { libro_id: libro, moneda }: EstadoResultados): Texto {
  const { mes } = columna;
  const importe = (centavos: unknown) => <span className="monto">{formatearCentavos(String(centavos), { moneda })}</span>;
  const diario = {
    texto: 'Ver en el Libro diario',
    href: `/movimientos?${new URLSearchParams({ libro, desde: `${mes}-01`, hasta: ultimoDia(mes) })}`,
  };
  switch (aviso.codigo) {
    case 'provisorio': {
      const cantidad = Number(aviso.cantidad);
      return {
        titulo: cantidad === 1 ? '1 propuesta pendiente en la bandeja' : `${cantidad} propuestas pendientes en la bandeja`,
        detalle: `El resultado es provisorio hasta que ${cantidad === 1 ? 'la' : 'las'} confirmes.`,
        accion: { texto: 'Ir a la bandeja', href: `/bandeja?${new URLSearchParams({ libro, mes })}` },
      };
    }
    case 'cierre_sin_foto': return {
      titulo: 'El mes se cerró sin guardar sus sucursales y turnos',
      detalle: 'Por eso no se puede separar por sucursal ni por turno. El total del negocio no cambia.',
    };
    case 'movimientos_fuera_del_cierre': return {
      titulo: 'Hay movimientos con una sucursal o un turno que no estaban al cerrar',
      detalle: <>Suman {importe(aviso.importe_centavos)} y quedan sin repartir.</>,
      accion: diario,
    };
    case 'ventas_sin_turno': {
      const centesimos = aviso.porcentaje_centesimos;
      const parte = typeof centesimos === 'string' ? `: ${decimasEnTexto(margenDecimas(BigInt(centesimos), 10000n))} del mes` : '';
      return {
        titulo: `Ventas sin turno${parte}`,
        detalle: <>Son {importe(aviso.importe_centavos)} que llegaron sin hora. Aparecen como «Sin turno».</>,
        accion: diario,
      };
    }
    case 'falta_asignar_sucursal': {
      const codigos = aviso.renglones as string[];
      const nombres = columna.renglones.flatMap((r) => r.cuentas).filter((c) => codigos.includes(c.codigo)).map((c) => c.nombre);
      return {
        titulo: `Falta asignar sucursal: ${codigos.length === 1 ? '1 cuenta' : `${codigos.length} cuentas`}`,
        detalle: `Son ventas o costos que deberían ser de una sola sucursal${
          nombres.length === codigos.length ? `: ${listar(nombres)}` : ''}. Mientras tanto se reparten según las ventas.`,
        accion: diario,
      };
    }
    case 'falta_cargar_cargas_sociales': return {
      titulo: 'Falta cargar cargas sociales',
      detalle: 'Hay sueldos registrados y las cargas sociales están en cero. La utilidad se ve más alta de lo que es.',
    };
    case 'falta_cargar_depreciaciones': return {
      titulo: 'Falta cargar amortizaciones',
      detalle: 'Hay bienes de uso y la amortización del mes está en cero. La utilidad se ve más alta de lo que es.',
    };
    case 'cuenta_sin_renglon': {
      const cuentas = aviso.cuentas as { cuenta_id: string; nombre: string; importe_centavos: string }[];
      return {
        titulo: cuentas.length === 1 ? 'Hay 1 cuenta sin renglón en el resultado' : `Hay ${cuentas.length} cuentas sin renglón en el resultado`,
        detalle: <>Se suman aparte, antes de la utilidad neta con extraordinarios: {cuentas.map((c, i) => (
          <span key={c.cuenta_id}>
            {i > 0 && '; '}
            <Link href={`/mayor?${new URLSearchParams({ libro, cuenta: c.cuenta_id, mes })}`}>{c.nombre}</Link> ({importe(c.importe_centavos)})
          </span>
        ))}.</>,
      };
    }
    // Un aviso que esta pantalla todavía no conoce se muestra con el texto del motor.
    default: return { titulo: aviso.mensaje || 'Hay algo para revisar en este mes', detalle: null };
  }
}

function ultimoDia(mes: string) {
  const [anio, numero] = mes.split('-').map(Number);
  return `${mes}-${new Date(Date.UTC(anio, numero, 0)).getUTCDate()}`;
}

// Lo que cambia cómo se leen los números queda siempre a la vista: no se puede plegar.
function AvisoFirme({ columna, estado }: { columna: ColumnaEstadoResultados; estado: EstadoResultados }) {
  const sinVentas = avisoDe(columna, 'mes_sin_ventas');
  const parejo = avisoDe(columna, 'reparto_partes_iguales');
  if (!sinVentas && !parejo) return null;
  const mes = nombreMes(columna.mes);
  const alcances = ((parejo?.alcances ?? []) as string[]).filter((a) => a !== 'total').map((alcance) => {
    const [tipo, id] = alcance.split(':');
    const nombre = (tipo === 'sucursal' ? estado.sucursales : estado.turnos).find((d) => d.id === id)?.nombre;
    return nombre ? `${tipo === 'turno' ? 'el turno ' : ''}${nombre}` : `${tipo === 'turno' ? 'un turno' : 'una sucursal'}`;
  });
  const entre = !estado.sucursales.length ? 'los turnos'
    : `las sucursales${estado.turnos.length ? ' y, dentro de cada sucursal, entre sus turnos' : ''}`;
  const titulo = sinVentas
    ? `${mayuscula(mes)} no tiene ventas${parejo ? ': lo común se repartió en partes iguales' : ''}`
    : `En ${mes}, una parte de lo común se repartió en partes iguales`;
  return (
    <section className="er-aviso er-aviso--firme" role="note" data-aviso="partes-iguales">
      <h2>{titulo}</h2>
      <p>
        {parejo && (sinVentas
          ? `Sin ventas no hay con qué calcular la participación. Cada gasto común se dividió en partes iguales entre ${entre}. `
          : `${alcances.length ? `No hubo ventas en ${listar(alcances)}` : 'No hubo ventas asignadas'}: esos gastos se dividieron en partes iguales entre ${entre}. `)}
        {parejo && columna.estado_periodo !== 'cerrado' && `Cuando haya ventas de ${mes}, el reparto pasa a seguirlas. `}
        {columna.margen_decimas === null && 'Los porcentajes no se pueden calcular y se ven como «—».'}
      </p>
    </section>
  );
}

export function AvisosResultado({ estado }: { estado: EstadoResultados }) {
  return estado.meses.map((columna) => {
    const avisos = columna.avisos.filter((aviso) => !FIRMES.has(aviso.codigo));
    return (
      <div className="er-avisos-mes" key={columna.mes}>
        <AvisoFirme columna={columna} estado={estado} />
        {avisos.length > 0 && (
          <details className="er-aviso">
            <summary>
              <span>
                <strong>{avisos.length === 1 ? '1 aviso' : `${avisos.length} avisos`} en {nombreMes(columna.mes)}.</strong> El resultado puede cambiar.
              </span>
              <Flecha />
            </summary>
            <ul>
              {avisos.map((aviso, i) => {
                const { titulo, detalle, accion } = textoDe(aviso, columna, estado);
                return (
                  <li key={`${aviso.codigo}-${i}`}>
                    <div><h3>{titulo}</h3>{detalle && <p>{detalle}</p>}</div>
                    {accion && <Link className="boton boton--secundario boton--chico" href={accion.href}>{accion.texto}</Link>}
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </div>
    );
  });
}
