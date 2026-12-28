'use client';

import type { ListaTerceros } from '@finperz/motor';
import Link from 'next/link';
import { useState } from 'react';

import { formatearCuit } from '../empezar/cuit';
import { absoluto, conteoActivos, desdeEnLista, enlaceTercero, sinRepartir, textos } from './textos';

const normalizar = (texto: string) => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function ListaDeTerceros({ lista, negocio }: { lista: ListaTerceros; negocio: string }) {
  const { rol, libro_id: libro, personas, activos } = lista;
  const t = textos[rol];
  const otro = rol === 'cliente' ? 'proveedor' : 'cliente';
  const [busqueda, setBusqueda] = useState('');
  const [conInactivos, setConInactivos] = useState(false);
  const general = sinRepartir(rol, lista.cuenta_general);
  const inactivos = personas.length - activos.total;
  const visibles = personas.filter((p) => p.activa || conInactivos);
  const buscado = normalizar(busqueda.trim());
  const filas = visibles.filter((p) => normalizar([
    p.nombre, p.contacto, p.cuenta_compra_habitual_nombre, p.cuit, p.cuit && formatearCuit(p.cuit),
  ].filter(Boolean).join(' ')).includes(buscado));
  return (
    <div className="terceros">
      <header>
        <p className="etiqueta">/ {t.titulo} · {negocio} :</p>
        <h1 className="titulo">{t.titulo}</h1>
        <p className="ayuda">{t.bajada}</p>
      </header>
      <nav className="terceros-lados" aria-label="Clientes y proveedores">
        {(['cliente', 'proveedor'] as const).map((lado) => (
          <Link key={lado} href={enlaceTercero(lado, libro)} aria-current={lado === rol ? 'page' : undefined}>{textos[lado].titulo}</Link>
        ))}
      </nav>
      {general && (
        <div className="aviso" role="note">
          <p>
            Hay {general.importe} en la cuenta general{general.contrario ? '' : ` de ${t.plural}`} (<code>{general.codigo}</code>) sin repartir por persona.{' '}
            {general.contrario ? 'No' : 'Ese monto no'} suma en «{t.total}». Para cargar {t.plural}, primero hay que repartirlo entre ellos.
          </p>
          <Link className="enlace terceros-enlace" href={`/mayor?${new URLSearchParams({ libro, cuenta: general.id })}`}>Ver la cuenta en el Libro mayor</Link>
        </div>
      )}
      {activos.total === 0 ? (
        <section className="tarjeta terceros-vacio">
          <h2>Todavía no hay {t.plural}.</h2>
          <p className="ayuda">{t.vacio}</p>
          <Link className="boton boton--secundario boton--chico" href={enlaceTercero(otro, libro)}>Ver {textos[otro].plural}</Link>
        </section>
      ) : (
        <section className="tarjeta terceros-resumen" aria-label="Resumen">
          <div>
            <p className="etiqueta">/ {t.total} :</p>
            <p className="terceros-total">{absoluto(lista.total_centavos)}</p>
          </div>
          <div className="ayuda">
            <p>{conteoActivos(rol, activos)}</p>
            {BigInt(lista.total_a_favor_centavos) > 0n && <p>Saldo {t.aFavor}: {absoluto(lista.total_a_favor_centavos)}</p>}
          </div>
        </section>
      )}
      {(visibles.length > 0 || inactivos > 0) && (
        <div className="terceros-herramientas">
          {visibles.length > 0 && (
            <div className="campo">
              <label htmlFor="buscar-tercero">Buscar {t.singular}</label>
              <input id="buscar-tercero" type="search" autoComplete="off" placeholder={t.buscar} value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
            </div>
          )}
          {inactivos > 0 && (
            <button type="button" className="boton boton--secundario boton--chico" aria-pressed={conInactivos} onClick={() => setConInactivos(!conInactivos)}>
              Ver desactivados ({inactivos})
            </button>
          )}
        </div>
      )}
      {visibles.length > 0 && (
        <section className="tarjeta" aria-label={`Lista de ${t.plural}`}>
          <p className="ayuda" role="status">{filas.length} de {visibles.length} {visibles.length === 1 ? t.singular : t.plural}</p>
          {filas.length === 0 ? (
            <p>No encontramos ningún {t.singular} con «{busqueda.trim()}». Probá con otro nombre.</p>
          ) : (
            <div className="terceros-lista">
              <div className="terceros-fila etiqueta" aria-hidden="true"><span>Nombre</span><span>Desde</span><span>Saldo</span></div>
              <ul>
                {filas.map((p) => (
                  <li key={p.id}>
                    <Link className="terceros-fila" href={enlaceTercero(rol, libro, p.id)}>
                      <span>
                        <strong>{p.nombre}</strong>{!p.activa && <> <span className="terceros-marca">Desactivado</span></>}
                        <small>{rol === 'cliente' ? p.contacto : p.cuenta_compra_habitual_nombre}</small>
                      </span>
                      <span className="terceros-desde">{desdeEnLista(p)}</span>
                      <span className="monto">{p.sentido === 'saldo_a_favor' && <small>{t.favorSaldo}: </small>}{absoluto(p.saldo_centavos)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="ayuda">Desde cuándo esta cuenta tiene saldo. No es la antigüedad de cada factura.</p>
        </section>
      )}
    </div>
  );
}
