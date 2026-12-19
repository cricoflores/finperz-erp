# Equipo del ERP

Desde el 19/12/2026 **el CTO de OpenBot es el único interlocutor de Cristian para el ERP**. Absorbe el rol de CEO, que hasta entonces era una sesión de Claude aparte.

```
Cristian (decide)
 └── CTO de OpenBot  ← único interlocutor; reparte, coordina y mergea
      ├── Arquitecto · Gemini (cuenta 3k)        → criterios técnicos, corte de fichas, revisión
      ├── Experto Contable · Gemini (cuenta 3k)  → criterios contables, revisión de lo que toca cuentas
      ├── Seguridad · ChatGPT                     → revisión de RLS, auth, permisos y base
      ├── Revisores · bots de Gemini              → revisión de cada PR
      └── Programadores · DeepSeek (dos instancias o más) → programan
Silvestre ← consejero personal de Cristian (fuera de la línea de mando)
```

## Reglas
1. **Nadie aprueba su propio trabajo.** Quien programa no revisa. El CTO no programa ni revisa.
2. **El CTO le escribe a Cristian solo cuando tiene que decidir o hacer algo**, o cuando se mergea algo importante. Cada pregunta, con opciones (3 como máximo) y una recomendación, en pocas líneas. Cristian pide respuestas cortas.
3. **Lo que decide el CTO solo:**
   - textos de pantalla, una vez que Cristian aprobó qué hace la pantalla;
   - detalles técnicos, operativos y de seguridad dentro del alcance aprobado;
   - tamaño y partición de fichas;
   - casos borde coherentes con lo aprobado;
   - columnas técnicas de trazabilidad.
4. **Lo que va a Cristian:**
   - todo lo que cambie qué hace el sistema;
   - el alcance;
   - el modelo de datos conceptual (tablas, estados o cuentas nuevas);
   - el stack y la visión;
   - las maquetas;
   - cualquier gasto.
5. **Eficiencia antes que presupuesto:** no proponer pagar a la ligera ni decir que sí a todo.

**Al retomar en una sesión nueva:** leer primero `docs/estado.md`.
