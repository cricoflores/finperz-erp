'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { CamposActivos } from '../../campos-activos';
import { importarArchivoFudo, type EstadoImportacionFudo } from './acciones';

const inicial: EstadoImportacionFudo = {};

function formatearFecha(iso: string) {
  const [anio, mes, dia] = iso.split('-');
  return `${dia}/${mes}/${anio}`;
}

function formatearPesos(centavosTexto: string) {
  const valor = BigInt(centavosTexto || '0');
  const negativo = valor < 0n;
  const abs = negativo ? -valor : valor;
  const enteros = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const decimales = (abs % 100n).toString().padStart(2, '0');
  return `${negativo ? '− ' : ''}$ ${enteros},${decimales}`;
}

export function FormularioImportarFudo({ libroId }: { libroId: string }) {
  const [estado, accion, enviando] = useActionState(importarArchivoFudo, inicial);
  const res = estado.resultado;

  return (
    <div className="formulario">
      <form action={accion} className="tarjeta">
        <CamposActivos>
        <input type="hidden" name="libro_id" value={libroId} />

        <div className="campo">
          <label htmlFor="fudo-formato">Archivo de Fudo</label>
          <select id="fudo-formato" name="formato" defaultValue="fudo_ventas" required>
            <option value="fudo_ventas">Ventas (hojas Ventas, Pagos y Propinas)</option>
            <option value="fudo_gastos">Gastos (hojas Gastos y Pagos)</option>
            <option value="fudo_movimientos_caja">Movimientos de caja</option>
          </select>
        </div>

        <div className="campo">
          <label htmlFor="fudo-archivo">Archivo Excel (.xlsx)</label>
          <input id="fudo-archivo" name="archivo" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required />
          <p className="ayuda">
            El importador lee el archivo con reglas fijas, sin IA. Repetir el mismo archivo no duplica nada.
          </p>
        </div>

        <div className="acciones">
          <button type="submit" className="boton boton--fuego" disabled={enviando}>
            {enviando ? 'Importando…' : 'Importar archivo'}
          </button>
        </div>
        </CamposActivos>
      </form>

      {estado.error && (
        <p className="error" role="alert">{estado.error}</p>
      )}

      {res && (
        <section className="tarjeta" aria-live="polite" data-resultado-fudo="true">
          <p className="etiqueta">/ Resultado de la importación :</p>

          {res.aviso && (
            <p className="aviso" role="status">{res.aviso}</p>
          )}

          <dl className="resumen">
            <div><dt>Propuestas creadas</dt><dd className="monto">{res.propuestas}</dd></div>
            {res.repetida && typeof res.propuestas_anteriores === 'number' && (
              <div><dt>Importación anterior</dt><dd className="monto">{res.propuestas_anteriores}</dd></div>
            )}
            <div><dt>Clasificadas</dt><dd className="monto">{res.clasificadas}</dd></div>
            {res.pagos_divididos > 0 && (
              <div><dt>Pagos divididos</dt><dd className="monto">{res.pagos_divididos}</dd></div>
            )}
            {res.ventas_canceladas_omitidas > 0 && (
              <div><dt>Canceladas omitidas</dt><dd className="monto">{res.ventas_canceladas_omitidas}</dd></div>
            )}
            {(res.gastos_pendientes_pago ?? 0) > 0 && (
              <div><dt>Gastos «A pagar» (deuda)</dt><dd className="monto">{res.gastos_pendientes_pago}</dd></div>
            )}
            {BigInt(res.total_propinas_centavos || '0') > 0n && (
              <div><dt>Propinas detectadas</dt><dd className="monto">{formatearPesos(res.total_propinas_centavos)}</dd></div>
            )}
          </dl>

          {res.dias_rechazados.length > 0 && (
            <div className="formulario" role="alert">
              <p className="error">
                Rechazamos {res.dias_rechazados.length === 1 ? '1 día' : `${res.dias_rechazados.length} días`} de períodos cerrados.
              </p>
              <table className="tabla-fudo">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th className="tabla-num">Renglones</th>
                    <th>Motivo</th>
                  </tr>
                </thead>
                <tbody>
                  {res.dias_rechazados.map((dia) => (
                    <tr key={dia.fecha}>
                      <td>{formatearFecha(dia.fecha)}</td>
                      <td className="tabla-num monto">{dia.renglones}</td>
                      <td>{dia.motivo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {res.medios_pendientes.length > 0 && (
            <div className="aviso" role="status">
              <strong>Faltan asignar medios de pago:</strong> {res.medios_pendientes.join(', ')}. El control del cierre queda en Esperando hasta asignarlos.{' '}
              <Link className="enlace" href={`/configuracion/medios-pago?libro=${encodeURIComponent(libroId)}`}>
                Ir a Medios de pago
              </Link>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
