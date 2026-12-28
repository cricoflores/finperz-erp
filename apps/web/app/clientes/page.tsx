import { PaginaLista, type Busqueda } from '../terceros/paginas';

export default function PaginaClientes({ searchParams }: { searchParams: Busqueda }) {
  return <PaginaLista rol="cliente" searchParams={searchParams} />;
}
