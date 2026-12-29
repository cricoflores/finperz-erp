import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { beforeEach, describe, expect, test } from 'vitest';

const raiz = fileURLToPath(new URL('../../', import.meta.url));
const dependenciasPermitidas: Readonly<Record<string, readonly string[]>> = {
  'apps/web': ['packages/motor'],
  // El motor orquesta los importadores; los importadores siguen sin depender de nadie.
  'packages/motor': ['packages/db', 'packages/importadores'],
};
const driversDeBase = new Set(['pg', 'postgres', 'kysely', 'kysely-postgres-js']);
const extensionesCodigo = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const extensionesOperacion = ['.sh', '.py', '.sql', '.json', '.jsonc', '.yaml', '.yml', '.toml'];
const archivosGenerados = [
  '**/node_modules/**', '**/.git/**', '**/.next/**', '**/next-env.d.ts',
  '**/.cache/**', '**/dist/**', '**/coverage/**', '**/supabase/.temp/**',
];
// Solo la carpeta ops en la raíz queda reservada para operaciones y copias de F1-08.
const operacionReservada = 'ops/**';
const nombreLlaveMaestra = /^(?:.*supabase(?:servicerole|service|secret)|servicerole)key$/i;
const tiposDeDependencia = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;
const puertasDeCanje = new Set([
  join('apps', 'web', 'app', 'api', 'mcp', 'route.ts'),
  join('packages', 'motor', 'src', 'mcp.ts'),
  join('packages', 'db', 'src', 'index.ts'),
]);

