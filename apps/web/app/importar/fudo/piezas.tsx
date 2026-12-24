import Link from 'next/link';

export function AvisosDeSalteo({ lineas }: { lineas: string[] }) {
  return lineas.length > 0 && <div className="aviso fudo-info" role="status">{lineas.map((linea) => <p key={linea}>{linea}</p>)}</div>;
}

export function EnlaceMedios({ libroId }: { libroId: string }) {
  return <Link className="enlace" href={`/configuracion/medios-pago?libro=${encodeURIComponent(libroId)}`}>Ir a Medios de pago</Link>;
}
