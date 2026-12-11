'use server';

import { redirect } from 'next/navigation';

export async function elegirMayor(campos: FormData) {
  const params = new URLSearchParams();
  const libro = String(campos.get('libro') ?? '').trim();
  const cuenta = String(campos.get('cuenta') ?? '').trim();
  const mes = String(campos.get('mes') ?? '').trim();
  if (libro) params.set('libro', libro);
  if (cuenta) params.set('cuenta', cuenta);
  if (mes) params.set('mes', mes);
  redirect(`/mayor?${params.toString()}`);
}
