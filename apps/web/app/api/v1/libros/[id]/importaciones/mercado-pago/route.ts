import { NextResponse } from 'next/server';

// Criterio 6 (#86): importar_creditos_mp responde 404 por ahora.
export async function POST() {
  return NextResponse.json(
    { error: 'La importación de créditos de Mercado Pago está deshabilitada por ahora.' },
    { status: 404 },
  );
}
