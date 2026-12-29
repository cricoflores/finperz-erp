import { PaginaMovimiento, type PaginaDeUno } from '../../../terceros/paginas';

export default function PaginaCobro(props: PaginaDeUno) {
  return <PaginaMovimiento tipo="cobro" {...props} />;
}
