# Maqueta · Menú lateral y selector de empresas

- **Para qué:** aprobar cómo se ven el nuevo menú lateral por secciones y el selector de empresas antes de tocar código de producto. No modifica `apps/web/` ni datos.
- **Cómo verla:** abrir `index.html` en el navegador. No necesita servidor, build ni internet: el CSS, el JS del tema y las fuentes están en esta carpeta. El botón redondo de arriba a la derecha alterna claro/oscuro.
- **Estilo:** tokens y tipografía del manual de finperz (`--piedra`, `--ink`, `--fuego`; Archivo para el logo, Geist Variable para texto y Geist Mono Variable para etiquetas). Sin librerías externas ni fuentes de internet; los tres `.woff2` se copiaron del build local de la app.

## Qué muestra

1. **Estado 01 · selector cerrado, «Mis tenencias» desplegado, activo en Bancos.** La tirita angosta de la izquierda queda siempre visible con las cuatro empresas; la activa (Café Ejemplo) se destaca con borde y barra fuego. Arriba del menú está el botón con el logo y el nombre de la empresa activa. El menú se ordena en las cinco secciones pedidas; «Mis tenencias» abre sus siete subniveles y «Bancos» aparece como ítem activo (bloque oscuro con acento fuego en el ítem de primer nivel; fondo suave y punto fuego en el subnivel).
2. **Estado 02 · selector abierto, «Mis tenencias» colapsado, activo en El resumen con los movimientos posibles.** El selector despliega la lista de las cuatro empresas con logo, nombre, rubro y marca de activa. «Mis tenencias» queda cerrado debajo y se ve el ítem activo de primer nivel en bloque inverso con barra fuego.

## Estructura del menú

- **MAPA DE MOVIMIENTOS:** El resumen con los movimientos posibles.
- **FINANZAS:** Mis tenencias (Cajas, Bancos, Plataformas de cobro, Plataformas de venta, Deliverys, Cheques propios, Cheques de terceros), Compras, Ventas, Arqueos de caja, Movimientos financieros varios.
- **CONTABILIDAD Y REPORTES:** Libro diario, Libro mayor, Resultado.
- **IMPORTADORES** (subir un archivo a mano): Punto de venta → Fudo; Bancos (la misma pantalla se alcanza desde Mis tenencias › Bancos).
- **CONECTORES** (conexiones automáticas con clave): Fudo, Mercado Pago y Banco Norte, cada uno con su estado de conexión (Conectado / Falta autorizar).

## Datos inventados

- Empresas: **Café Ejemplo** (Gastronomía, activa), **Panadería Ejemplo** (Panadería), **Almacén Ejemplo** (Almacén de barrio) y **Estudio Ejemplo** (Estudio contable). Los logos son marcas geométricas inventadas para la maqueta.
- Bancos de ejemplo: Banco Norte (cuenta corriente 1.1.02) y Banco Digital (caja de ahorro 1.1.03), con montos y movimientos ficticios.
- Conectores de ejemplo: Fudo, Mercado Pago y Banco Norte.

## Fuera de esta maqueta

No hay login, formularios ni lógica de negocio: es un dibujo estático en HTML/CSS. El comportamiento al cambiar de empresa (si conserva la sección o vuelve a Inicio) se define al programar. Tampoco incluye otros formularios ni cambios en RLS, migraciones o números contables.
