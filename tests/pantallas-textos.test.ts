import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

function archivos(dir: string): string[] {
  return readdirSync(dir).flatMap((entrada) => {
    const ruta = join(dir, entrada);
    if (statSync(ruta).isDirectory()) return entrada === '.next' || entrada === 'node_modules' ? [] : archivos(ruta);
    return /\.(tsx?|css)$/.test(entrada) && !/\.test\./.test(entrada) ? [ruta] : [];
  });
}

function sinComentarios(contenido: string) {
  return contenido.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

// Mira el texto visible: descarta el atributo HTML `placeholder=` y las declaraciones de tipos o props.
function problemas(contenido: string): number[] {
  const visible = sinComentarios(contenido)
    .replace(/&amp;/g, '&')
    .replace(/\bplaceholder\s*=\s*(?:"[^"]*"|'[^']*'|\{[^}]*\})/gi, '=')
    .replace(/\bplaceholder\s*[=?:]/gi, '=');
  const patrones = [/\bfoto\s+b&n\b/i, /\bplaceholder\b/i, /\bR[12]\b/i];
  return visible.split('\n').flatMap((linea, indice) =>
    patrones.some((patron) => patron.test(linea)) ? [indice + 1] : []);
}

test('#506 · la búsqueda atrapa los textos viejos sin distinguir mayúsculas y no da falsos positivos', () => {
  const viejos = [
    'Foto B&amp;N surrealista · placeholder.',
    'FOTO B&N SURREALISTA · PLACEHOLDER',
    'Todavía sin conexiones automáticas · llega en R2',
    'La importación de créditos de Mercado Pago está deshabilitada en R1.',
    'Desde R1 · caja',
  ];
  for (const texto of viejos) expect(problemas(`export const x = '${texto}';`), texto).not.toEqual([]);
  const permitidos = [
    '// R1.2 (#184): comentario interno',
    '/* R1.3a #190 · comentario CSS */',
    '<input placeholder="Ej. 0,00" />',
    'type Props = { placeholder?: string };',
    "const { placeholder = '20-00000000-0' } = props;",
    "const t = 'Desde Rosario y llega en Rentas.';",
  ];
  for (const texto of permitidos) expect(problemas(texto), texto).toEqual([]);
});

test('#506 · las pantallas no muestran PLACEHOLDER, R1 ni R2', () => {
  const base = join(process.cwd(), 'apps/web/app');
  const hallazgos: string[] = [];
  for (const ruta of archivos(base)) {
    const contenido = readFileSync(ruta, 'utf8');
    for (const linea of problemas(contenido)) hallazgos.push(`${ruta.slice(base.length + 1)}:${linea}`);
  }
  expect(hallazgos).toEqual([]);
});
