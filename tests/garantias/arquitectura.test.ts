import { readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, test } from 'vitest';

const raiz = fileURLToPath(new URL('../../', import.meta.url));
const dependenciasPermitidas: Readonly<Record<string, readonly string[]>> = {
  'apps/web': ['packages/motor'],
  'packages/motor': ['packages/db'],
};
const tiposDeDependencia = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;

function espaciosDeTrabajo() {
  return ['apps', 'packages'].flatMap((grupo) => {
    return readdirSync(join(raiz, grupo), { withFileTypes: true })
      .filter((entrada) => entrada.isDirectory())
      .map((entrada) => {
        const ruta = `${grupo}/${entrada.name}`;
        const carpeta = join(raiz, ruta);
        const manifiesto: { name: string } & Partial<Record<(typeof tiposDeDependencia)[number], Record<string, string>>> =
          JSON.parse(readFileSync(join(carpeta, 'package.json'), 'utf8'));
        return { ruta, carpeta, manifiesto };
      });
  });
}

function referencias(archivo: ts.SourceFile) {
  const nombres: string[] = [];

  function recorrer(nodo: ts.Node) {
    let referencia: ts.Node | undefined;
    if (ts.isImportDeclaration(nodo) || ts.isExportDeclaration(nodo)) {
      referencia = nodo.moduleSpecifier;
    } else if (ts.isExternalModuleReference(nodo)) {
      referencia = nodo.expression;
    } else if (ts.isImportTypeNode(nodo) && ts.isLiteralTypeNode(nodo.argument)) {
      referencia = nodo.argument.literal;
    } else if (ts.isCallExpression(nodo) && (
      nodo.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(nodo.expression) && nodo.expression.text === 'require')
    )) {
      referencia = nodo.arguments[0];
    }

    if (referencia && ts.isStringLiteralLike(referencia)) nombres.push(referencia.text);
    ts.forEachChild(nodo, recorrer);
  }

  recorrer(archivo);
  return nombres;
}

function contiene(carpeta: string, archivo: string) {
  const ruta = relative(carpeta, archivo);
  return ruta !== '..' && !ruta.startsWith(`..${sep}`) && !isAbsolute(ruta);
}

test('web solo depende del motor, el motor solo de db y los demás paquetes son independientes', () => {
  const espacios = espaciosDeTrabajo();
  const infracciones: string[] = [];

  for (const origen of espacios) {
    const permitidas = dependenciasPermitidas[origen.ruta] ?? [];
    const prohibidos = espacios.filter((destino) => destino !== origen && !permitidas.includes(destino.ruta));
    const configLocal = join(origen.carpeta, 'tsconfig.json');
    const config = ts.sys.fileExists(configLocal) ? configLocal : join(raiz, 'tsconfig.json');
    const opciones = ts.getParsedCommandLineOfConfigFile(config, {}, {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (error) => {
        throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
      },
    })?.options;

    for (const tipo of tiposDeDependencia) {
      for (const [nombre, version] of Object.entries(origen.manifiesto[tipo] ?? {})) {
        const paquete = version.match(/^(?:workspace:|npm:)(.+)@[^@]+$/)?.[1] ?? nombre;
        if (prohibidos.some((destino) => destino.manifiesto.name === paquete)) {
          infracciones.push(`${origen.ruta}/package.json → ${paquete}`);
        }
      }
    }

    const archivos = ts.sys.readDirectory(
      origen.carpeta,
      ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'],
      ['**/node_modules/**', '**/.next/**', '**/next-env.d.ts', '**/dist/**', '**/coverage/**'],
    );
    for (const ruta of archivos) {
      const fuente = ts.createSourceFile(ruta, readFileSync(ruta, 'utf8'), ts.ScriptTarget.Latest);
      for (const nombre of referencias(fuente)) {
        const archivoResuelto = ts.resolveModuleName(nombre, ruta, opciones ?? {}, ts.sys).resolvedModule?.resolvedFileName;
        const destino = prohibidos.find(({ carpeta, manifiesto }) => (
          nombre === manifiesto.name || nombre.startsWith(`${manifiesto.name}/`) ||
          (archivoResuelto && contiene(carpeta, archivoResuelto)) ||
          (nombre.startsWith('.') && contiene(carpeta, resolve(ruta, '..', nombre)))
        ));
        if (destino) infracciones.push(`${relative(raiz, ruta)} → ${destino.ruta} (${nombre})`);
      }
    }
  }

  expect(infracciones, 'Dependencias internas prohibidas').toEqual([]);
});
