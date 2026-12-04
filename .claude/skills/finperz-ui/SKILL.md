---
name: finperz-ui
description: "Aplicar el sistema de diseño de finperz al código y las pantallas del ERP: tokens CSS, tipografía, componentes, tablas de montos, login, estados vacíos y textos de UI."
---

# finperz — UI del ERP

finperz es un ERP contable open source y web (self-hosted gratis, nube con pago por uso). La app es **clara y simple**; lo editorial (fotos B&N surrealistas y grabado) va solo en login, onboarding, estados vacíos y errores. En onboarding y estados vacíos, la foto B&N va con el sujeto a un lado y el título display en el vacío de la foto.

Fuente de verdad: Design System https://claude.ai/artifact/NTFR4dgV14rUDrQz2jWKfV (`project/README.md`, `project/tokens.json`). Pantallas de referencia: https://claude.ai/artifact/RWEYCTChStGECTYhe1zxNF (Login, Error404).

**Regla de trabajo:** antes de cambiar código del proyecto, mostrar qué se va a tocar y esperar el OK de Cristian. No hacer cambios sin que lo apruebe.

## Tokens (CSS)

```css
:root, [data-theme="light"] {
  --piedra: #e7e4dd; --piedra-raised: #f6f4ef; --line: #cdc9bf;
  --ink: #111110; --ink-muted: #5c5952;
  --fuego: #f2541b; --on-fuego: #111110; --fuego-text: #b23a0b;
  --negativo: #b42318; --focus-ring: var(--ink);
}
[data-theme="dark"] {
  --piedra: #0f0f0e; --piedra-raised: #1a1a18; --line: #2e2d2a;
  --ink: #eeebe4; --ink-muted: #a29e95;
  --fuego: #ff6a2e; --on-fuego: #111110; --fuego-text: #ff8a57;
  --negativo: #ff8a7a;
}
:root {
  --font-logo: "Archivo", system-ui, sans-serif;
  --font-sans: "Geist", system-ui, sans-serif;
  --font-mono: "Geist Mono", ui-monospace, monospace;
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px;
  --space-6: 24px; --space-8: 32px; --space-14: 56px;
  --radius-sm: 4px; --radius-md: 8px; --radius-lg: 14px; --radius-pill: 999px;
}
```

Fuentes: Google Fonts (Archivo 800 solo para el logo; Geist 300/400/500; Geist Mono 500). Un solo color de marca: `--fuego`. No agregar azules ni otros acentos.

## Tipografía

| Estilo | Spec | Uso |
|---|---|---|
| display | Geist 300, 88px, lh .92, ls -0.045em | héroe, login, 404 (mayúscula inicial, con punto) |
| h1 | Geist 300, 44px, ls -0.03em | título de pantalla |
| h2 | Geist 400, 28px | secciones (sentence case) |
| h3 | Geist 500, 18px | encabezado de tarjeta |
| kpi | Geist 300, 48px, ls -0.03em | números grandes de dashboard |
| body / small | Geist 400, 16/24 · 14/20 | texto |
| label | Geist Mono 500, 11px, MAYÚSCULA, ls .08em | etiquetas `/ SALDO :` |
| numeros | Geist Mono 400, 14/20 | montos en tablas, alineados a la derecha |

## Componentes

- **Botón primario de UI:** fondo `--ink`, texto `--piedra-raised`, radius-md, alto 44–48px.
- **Botón fuego:** solo para la acción que vende o abre la puerta ("Probá gratis", "Entrar"). Uno por pantalla. Texto `--on-fuego`.
- **Secundario:** borde `--line`, fondo transparente.
- **Inputs:** alto 44px, borde `--line`, radius-sm, label arriba en Geist 500 14px. Siempre `<label>` real.
- **Tarjetas:** `--piedra-raised`, borde 1px `--line`, radius-md, sin sombra. Destacadas: tarjeta negra (`--ink`) con radius-lg.
- **Tablas:** padding `--space-3`, filas separadas por `--line`, montos en `numeros` a la derecha, formato `$ 1.284.350,00`.
- **Montos:** ingresos en `--ink` con "+", egresos en `--negativo` con "−". El signo siempre está; el color nunca va solo.
- **KPIs:** label mono arriba, número `kpi`, variación con signo.
- **Progreso / uso:** barras segmentadas en `--fuego` (segmentos de 3px de radio, gap 4px); vacíos en `--line`.
- **Gráficos:** `--ink`, `--ink-muted`, `--line`; `--fuego` solo para la serie importante.
- **Cambio de tema (claro / oscuro):** botón redondo de 40px, borde `--line`, solo ícono (trazo 1.6px, `currentColor`): muestra el ícono del modo **al que se cambia** (luna en claro, sol en oscuro) y lleva `aria-label` ("Cambiar a modo oscuro" / "Cambiar a modo claro"). Sin texto.
- **Fuego como acento:** el tono es sobrio. Bloques grandes en `--ink`, no en fuego; el fuego marca detalles (una flecha, un punto en la opción elegida, una línea corta sobre un título, un píxel del arte).
- **Movimiento:** sutil y con propósito (cambio de paso, un diagrama que se dibuja, totales que cuentan hasta su valor, respuesta breve al elegir). Todo se apaga con `prefers-reduced-motion`.
- **Foco:** anillo sólido 2px `--focus-ring` con 2px de separación.
- Bordes, no sombras. Sin degradés.

## Pantallas especiales

- **Login:** grilla 5fr / 7fr con padding 16px. Izquierda: formulario en `--piedra-raised` (logo, "Entrá a tu cuenta.", email, contraseña, botón fuego "Entrar", "Entrar con Google", "¿No tenés cuenta? Creala gratis"). Derecha: retrato B&N con glitch (copias de la imagen con `clip-path: inset()` en franjas horizontales y `translateX` de ±3–12%). En mobile, una columna.
- **404 / errores:** foto surrealista a pantalla completa, título display en el vacío de la foto, botón ink "← Volver al inicio". Ej.: "Esta página se fue a pagar el monotributo."
- **Estados vacíos:** invitación con humor seco + CTA. Ej.: "Todavía no cargaste movimientos. Arrancá con el primero."

## Textos de UI

- Voseo: "Cargá", "Mirá", "Guardado". Mayúscula inicial (sentence case) en botones y en todos los títulos, también en display ("Armemos tu finperz."); el display lleva punto final. La marca "finperz" va siempre en minúscula (aprobado por Cristian, 03/12/2026).
- Palabras de todos los días: "Movimientos", "Lo que te deben", "Lo que debés", "Lo que entra / lo que sale". Término contable entre paréntesis o en tooltip.
- **Cero humor en pantallas con números.** Errores: qué pasó + qué hacer ("No pudimos conectar con ARCA. Probá de nuevo en unos minutos.").
- Sin emojis, sin "!", sin "exitosamente".

## Plugins

Los plugins de terceros heredan estos tokens; no pueden definir colores propios.

## Checklist

- [ ] Solo tokens, nada de hex sueltos.
- [ ] Un solo botón fuego por pantalla.
- [ ] Montos en mono, a la derecha, con signo y formato argentino.
- [ ] Contraste ≥4.5:1 en claro y oscuro.
- [ ] Voseo y vocabulario cotidiano.
- [ ] Títulos con mayúscula inicial; "finperz" en minúscula.
- [ ] Animaciones apagadas con `prefers-reduced-motion`.
- [ ] Cambios de código aprobados por Cristian antes de aplicarlos.