'use server';

import { redirect } from 'next/navigation';

export async function elegirMesResultado(campos: FormData) {
  const params = new URLSearchParams();
  const libro = String(campos.get('libro') ?? '').trim();
  const mes = String(campos.get('mes') ?? '').trim();
  if (libro) params.set('libro', libro);
  if (mes) params.set('mes', mes);
  redirect(`/resultado?${params.toString()}`);
}
