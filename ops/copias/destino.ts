// Dónde quedan las copias. En producción es un bucket compatible con S3 (Cloudflare R2 o Backblaze B2,
// D-E); en las pruebas, una carpeta local detrás de la misma interfaz.
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';

export interface Destino {
  subir(clave: string, archivo: string): Promise<void>;
  bajar(clave: string, archivo: string): Promise<void>;
  listar(prefijo: string): Promise<string[]>;
  borrar(clave: string): Promise<void>;
}

export function validarClave(clave: string) {
  if (!/^[a-z0-9][a-z0-9/._-]*$/.test(clave) || clave.includes('..') || clave.endsWith('/')) {
    throw new Error(`Clave de copia inválida: ${clave}`);
  }
  return clave;
}

export class DestinoArchivos implements Destino {
  readonly carpeta: string;

  constructor(carpeta: string) {
    this.carpeta = carpeta;
  }

  async subir(clave: string, archivo: string) {
    const ruta = join(this.carpeta, validarClave(clave));
    await mkdir(dirname(ruta), { recursive: true });
    await copyFile(archivo, ruta);
  }

  async bajar(clave: string, archivo: string) {
    await copyFile(join(this.carpeta, validarClave(clave)), archivo);
  }

  async listar(prefijo: string) {
    const claves: string[] = [];
    const recorrer = async (carpeta: string) => {
      const entradas = await readdir(carpeta, { withFileTypes: true }).catch(() => []);
      for (const entrada of entradas) {
        const ruta = join(carpeta, entrada.name);
        if (entrada.isDirectory()) await recorrer(ruta);
        else claves.push(relative(this.carpeta, ruta).split(sep).join('/'));
      }
    };
    await stat(this.carpeta).then(() => recorrer(this.carpeta), () => undefined);
    return claves.filter((clave) => clave.startsWith(prefijo)).sort();
  }

  async borrar(clave: string) {
    await rm(join(this.carpeta, validarClave(clave)), { force: true });
  }
}
