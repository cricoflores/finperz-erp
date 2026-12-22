import { consultarSujeto } from '@finperz/motor';
import { leerPersona } from '../../../../auth/sesion';
import { hoyArgentino } from '../../../formato-dinero';
import { listarLibrosVisibles } from '../../../libro-actual';
import { cuentasAceptadas } from '../aceptadas';

const EJEMPLOS = [['Venta de mostrador', '85.000,00'], ['Compra de café y leche', '-12.850,00'], ['Alquiler del local', '-45.000,00'], ['Cobro de catering', '32.000,00']];

// Plantilla con filas inventadas y cuentas que existen en el libro elegido.
export async function GET(pedido: Request) {
  const persona = await leerPersona();
  if (!persona) return new Response('Entrá a tu cuenta para descargar la plantilla.', { status: 401 });
  const libroId = new URL(pedido.url).searchParams.get('libro');
  const libro = (await listarLibrosVisibles(persona)).find((l) => l.libroId === libroId);
  if (!libro) {
    return new Response('No se encontró el libro.', { status: 404 });
  }
  const [aceptadas, { libros }] = await Promise.all([cuentasAceptadas(persona, libro.libroId), consultarSujeto(persona, libro.sujetoId, null)]);
  const cuentas = aceptadas.filter(({ codigo }) => codigo.startsWith('1.'));
  // Si el libro arranca más adelante, los ejemplos llevan esa fecha: antes del inicio no entrarían.
  const inicio = libros.find(({ id }) => id === libro.libroId)?.fecha_arranque ?? '';
  const hoy = hoyArgentino();
  const fecha = (inicio > hoy ? inicio : hoy).split('-').reverse().join('/');
  const filas = [
    ['Fecha', 'Motivo', 'Importe', 'Cuenta o medio de pago'],
    ...(cuentas.length ? EJEMPLOS : []).map(([motivo, importe], i) => [fecha, motivo, importe, cuentas[i % cuentas.length].escribir]),
  ];
  const texto = filas.map((fila) => fila.map((celda) => `"${celda.replaceAll('"', '""')}"`).join(';')).join('\r\n');
  return new Response(`\uFEFF${texto}\r\n`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="plantilla-movimientos.csv"',
      'Cache-Control': 'private, no-store',
    },
  });
}
