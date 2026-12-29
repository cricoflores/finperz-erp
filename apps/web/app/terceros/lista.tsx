'use client';

import type { ListaTerceros } from '@finperz/motor';
import Link from 'next/link';
import { useState } from 'react';

import { formatearCuit } from '../empezar/cuit';
import { AvisoCuentaGeneral } from './aviso-general';
import { absoluto, conteoActivos, desdeEnLista, enlaceAlta, enlaceTercero, textos } from './textos';

const normalizar = (texto: string) => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function ListaDeTerceros({ lista, negocio, esDueno }: { lista: ListaTerceros; negocio: string; esDueno: boolean }) {
  const { rol, libro_id: libro, personas, activos } = lista;
  const t = textos[rol];
  const otro = rol === 'cliente' ? 'proveedor' : 'cliente';
  const [busqueda, setBusqueda] = useState('');
  const [conInactivos, setConInactivos] = useState(false);
  const inactivos = personas.length - activos.total;
  const visibles = personas.filter((p) => p.activa || conInactivos);
  const buscado = normalizar(busqueda.trim());
  const filas = visibles.filter((p) => normalizar([
    p.nombre, p.contacto, p.cuenta_compra_habitual_nombre, p.cuit, p.cuit && formatearCuit(p.cuit),
  ].filter(Boolean).join(' ')).includes(buscado));
  const verDesactivados = (
    <button type="button" className="boton boton--secundario boton--chico" onClick={() => setConInactivos(!conInactivos)}>
      {conInactivos ? 'Ocultar' : 'Ver'} desactivados ({inactivos})
    </button>
  );
  return (
    <div className="terceros">
      <header className="terceros-cabecera">
        <div>
          <p className="etiqueta">/ {t.titulo} · {negocio} :</p>
          <h1 className="titulo">{t.titulo}</h1>
          <p className="ayuda">{t.bajada}</p>
        </div>
        {esDueno && <Link className="boton boton--tinta" href={enlaceAlta(rol, libro)}>Nuevo {t.singular}</Link>}
      </header>
      <nav className="terceros-lados" aria-label="Clientes y proveedores">
        {(['cliente', 'proveedor'] as const).map((lado) => (
          <Link key={lado} href={enlaceTercero(lado, libro)} aria-current={lado === rol ? 'page' : undefined}>{textos[lado].titulo}</Link>
        ))}
      </nav>
      <AvisoCuentaGeneral rol={rol} libro={libro} cuenta={lista.cuenta_general} />
      {activos.total === 0 ? (
        <section className="tarjeta terceros-vacio">
          <h2>{inactivos > 0 ? `No hay ${t.plural} activos.` : `Todavía no hay ${t.plural}.`}</h2>
          <p className="ayuda">
            {inactivos > 0
              ? `${inactivos === 1 ? `Hay 1 ${t.singular} desactivado` : `Hay ${inactivos} ${t.plural} desactivados`}, con su historia guardada.`
              : esDueno ? t.primero : t.vacio}
          </p>
          <div className="terceros-botones">
            {inactivos > 0 ? verDesactivados
              : esDueno && <Link className="boton boton--tinta boton--chico" href={enlaceAlta(rol, libro)}>Cargar el primer {t.singular}</Link>}
            <Link className="boton boton--secundario boton--chico" href={enlaceTercero(otro, libro)}>Ver {textos[otro].plural}</Link>
          </div>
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
      {visibles.length > 0 && (
        <div className="terceros-herramientas">
          <div className="campo">
            <label htmlFor="buscar-tercero">Buscar {t.singular}</label>
            <input id="buscar-tercero" type="search" autoComplete="off" placeholder={t.buscar} value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
          </div>
          {activos.total > 0 && inactivos > 0 && verDesactivados}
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
