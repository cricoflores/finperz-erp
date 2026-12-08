import ExcelJS from 'exceljs';

// Archivo inventado con los encabezados que publicó el CEO en el #86.
type Celda = string | number | null;

export async function fudoCostosEjemplo({
  productos = [], adiciones = [], modificadores = [],
}: { productos?: Celda[][]; adiciones?: Celda[][]; modificadores?: Celda[][] } = {}) {
  const libro = new ExcelJS.Workbook();
  libro.addWorksheet('Productos').addRows([
    ['Código', 'Categoría', 'Subcategoría', 'Nombre', 'Contiene modificadores', 'Cant. en adiciones',
      'Cant. en modificadores', 'Cantidad', 'Total ($)'],
    ...productos,
  ]);
  libro.addWorksheet('Adiciones').addRows([
    ['Id. Venta', 'Creación', 'Producto', 'Categoría', 'Cantidad', 'Precio', 'Costo base', 'Costo modificadores',
      'Costo total', 'Creada por', 'Cocina', 'Cancelada', 'Cancelada por', 'Comentario', 'Motivo de cancelación',
      'Comentario de cancelación'],
    ...adiciones,
  ]);
  libro.addWorksheet('Adiciones de Modificadores').addRows([
    ['Id. Venta', 'Creación', 'Id. Adición', 'Producto', 'Grupo modificador', 'Modificador', 'Cantidad',
      'Precio', 'Costo', 'Comentario', 'Cocina', 'Creada por', 'Cancelada', 'Cancelada por'],
    ...modificadores,
  ]);
  return new Uint8Array(await libro.xlsx.writeBuffer());
}
