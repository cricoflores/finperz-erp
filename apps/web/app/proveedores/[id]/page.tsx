import { PaginaFicha, type Busqueda } from '../../terceros/paginas';

export default function PaginaFichaProveedores({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Busqueda }) {
  return <PaginaFicha rol="proveedor" params={params} searchParams={searchParams} />;
}
