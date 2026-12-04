const nombres = ['Vos', 'Tus finanzas', 'Tu negocio', 'Tu estructura', 'Tu mapa', 'Tu stock', 'Primer día'];

// `actual` marca el paso en curso; con `hechos` se marcan los pasos terminados y ninguno queda en curso.
export function Pasos({ actual, hechos }: { actual?: number; hechos?: number }) {
  return (
    <ol className="pasos" aria-label="Pasos">
      {nombres.map((nombre, indice) => (
        <li key={nombre} className={indice + 1 <= (hechos ?? 0) || indice + 1 < (actual ?? 0) ? 'hecho' : indice + 1 === actual ? 'actual' : undefined}
          aria-current={indice + 1 === actual ? 'step' : undefined}>
          <span className="segmento" aria-hidden="true" />
          <span className="nombre-del-paso">{nombre}</span>
        </li>
      ))}
    </ol>
  );
}

export function EncabezadoDePaso({ numero, titulo, bajada }: { numero: number; titulo: string; bajada: string }) {
  return (
    <>
      <p className="etiqueta">Paso {numero} de 7</p>
      <h1 className="titulo">{titulo}</h1>
      <p className="bajada">{bajada}</p>
    </>
  );
}
