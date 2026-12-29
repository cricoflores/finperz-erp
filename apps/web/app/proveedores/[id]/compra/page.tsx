import { PaginaMovimiento, type PaginaDeUno } from '../../../terceros/paginas';

export default function PaginaCompraSinPagar(props: PaginaDeUno) {
  return <PaginaMovimiento tipo="compra_sin_pagar" {...props} />;
}