function espaciosDeTrabajo(raiz: string) {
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

// R0-A: los correos salen por la cola (ops/correos); el motor y el acceso a datos nunca los mandan.
const metodosDeCorreo = ['signInWithOtp', 'resetPasswordForEmail', 'inviteUserByEmail', 'createTransport', 'sendMail'];
const sinCorreos = ['packages/motor', 'packages/db'];

function referencias(archivo: ts.SourceFile) {
  const nombres: string[] = [];
  let usaLlaveMaestra = false;
  let usaCanje = false;
  let mandaCorreo = false;

  function recorrer(nodo: ts.Node) {
    if (ts.isIdentifier(nodo) || ts.isStringLiteralLike(nodo)) {
      const nombre = nodo.text.replace(/[_-]/g, '').toLowerCase();
      usaLlaveMaestra ||= nombreLlaveMaestra.test(nombre) || /^sb_secret_[a-z0-9_-]+$/i.test(nodo.text);
      usaCanje ||= ['canjearHashAsistente', 'canjearCredencialAsistente', 'canjear_credencial_mcp', 'atenderPedidoMcp'].includes(nodo.text);
      mandaCorreo ||= metodosDeCorreo.includes(nodo.text);
    }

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
  return { nombres, usaLlaveMaestra, usaCanje, mandaCorreo };
}

function contiene(carpeta: string, archivo: string) {
  const ruta = relative(carpeta, archivo);
  return ruta !== '..' && !ruta.startsWith(`..${sep}`) && !isAbsolute(ruta);
}

// El filtro por texto tolera separadores y escapes de TypeScript: es más amplio que la regla,
// así que nunca deja afuera un identificador o literal que el árbol sintáctico reconocería.
const atomoDeEscape = String.raw`(?:\\u\{[0-9a-fA-F]+\}|\\u[0-9a-fA-F]{4}|\\x[0-9a-fA-F]{2}|\\[0-7]{1,3}|\\\r?\n|\\[\s\S])`;
const separadorPosible = `(?:${atomoDeEscape}|[_\\-])*`;
const posibleLlaveMaestra = new RegExp(
  /supabase|servicerolekey|sbsecret/.source.split('|').map((palabra) => {
    return palabra.split('').map((letra) => `(?:${letra}|${atomoDeEscape})${separadorPosible}`).join('');
  }).join('|'),
  'iu',
);

function podriaUsarLlaveMaestra(texto: string) {
  return posibleLlaveMaestra.test(texto);
}

function estaEnAppsOPackages(raiz: string, ruta: string) {
  return ['apps', 'packages'].some((grupo) => contiene(join(raiz, grupo), ruta));
}

function detectarInfracciones(raiz: string) {
  const espacios = espaciosDeTrabajo(raiz);
  const infracciones: string[] = [];
  const fuentes = ts.sys.readDirectory(raiz, extensionesCodigo, archivosGenerados).flatMap((ruta) => {
    const texto = readFileSync(ruta, 'utf8');
    if (!estaEnAppsOPackages(raiz, ruta) && !podriaUsarLlaveMaestra(texto)) return [];
    const archivo = ts.createSourceFile(ruta, texto, ts.ScriptTarget.Latest);
    return [{ ruta, ...referencias(archivo) }];
  });
  const operaciones = join(raiz, 'ops');
  for (const fuente of fuentes) {
    if (fuente.mandaCorreo && sinCorreos.some((carpeta) => contiene(join(raiz, carpeta), fuente.ruta))) {
      infracciones.push(`${relative(raiz, fuente.ruta)} → manda correos fuera de la cola`);
    }
    if (fuente.usaLlaveMaestra && !contiene(operaciones, fuente.ruta)) {
      infracciones.push(`${relative(raiz, fuente.ruta)} → llave maestra de Supabase`);
    }
  }
  for (const ruta of ts.sys.readDirectory(raiz, extensionesOperacion, [...archivosGenerados, operacionReservada])) {
    const texto = readFileSync(ruta, 'utf8');
    if (/\b(?:SUPABASE_(?:SERVICE_ROLE|SERVICE|SECRET)_KEY|SERVICE_ROLE_KEY|sb_secret_[a-z0-9_-]+)\b/i.test(texto)) {
      infracciones.push(`${relative(raiz, ruta)} → llave maestra de Supabase`);
    }
  }

  for (const origen of espacios) {
    const esWeb = origen.ruta === 'apps/web';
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
    const cacheResolucion = new Map<string, string | undefined>();
    const resolver = (nombre: string, ruta: string) => {
      const clave = `${dirname(ruta)}\0${nombre}`;
      if (!cacheResolucion.has(clave)) {
        cacheResolucion.set(clave, ts.resolveModuleName(nombre, ruta, opciones ?? {}, ts.sys).resolvedModule?.resolvedFileName);
      }
      return cacheResolucion.get(clave);
    };

    for (const tipo of tiposDeDependencia) {
      for (const [nombre, version] of Object.entries(origen.manifiesto[tipo] ?? {})) {
        const paquete = version.match(/^(?:workspace:|npm:)(.+)@[^@]+$/)?.[1] ?? nombre;
        if (prohibidos.some((destino) => destino.manifiesto.name === paquete) || (esWeb && driversDeBase.has(paquete))) {
          infracciones.push(`${origen.ruta}/package.json → ${paquete}`);
        }
      }
    }

    for (const { ruta, nombres, usaCanje } of fuentes.filter((fuente) => contiene(origen.carpeta, fuente.ruta))) {
      const rutaRelativa = relative(raiz, ruta);
      const moduloCanje = join(raiz, 'packages', 'motor', 'src', 'mcp.ts');
      const importaCanje = nombres.some((nombre) => nombre === '@finperz/motor/mcp' ||
        resolver(nombre, ruta) === moduloCanje);
      if ((usaCanje || importaCanje) && !puertasDeCanje.has(rutaRelativa)) {
        infracciones.push(`${rutaRelativa} → el canje de credenciales es exclusivo del adaptador MCP`);
      }
      for (const nombre of nombres) {
        if (esWeb && driversDeBase.has(nombre.split('/')[0])) {
          infracciones.push(`${relative(raiz, ruta)} → driver de base (${nombre})`);
        }
        const archivoResuelto = resolver(nombre, ruta);
        const destino = prohibidos.find(({ carpeta, manifiesto }) => (
          nombre === manifiesto.name || nombre.startsWith(`${manifiesto.name}/`) ||
          (archivoResuelto && contiene(carpeta, archivoResuelto)) ||
          (nombre.startsWith('.') && contiene(carpeta, resolve(ruta, '..', nombre)))
        ));
        if (destino) infracciones.push(`${relative(raiz, ruta)} → ${destino.ruta} (${nombre})`);
      }
    }
  }

  return infracciones;
}

test('web solo depende del motor, el motor solo de db y los demás paquetes son independientes', () => {
  expect(detectarInfracciones(raiz), 'Dependencias internas prohibidas').toEqual([]);
});

function escribirArchivo(raiz: string, ruta: string, contenido: string) {
  const archivo = join(raiz, ruta);
  mkdirSync(dirname(archivo), { recursive: true });
  writeFileSync(archivo, contenido);
}

describe('detector de dependencias en un repositorio de prueba', () => {
  let raizTemporal: string;

  beforeEach(({ onTestFinished }) => {
    const carpeta = mkdtempSync(join(tmpdir(), 'finperz-arquitectura-'));
    onTestFinished(() => rmSync(carpeta, { recursive: true, force: true }));
    raizTemporal = carpeta;

    escribirArchivo(carpeta, 'tsconfig.json', JSON.stringify({
      compilerOptions: { module: 'ESNext', moduleResolution: 'Bundler' },
    }));
    for (const [ruta, name] of [
      ['apps/web', '@finperz/web'],
      ['packages/db', '@finperz/db'],
      ['packages/importadores', '@finperz/importadores'],
      ['packages/motor', '@finperz/motor'],
    ]) {
      escribirArchivo(carpeta, `${ruta}/package.json`, JSON.stringify({ name }));
    }
    escribirArchivo(carpeta, 'packages/db/index.ts', 'export {};');
  });

  test('detecta tres imports de db desde web: por nombre, relativo y dinámico', () => {
    escribirArchivo(raizTemporal, 'apps/web/nombre.ts', "import '@finperz/db';");
    escribirArchivo(raizTemporal, 'apps/web/relativa.ts', "import '../../packages/db/index';");
    escribirArchivo(raizTemporal, 'apps/web/dinamica.ts', "void import('@finperz/db');");

    expect(detectarInfracciones(raizTemporal).sort()).toEqual([
      `${join('apps', 'web', 'dinamica.ts')} → packages/db (@finperz/db)`,
      `${join('apps', 'web', 'nombre.ts')} → packages/db (@finperz/db)`,
      `${join('apps', 'web', 'relativa.ts')} → packages/db (../../packages/db/index)`,
    ]);
  });

  test('detecta un canje importado desde REST y permite el adaptador MCP', () => {
    const codigo = "import { canjearCredencialAsistente as verificar } from '@finperz/motor/mcp'; void verificar;";
    escribirArchivo(raizTemporal, 'apps/web/app/api/mcp/route.ts', codigo);
    expect(detectarInfracciones(raizTemporal)).toEqual([]);
    escribirArchivo(raizTemporal, 'apps/web/app/api/v1/route.ts', codigo);
    expect(detectarInfracciones(raizTemporal))
      .toEqual([`${join('apps', 'web', 'app', 'api', 'v1', 'route.ts')} → el canje de credenciales es exclusivo del adaptador MCP`]);
  });

  test('detecta un import del motor desde importadores', () => {
    escribirArchivo(raizTemporal, 'packages/importadores/index.ts', "import '@finperz/motor';");

    expect(detectarInfracciones(raizTemporal)).toEqual([
      `${join('packages', 'importadores', 'index.ts')} → packages/motor (@finperz/motor)`,
    ]);
  });

  test('detecta una dependencia prohibida declarada en package.json', () => {
    escribirArchivo(raizTemporal, 'apps/web/package.json', JSON.stringify({
      name: '@finperz/web',
      dependencies: { '@finperz/db': 'workspace:*' },
    }));

    expect(detectarInfracciones(raizTemporal)).toEqual(['apps/web/package.json → @finperz/db']);
  });

  test('devuelve una lista vacía con las dependencias permitidas', () => {
    escribirArchivo(raizTemporal, 'apps/web/index.ts', "import '@finperz/motor';");
    escribirArchivo(raizTemporal, 'packages/motor/index.ts', "import '../db/index';");
    escribirArchivo(raizTemporal, 'packages/motor/package.json', JSON.stringify({
      name: '@finperz/motor',
      dependencies: { '@finperz/db': 'workspace:*' },
    }));

    expect(detectarInfracciones(raizTemporal)).toEqual([]);
  });

  test('detecta drivers de base y acceso a la llave maestra desde web', () => {
    escribirArchivo(raizTemporal, 'apps/web/acceso.ts', [
      "import 'pg';",
      "import 'postgres';",
      "void import('kysely');",
      "console.log(process.env['SUPABASE_SERVICE_ROLE_KEY']);",
    ].join('\n'));
    escribirArchivo(raizTemporal, 'apps/web/package.json', JSON.stringify({
      name: '@finperz/web',
      dependencies: { alias: 'npm:postgres@4.2.0' },
    }));
    escribirArchivo(raizTemporal, 'packages/db/index.ts', "import 'postgres';");

    const ruta = join('apps', 'web', 'acceso.ts');
    expect(detectarInfracciones(raizTemporal).sort()).toEqual([
      'apps/web/package.json → postgres',
      `${ruta} → driver de base (pg)`,
      `${ruta} → driver de base (postgres)`,
      `${ruta} → driver de base (kysely)`,
      `${ruta} → llave maestra de Supabase`,
    ].sort());
  });

  test('detecta un correo mandado desde el motor o el acceso a datos, y lo permite en ops/correos', () => {
    escribirArchivo(raizTemporal, 'packages/motor/invitar.ts', 'export const enviar = (auth: any) => auth.signInWithOtp({ email: "x" });');
    escribirArchivo(raizTemporal, 'packages/db/correo.ts', 'export const enviar = (t: any) => t.sendMail({});');
    escribirArchivo(raizTemporal, 'ops/correos/despachar.ts', 'export const enviar = (auth: any) => auth.signInWithOtp({ email: "x" });');

    expect(detectarInfracciones(raizTemporal).sort()).toEqual([
      `${join('packages', 'db', 'correo.ts')} → manda correos fuera de la cola`,
      `${join('packages', 'motor', 'invitar.ts')} → manda correos fuera de la cola`,
    ].sort());
  });

  test('detecta la llave maestra en el motor, otras apps y scripts fuera de ops', () => {
    const acceso = 'export const llave = process.env.SUPABASE_SECRET_KEY;';
    escribirArchivo(raizTemporal, 'packages/motor/acceso.ts', acceso);
    escribirArchivo(raizTemporal, 'apps/otra/package.json', '{"name":"@finperz/otra"}');
    escribirArchivo(raizTemporal, 'apps/otra/ops/acceso.ts', acceso);
    escribirArchivo(raizTemporal, 'scripts/acceso.sh', 'printf "%s" "$SUPABASE_SERVICE_ROLE_KEY"');
    escribirArchivo(raizTemporal, 'ops/respaldo.ts', acceso);
    escribirArchivo(raizTemporal, 'ops/respaldo.sh', 'printf "%s" "$SUPABASE_SERVICE_ROLE_KEY"');
    escribirArchivo(raizTemporal, 'scripts/partida.ts', "export const llave = 'SERVICE_ROLE_KEY';");
    escribirArchivo(raizTemporal, 'scripts/escapada.ts', "export const llave = 'SERVICE_ROLE_\\u004bEY';");
    escribirArchivo(raizTemporal, 'scripts/identificador.ts', 'export const serviceRole\\u004bey = 1;');
    escribirArchivo(raizTemporal, 'scripts/kelvin.ts', "export const llave = 'SERVICE_ROLE_\u212AEY';");

    expect(detectarInfracciones(raizTemporal).sort()).toEqual([
      `${join('apps', 'otra', 'ops', 'acceso.ts')} → llave maestra de Supabase`,
      `${join('packages', 'motor', 'acceso.ts')} → llave maestra de Supabase`,
      `${join('scripts', 'acceso.sh')} → llave maestra de Supabase`,
      `${join('scripts', 'escapada.ts')} → llave maestra de Supabase`,
      `${join('scripts', 'identificador.ts')} → llave maestra de Supabase`,
      `${join('scripts', 'kelvin.ts')} → llave maestra de Supabase`,
      `${join('scripts', 'partida.ts')} → llave maestra de Supabase`,
    ].sort());
  });
});
