import { readFileSync, readdirSync } from 'node:fs';
import { test, expect } from 'vitest';

const raiz = new URL('../../', import.meta.url);
const ci = readFileSync(new URL('.github/workflows/ci.yml', raiz), 'utf8');
const controles = readFileSync(new URL('tests/acceso/controles-negativos.sh', raiz), 'utf8');

function bloqueDeJob(nombre: string) {
  const bloque = ci.split(/^jobs:\s*$/m)[1] ?? '';
  const coincidencia = bloque.match(new RegExp(`^  ${nombre}:\\s*$[\\s\\S]*?(?=^  [\\w-]+:\\s*$|(?![\\s\\S]))`, 'm'));
  if (!coincidencia) throw new Error(`No está el job ${nombre} en ci.yml`);
  return coincidencia[0];
}

function condicion(bloque: string) {
  return bloque.match(/^ {4}if: >-\n(?: {6}.*\n)+/m)?.[0]?.trim();
}

test('ci.yml mantiene los jobs y nombres actuales y suma «acceso»', () => {
  expect(bloqueDeJob('rapido')).toContain('name: Tipos, lint y pruebas del núcleo');
  expect(bloqueDeJob('completo')).toContain('name: Tipos, lint, pruebas y compilación');
  expect(bloqueDeJob('controles')).toContain('name: Controles negativos de Mis finanzas y Google');
  expect(bloqueDeJob('acceso')).toContain('name: Controles negativos del acceso');
});

test('«acceso» corre en paralelo con las mismas condiciones que «completo» y ejecuta los mismos controles', () => {
  const completo = bloqueDeJob('completo');
  const acceso = bloqueDeJob('acceso');
  expect(condicion(acceso)).toBeDefined();
  expect(condicion(acceso)).toBe(condicion(completo));
  expect(condicion(acceso)).toContain("github.event_name == 'workflow_dispatch' && inputs.completo");
  expect(condicion(acceso)).toContain('github.event.pull_request.draft == false');
  expect(condicion(acceso)).toContain("contains(github.event.pull_request.labels.*.name, 'listo-para-merge')");
  expect(acceso).not.toMatch(/^ {4}needs:/m);
  expect(completo).not.toContain('tests/acceso/controles-negativos.sh');
  expect(acceso).toContain('bash tests/acceso/controles-negativos.sh');
  expect(acceso).not.toContain('continue-on-error');
});

test('«acceso» tiene tope con margen y apaga el Postgres de prueba siempre', () => {
  const acceso = bloqueDeJob('acceso');
  expect(acceso).toMatch(/^ {4}timeout-minutes: 75$/m);
  expect(acceso).toMatch(/if: always\(\)\n {8}run: pnpm db:stop/);
  expect(acceso).toMatch(/if: always\(\)\n {8}uses: actions\/upload-artifact@/);
});

test('las capturas de acceso se guardan en artefactos distintos por job', () => {
  const artefactos = [...ci.matchAll(
    /uses: actions\/upload-artifact@[^\n]+\n {8}with:\n {10}name: ([^\n]+)\n {10}path: ([^\n]+)\n {10}include-hidden-files: true/g,
  )].map(([, nombre, ruta]) => ({ nombre: nombre.trim(), ruta: ruta.trim() }));
  expect(artefactos.map(({ nombre }) => nombre)).toEqual(['capturas-acceso', 'capturas-acceso-controles']);
  expect(new Set(artefactos.map(({ nombre }) => nombre)).size).toBe(2);
  expect(artefactos.every(({ ruta }) => ruta === '.cache/acceso-e2e/**/*.png')).toBe(true);
});

test('los 103 controles negativos del acceso siguen enteros y cada uno tiene su parche', () => {
  const nombres = [...controles.matchAll(/^probar_control (\S+)/gm)].map(([, nombre]) => nombre);
  const parches = readdirSync(new URL('tests/acceso/controles/', raiz))
    .filter((archivo) => archivo.endsWith('.patch'))
    .map((archivo) => archivo.slice(0, -'.patch'.length));
  expect(nombres).toHaveLength(103);
  expect(new Set(nombres).size).toBe(103);
  expect([...nombres].sort()).toEqual([...parches].sort());
});

test('«acceso» no suma permisos ni cambia las versiones fijadas de las acciones', () => {
  const acceso = bloqueDeJob('acceso');
  expect(ci).toMatch(/^permissions:\n {2}contents: read$/m);
  expect(acceso).not.toMatch(/^ {4}permissions:/m);
  const acciones = [...acceso.matchAll(/uses: ([^\s#]+)/g)].map(([, accion]) => accion);
  expect(acciones).toEqual([
    'actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803',
    'actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38',
    'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9',
  ]);
});
