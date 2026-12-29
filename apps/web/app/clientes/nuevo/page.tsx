import { PaginaAlta, type Busqueda } from '../../terceros/paginas';

export default function PaginaNuevoCliente({ searchParams }: { searchParams: Busqueda }) {
  return <PaginaAlta rol="cliente" searchParams={searchParams} />;
}
