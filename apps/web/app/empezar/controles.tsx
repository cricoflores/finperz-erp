'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';

export type Opcion<T extends string> = { valor: T; titulo: string; detalle?: string };

export function Opciones<T extends string>({ leyenda, nombre, valor, alElegir, opciones, oculta }: {
  leyenda: string; nombre: string; valor: T | null; alElegir: (valor: T) => void; opciones: Opcion<T>[]; oculta?: boolean;
}) {
  return (
    <fieldset className="campo">
      <legend className={oculta ? 'solo-lectores' : 'leyenda'}>{leyenda}</legend>
      <div className="opciones">
        {opciones.map((opcion) => (
          <label className="opcion" key={opcion.valor}>
            <input type="radio" name={nombre} value={opcion.valor} checked={valor === opcion.valor}
              onChange={() => alElegir(opcion.valor)} />
            <span className="caja"><strong>{opcion.titulo}</strong>{opcion.detalle && <small>{opcion.detalle}</small>}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// Lista de nombres que se agregan y se quitan. Enter también agrega.
export function ListaDeNombres({ id, etiqueta, ejemplo, valores, alCambiar, maximo }: {
  id: string; etiqueta: string; ejemplo: string; valores: string[]; alCambiar: (valores: string[]) => void; maximo?: number;
}) {
  const [texto, escribir] = useState('');
  function agregar() {
    const nombre = texto.trim();
    if (!nombre || valores.includes(nombre) || (maximo !== undefined && valores.length >= maximo)) return;
    alCambiar([...valores, nombre]);
    escribir('');
  }
  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      {valores.length > 0 && (
        <ul className="fichas" aria-label={etiqueta}>
          {valores.map((nombre) => (
            <li key={nombre}>
              <span>{nombre}</span>
              <button type="button" aria-label={`Quitar ${nombre}`} onClick={() => alCambiar(valores.filter((v) => v !== nombre))}>×</button>
            </li>
          ))}
        </ul>
      )}
      <div className="agregar">
        <input id={id} type="text" value={texto} placeholder={ejemplo} maxLength={80} autoComplete="off"
          onChange={(evento) => escribir(evento.target.value)}
          onKeyDown={(evento) => { if (evento.key === 'Enter') { evento.preventDefault(); agregar(); } }} />
        <button type="button" className="boton boton--secundario boton--chico" onClick={agregar}>Agregar</button>
      </div>
    </div>
  );
}

const campos: Record<string, string> = {
  nombre: 'Nombre', correo: 'Email', especialidad: 'Qué hace', cuit: 'CUIT', razon_social: 'Razón social',
  condicion_iva: 'Condición en IVA', categoria: 'Categoría', actividad: 'Actividad', regimen_iibb: 'Ingresos Brutos',
  cierre_ejercicio: 'Cierre del ejercicio', porcentaje: 'Porcentaje', porcentaje_centesimos: 'Porcentaje',
  tipo_negocio: 'Tipo de negocio', forma: 'Cómo está armado', socios: 'Socios',
  personas_que_retiran: 'Personas que retiran', uso_mixto: 'Uso mixto', cuentas_personales: 'Cuentas personales',
  datos_fiscales: 'Datos fiscales', fiscal: 'Datos fiscales', lleva_negocio: 'Negocio',
  lleva_finanzas_personales: 'Finanzas personales', profesionales: 'Profesionales',
  locales: 'Locales', cantidad: 'Cantidad de locales', reparto: 'Reparto entre locales', detalle: 'Locales',
  punto_venta: 'Punto de venta', bancos: 'Bancos', billeteras: 'Billeteras', tarjetas: 'Tarjetas',
  cobros: 'Cobros', ecommerce: 'E-commerce', delivery: 'Delivery', empresas: 'Empresas', negocios: 'Empresas',
  primera: 'Primera empresa', estructura: 'Estructura',
};
const elementos: Record<string, string> = {
  profesionales: 'Profesional', socios: 'Socio', uso_mixto: 'Uso mixto', cuentas_personales: 'Cuenta personal',
  personas_que_retiran: 'Persona que retira', detalle: 'Local', negocios: 'Empresa',
};

// El servidor nombra el campo como en la API (`socios[1].cuit: …` o `empresas.negocios[1].cuit: …`).
// La pantalla lo muestra con el nombre de la pregunta.
export function textoDelError(mensaje: string) {
  const partes = /^([a-z_]+(?:\[\d+\])?(?:\.[a-z_]+(?:\[\d+\])?)*): ([\s\S]+)$/.exec(mensaje);
  if (!partes) return mensaje;
  const trozos = partes[1].split('.');
  const hoja = trozos[trozos.length - 1];
  const conIndice = trozos.find((t) => /\[\d+\]$/.test(t));
  const indice = conIndice ? /^([a-z_]+)\[(\d+)\]$/.exec(conIndice) : null;
  const elemento = indice ? `${elementos[indice[1]] ?? campos[indice[1]] ?? indice[1]} ${parseInt(indice[2], 10) + 1}` : null;
  const etiqueta = elemento ? (hoja !== conIndice ? `${elemento} · ${campos[hoja] ?? hoja}` : elemento) : campos[hoja] ?? hoja;
  return `${etiqueta}: ${partes[2]}`;
}

export function Errores({ mensajes }: { mensajes?: string[] }) {
  if (!mensajes?.length) return null;
  return (
    <div className="error" role="alert">
      {mensajes.map((mensaje) => <p key={mensaje}>{textoDelError(mensaje)}</p>)}
    </div>
  );
}

export function Acciones({ atras, pendiente, siguiente = 'Seguir', children }: {
  atras: string; pendiente: boolean; siguiente?: string; children?: ReactNode;
}) {
  return (
    <div className="acciones">
      <Link className="boton boton--secundario" href={atras}>Volver</Link>
      <button className="boton boton--tinta" disabled={pendiente}>{pendiente ? 'Guardando…' : siguiente}</button>
      {children}
    </div>
  );
}
