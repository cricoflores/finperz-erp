// R1.2 (#184): respuesta visual inmediata al navegar entre pantallas.
export default function Cargando() {
  return (
    <div className="marco marco--recorrido" aria-busy="true">
      <div className="panel">
        <header className="cabecera">
          <span className="marca">finperz</span>
        </header>
        <main className="contenido">
          <p className="etiqueta">/ Cargando :</p>
          <h1 className="titulo">Leyendo el libro…</h1>
          <p className="ayuda" role="status">Un momento: estamos preparando la pantalla.</p>
          <div className="tarjeta" aria-hidden="true">
            <p className="etiqueta">/ </p>
            <p className="ayuda">…</p>
          </div>
        </main>
      </div>
    </div>
  );
}
