import { PaginaAlta, type Busqueda } from '../../terceros/paginas';

export default function PaginaNuevoProveedor({ searchParams }: { searchParams: Busqueda }) {
  return <PaginaAlta rol="proveedor" searchParams={searchParams} />;
}
