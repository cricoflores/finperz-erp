import type { ActorOperacion } from '@finperz/motor';
import type { ReactNode } from 'react';
import { reinicioHabilitadoEnApp } from '../auth/reinicio';
import { leerPersona } from '../auth/sesion';
import { Disposicion } from './disposicion';
import { listarLibrosVisibles } from './libro-actual';
import { MenuLateral } from './menu-lateral';
import { SelectorEmpresas, type EmpresaVisible } from './selector-empresas';

export async function DisposicionLibro({
  persona,
  libroId,
  sujetoId,
  esDueno,
  pendientes,
  mes,
  children,
}: {
  persona?: ActorOperacion;
  libroId: string;
  sujetoId: string;
  esDueno?: boolean;
  pendientes?: number;
  mes?: string;
  children: ReactNode;
}) {
  const personaActual = persona ?? await leerPersona();
  const libros = personaActual ? await listarLibrosVisibles(personaActual) : [];
  const activo = libros.find((libro) => libro.libroId === libroId);
  const dueno = esDueno ?? activo?.esDueno ?? false;
  const cantidad = pendientes ?? activo?.pendientes ?? 0;
  const empresas: EmpresaVisible[] = libros.map((libro) => ({
    libroId: libro.libroId,
    sujetoId: libro.sujetoId,
    negocio: libro.negocio,
    tipoNegocio: libro.tipoNegocio,
    esDueno: libro.esDueno,
  }));
  const menu = (
    <SelectorEmpresas empresas={empresas} activaId={libroId}>
      <MenuLateral
        libroId={libroId}
        sujetoId={sujetoId}
        pendientes={cantidad}
        esDueno={dueno}
        itemsOcultos={activo?.itemsOcultos ?? []}
        reinicioHabilitado={reinicioHabilitadoEnApp()}
        mes={mes}
      />
    </SelectorEmpresas>
  );
  return (
    <Disposicion vista="recorrido" menu={menu}>
      {children}
    </Disposicion>
  );
}
