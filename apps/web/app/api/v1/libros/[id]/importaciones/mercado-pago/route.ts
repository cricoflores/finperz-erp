import { NextResponse } from 'next/server';

// Criterio 6 (#86): importar_creditos_mp queda oculta en R1 (responde 404); el código del motor queda para R2.
export async function POST() {
  return NextResponse.json(
    { error: 'La importación de créditos de Mercado Pago está deshabilitada por ahora.' },
    { status: 404 },
  );
}
