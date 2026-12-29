import { PaginaFicha, type Busqueda } from '../../terceros/paginas';

export default function PaginaFichaClientes({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Busqueda }) {
  return <PaginaFicha rol="cliente" params={params} searchParams={searchParams} />;
}
