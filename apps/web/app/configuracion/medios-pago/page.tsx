import Link from 'next/link';
import { redirect } from 'next/navigation';
import { listarCuentas, listarMediosPago } from '@finperz/motor';

import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { VistaDeSesion } from '../../historial';
import { listarLibrosVisibles } from '../../libro-actual';
import { ListaMediosPago, type CuentaOpcion, type MedioPagoItem } from './formulario';

export default async function PaginaMediosPago({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const { libro } = await searchParams;
  const libros = await listarLibrosVisibles(persona);
  const activo = libro ? libros.find((l) => l.libroId === libro) : libros[0];
  if (!activo) redirect('/');

  const [mediosRaw, cuentasRaw] = await Promise.all([
    listarMediosPago(persona, activo.libroId),
    listarCuentas(persona, activo.libroId),
  ]);

  const medios = mediosRaw as unknown as MedioPagoItem[];
  const cuentas = (cuentasRaw as unknown as {
    id: string; codigo: string; nombre: string; activa: boolean; imputable: boolean; moneda: string | null;
  }[])
    .filter((c) => c.activa && c.imputable && c.moneda === 'ARS')
    .map(({ id, codigo, nombre }): CuentaOpcion => ({ id, codigo, nombre }));

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        {libros.length > 1 && (
          <nav className="acciones" aria-label="Elegir negocio">
            {libros.map((item) => (
              <Link
                key={item.libroId}
                href={`/configuracion/medios-pago?libro=${encodeURIComponent(item.libroId)}`}
                className={item.libroId === activo.libroId ? 'boton boton--tinta boton--chico' : 'boton boton--secundario boton--chico'}
                aria-current={item.libroId === activo.libroId ? 'page' : undefined}
              >
                {item.negocio}
              </Link>
            ))}
          </nav>
        )}
        <p className="etiqueta">/ Configuración · {activo.negocio} :</p>
        <h1 className="titulo">Medios de pago</h1>
        <p className="bajada">
          Asigná adónde va cada medio de pago que aparece al importar y si corresponde a salón o delivery.
          Queda guardado para este negocio y sirve para cualquier punto de venta.
        </p>

        <ListaMediosPago libroId={activo.libroId} medios={medios} cuentas={cuentas} />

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
