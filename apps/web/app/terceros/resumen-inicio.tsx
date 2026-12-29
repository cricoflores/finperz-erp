import type { InicioNegocio } from '@finperz/motor';
import Link from 'next/link';

import { absoluto, conteoActivos, enlaceTercero, sinRepartir, textos } from './textos';
import './estilos-terceros.css';

export function ResumenTerceros({ terceros }: { terceros: InicioNegocio['terceros'] }) {
  if (!terceros) return null;
  return (
    <section className="terceros-inicio" aria-labelledby="inicio-terceros">
      <div>
        <p className="etiqueta">/ Clientes y proveedores :</p>
        <h2 id="inicio-terceros">Las cuentas del día, en un solo lugar.</h2>
      </div>
      {[terceros.clientes, terceros.proveedores].map((r) => {
        const t = textos[r.rol];
        const general = sinRepartir(r.rol, r.cuenta_general);
        return (
          <article key={r.rol} className="tarjeta" aria-label={t.titulo}>
            <h3>{t.titulo} · {t.inicio}</h3>
            <p className="terceros-total">{absoluto(r.total_centavos)}</p>
            <div className="ayuda">
              <p>Saldo actual, no el del mes elegido.</p>
              <p>{conteoActivos(r.rol, r.activos)}</p>
              {BigInt(r.total_a_favor_centavos) > 0n && <p>Saldo {t.aFavor}: {absoluto(r.total_a_favor_centavos)}</p>}
              {general && <p>Además hay {general.importe} sin repartir en la cuenta general; no suma en «{t.total}».</p>}
            </div>
            <Link className="boton boton--secundario boton--chico" href={enlaceTercero(r.rol, r.libro_id)}>Ver {t.plural}</Link>
          </article>
        );
      })}
    </section>
  );
}
