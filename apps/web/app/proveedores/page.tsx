import { PaginaLista, type Busqueda } from '../terceros/paginas';

export default function PaginaProveedores({ searchParams }: { searchParams: Busqueda }) {
  return <PaginaLista rol="proveedor" searchParams={searchParams} />;
}
