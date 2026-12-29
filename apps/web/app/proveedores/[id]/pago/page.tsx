import { PaginaMovimiento, type PaginaDeUno } from '../../../terceros/paginas';

export default function PaginaPago(props: PaginaDeUno) {
  return <PaginaMovimiento tipo="pago" {...props} />;
}
