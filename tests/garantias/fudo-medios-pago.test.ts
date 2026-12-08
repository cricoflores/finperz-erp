// R1-A (#85): medios de pago por negocio e importador determinista de Fudo.
// Garantías G3, G4, G5, G6, G8 y criterio R1.7, con sus controles negativos.
// Todos los datos son inventados ("Café Ejemplo").
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as aprobar } from '../../apps/web/app/api/v1/cierres/[id]/route';
import { POST as finanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as negocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { POST as vos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { GET as listarAsientos } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { GET as listarCuentas } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { PUT as fijarArranque } from '../../apps/web/app/api/v1/libros/[id]/fecha-arranque/route';
import { POST as importarFudoRuta } from '../../apps/web/app/api/v1/libros/[id]/importaciones/fudo/route';
import { PUT as guardarMapa } from '../../apps/web/app/api/v1/libros/[id]/mapa/route';
import { GET as listarMedios, PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { GET as pendientesCierre } from '../../apps/web/app/api/v1/libros/[id]/periodos/[mes]/pendientes/route';
import { POST as preparar } from '../../apps/web/app/api/v1/libros/[id]/periodos/route';
import { GET as bandeja } from '../../apps/web/app/api/v1/libros/[id]/propuestas/route';
import { PUT as guardarEstructura } from '../../apps/web/app/api/v1/sujetos/[id]/estructura/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { PATCH as cambiarPermisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import {
  fudoGastosEjemplo,
  fudoMovimientosCajaEjemplo,
  fudoVentasConMedioNuevo,
  fudoVentasConMesCerrado,
  fudoVentasInicial,
  fudoVentasSoloMesCerrado,
} from '../../fixtures/fudo-ejemplo';
import { type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

let dueno: Sesion;
let contador: Sesion;
let tercero: Sesion;
let sujetoId: string;
let libroId: string;
let archivoVentasInicial: Uint8Array;
const cuentas = new Map<string, string>();
const cuenta = (codigo: string): string => {
  const id = cuentas.get(codigo);
  if (!id) throw new Error(`No está la cuenta ${codigo}.`);
  return id;
};

function aBase64(bytes: Uint8Array) {
  return Buffer.from(bytes).toString('base64');
}

function subirFudo(
  sesion: Sesion,
  formato: 'fudo_ventas' | 'fudo_gastos' | 'fudo_movimientos_caja',
  nombre_archivo: string,
  bytes: Uint8Array,
  clave = randomUUID(),
) {
  return importarFudoRuta(solicitud(sesion.token, `/libros/${libroId}/importaciones/fudo`, 'POST', {
    formato,
    nombre_archivo,
    contenido_base64: aBase64(bytes),
  }, clave), contexto(libroId));
}

function guardarMedio(
  sesion: Sesion,
  datos: { nombre: string; tipo_destino: 'cuenta' | 'cuenta_corriente_clientes'; cuenta_id?: string | null; canal: 'salon' | 'delivery' },
  clave = randomUUID(),
) {
  return configurarMedio(solicitud(sesion.token, `/libros/${libroId}/medios-pago`, 'PUT', datos, clave), contexto(libroId));
}

beforeAll(async () => {
  await prepararMotor();
  const correo = (rol: string) => `r1a-${rol}-${randomUUID()}@example.com`;
  const correoContador = correo('contador');
  dueno = await entrar(correo('dueno'), true);
  contador = await entrar(correoContador, true);
  tercero = await entrar(correo('tercero'), true);

  await conEstado(vos(solicitud(dueno.token, '/cuestionario/vos', 'POST', { nombre: 'Titular Ejemplo' })), 200);
  await conEstado(finanzas(solicitud(dueno.token, '/cuestionario/finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [],
  })), 200);
  const alta = await conEstado(negocio(solicitud(dueno.token, '/cuestionario/negocio', 'POST', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  })), 200);
  sujetoId = alta.sujeto_id;
  libroId = alta.libro_id;

  await conEstado(guardarEstructura(solicitud(dueno.token, `/sujetos/${sujetoId}/estructura`, 'PUT', {
    estructura: {
      locales: { cantidad: 1, detalle: [] },
      punto_venta: 'fudo',
      quiere_probar_punto_venta: false,
      bancos: ['Banco Norte Ejemplo'],
      billeteras: ['Mercado Pago'],
      tarjetas: [],
      cobros: ['efectivo', 'mercado_pago_qr', 'mercado_pago_point'],
      ecommerce: [],
      delivery: ['mercado_pago_delivery', 'pedidosya', 'rappi', 'uber_eats'],
    },
  }), contexto(sujetoId)), 200);

  await conEstado(guardarMapa(solicitud(dueno.token, `/libros/${libroId}/mapa`, 'PUT', {}), contexto(libroId)), 200);
  await conEstado(fijarArranque(solicitud(dueno.token, `/libros/${libroId}/fecha-arranque`, 'PUT', {
    fecha_arranque: '2026-10-01',
  }), contexto(libroId)), 200);

  const plan = await conEstado(listarCuentas(solicitud(dueno.token, `/libros/${libroId}/cuentas`), contexto(libroId)), 200);
  for (const item of plan as { codigo: string; id: string }[]) cuentas.set(item.codigo, item.id);

  const { id: invitacionId } = await conEstado(invitar(solicitud(dueno.token, `/sujetos/${sujetoId}/invitaciones`, 'POST', {
    correo: correoContador,
  }), contexto(sujetoId)), 201);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: invitacionId })), 201);
});

afterAll(liberarMotor);

test('1 · Primera importación de Fudo Ventas detecta medios, omite canceladas, conserva pagos divididos y deja el cierre en Esperando', async () => {
  archivoVentasInicial = await fudoVentasInicial();
  const res = await conEstado(subirFudo(dueno, 'fudo_ventas', 'ventas-noviembre-ejemplo.xlsx', archivoVentasInicial), 201);

  expect(res.repetida).toBe(false);
  expect(res.propuestas).toBe(7); // 8 filas en Pagos menos 1 venta cancelada en Adiciones
  expect(res.ventas_canceladas_omitidas).toBe(1);
  expect(res.pagos_divididos).toBe(1);
  expect(res.total_propinas_centavos).toBe('100000');
  expect(res.medios_nuevos).toHaveLength(7);

  // G8: propuestas en bandeja, ningún asiento en el mayor.
  const asientos = await conEstado(listarAsientos(solicitud(dueno.token, `/libros/${libroId}/asientos`), contexto(libroId)), 200);
  expect(asientos).toHaveLength(0);

  const medios = await conEstado(listarMedios(solicitud(dueno.token, `/libros/${libroId}/medios-pago`), contexto(libroId)), 200);
  expect(medios).toHaveLength(7);
  expect(medios.every((m: { estado: string }) => m.estado === 'pendiente')).toBe(true);

  const cierre = await conEstado(pendientesCierre(
    solicitud(dueno.token, `/libros/${libroId}/periodos/2026-11/pendientes`),
    { params: Promise.resolve({ id: libroId, mes: '2026-11' }) },
  ), 200);
  expect(cierre.faltantes).toContain('medios_pago_sin_asignar');
  expect(cierre.control_medios_pago).toBe('esperando');
  expect(cierre.medios_pago_pendientes).toHaveLength(7);
});

test('2 · Asignar destino y canal en Medios de pago (ejemplo completo) destraba el control del cierre', async () => {
  const asignaciones: { nombre: string; tipo_destino: 'cuenta' | 'cuenta_corriente_clientes'; cuenta_id?: string | null; canal: 'salon' | 'delivery' }[] = [
    { nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01'), canal: 'salon' },
    { nombre: 'Mercado Pago QR', tipo_destino: 'cuenta', cuenta_id: cuenta('1.2.02'), canal: 'salon' },
    { nombre: 'MP Delivery', tipo_destino: 'cuenta', cuenta_id: cuenta('1.2.05.01'), canal: 'delivery' },
    { nombre: 'PedidosYa', tipo_destino: 'cuenta', cuenta_id: cuenta('1.2.05.02'), canal: 'delivery' },
    { nombre: 'Rappi', tipo_destino: 'cuenta', cuenta_id: cuenta('1.2.05.03'), canal: 'delivery' },
    { nombre: 'Uber Eats', tipo_destino: 'cuenta', cuenta_id: cuenta('1.2.05.04'), canal: 'delivery' },
    { nombre: 'Cuenta corriente', tipo_destino: 'cuenta_corriente_clientes', cuenta_id: null, canal: 'salon' },
  ];

  for (const item of asignaciones) {
    const guardado = await conEstado(guardarMedio(dueno, item), 200);
    expect(guardado.estado).toBe('asignado');
  }

  const medios = await conEstado(listarMedios(solicitud(dueno.token, `/libros/${libroId}/medios-pago`), contexto(libroId)), 200);
  expect(medios.every((m: { estado: string }) => m.estado === 'asignado')).toBe(true);

  const cierre = await conEstado(pendientesCierre(
    solicitud(dueno.token, `/libros/${libroId}/periodos/2026-11/pendientes`),
    { params: Promise.resolve({ id: libroId, mes: '2026-11' }) },
  ), 200);
  expect(cierre.faltantes).not.toContain('medios_pago_sin_asignar');
  expect(cierre.control_medios_pago).toBeUndefined();
});

test('3 · G4: importar dos veces el mismo archivo de Fudo no duplica nada y reusar clave con otro archivo da 409', async () => {
  const antes = await conEstado(bandeja(solicitud(dueno.token, `/libros/${libroId}/propuestas`), contexto(libroId)), 200);

  const clave1 = randomUUID();
  const repetida = await conEstado(subirFudo(dueno, 'fudo_ventas', 'ventas-noviembre-ejemplo.xlsx', archivoVentasInicial, clave1), 201);
  expect(repetida.repetida).toBe(true);
  expect(repetida.aviso).toMatch(/ya se importó/i);

  const despues = await conEstado(bandeja(solicitud(dueno.token, `/libros/${libroId}/propuestas`), contexto(libroId)), 200);
  expect(despues).toHaveLength(antes.length);

  // Reusar la misma clave de idempotencia con otro archivo → conflicto 409.
  const otroArchivo = await fudoVentasConMedioNuevo();
  await conEstado(subirFudo(dueno, 'fudo_ventas', 'otro.xlsx', otroArchivo, clave1), 409);
});

test('4 · Medio nuevo en una importación posterior queda en la bandeja y vuelve el cierre a Esperando', async () => {
  const bytes = await fudoVentasConMedioNuevo();
  const res = await conEstado(subirFudo(dueno, 'fudo_ventas', 'ventas-medio-nuevo.xlsx', bytes), 201);

  expect(res.repetida).toBe(false);
  expect(res.propuestas).toBe(2);
  expect(res.clasificadas).toBe(1); // Efectivo ya estaba asignado; Billetera Nueva Ejemplo no
  expect(res.medios_nuevos).toEqual(['Billetera Nueva Ejemplo']);
  expect(res.medios_pendientes).toEqual(['Billetera Nueva Ejemplo']);

  const cierre = await conEstado(pendientesCierre(
    solicitud(dueno.token, `/libros/${libroId}/periodos/2026-11/pendientes`),
    { params: Promise.resolve({ id: libroId, mes: '2026-11' }) },
  ), 200);
  expect(cierre.faltantes).toContain('medios_pago_sin_asignar');
  expect(cierre.control_medios_pago).toBe('esperando');
  expect(cierre.medios_pago_pendientes).toEqual(['Billetera Nueva Ejemplo']);

  // Asignamos el medio nuevo y el control vuelve a quedar destrabado.
  await conEstado(guardarMedio(dueno, {
    nombre: 'Billetera Nueva Ejemplo', tipo_destino: 'cuenta', cuenta_id: cuenta('1.2.02'), canal: 'salon',
  }), 200);
});

test('5 · Importa Gastos y Movimientos de caja de Fudo sin generar asientos directos', async () => {
  const gastos = await conEstado(
    subirFudo(dueno, 'fudo_gastos', 'gastos-noviembre.xlsx', await fudoGastosEjemplo()),
    201,
  );
  expect(gastos.propuestas).toBe(2);
  expect(gastos.repetida).toBe(false);

  const caja = await conEstado(
    subirFudo(dueno, 'fudo_movimientos_caja', 'movimientos-caja-noviembre.xlsx', await fudoMovimientosCajaEjemplo()),
    201,
  );
  expect(caja.propuestas).toBe(2);
  expect(caja.repetida).toBe(false);

  const asientos = await conEstado(listarAsientos(solicitud(dueno.token, `/libros/${libroId}/asientos`), contexto(libroId)), 200);
  expect(asientos).toHaveLength(0);
});

test('6 · R1.7: un archivo con días de octubre cerrado y noviembre abierto rechaza octubre y registra noviembre', async () => {
  const { id: cierreOctubre } = await conEstado(preparar(
    solicitud(dueno.token, `/libros/${libroId}/periodos`, 'POST', { mes: '2026-10', resultado_control: 'ok' }),
    contexto(libroId),
  ), 201);
  await conEstado(aprobar(
    solicitud(dueno.token, `/cierres/${cierreOctubre}`, 'POST', {
      segundo_factor: dueno.segundoFactor(),
    }),
    contexto(cierreOctubre),
  ), 200);

  const res = await conEstado(
    subirFudo(dueno, 'fudo_ventas', 'ventas-oct-nov.xlsx', await fudoVentasConMesCerrado()),
    201,
  );
  expect(res.propuestas).toBe(1); // Solo el 06/11/2026
  expect(res.dias_rechazados).toEqual([
    { fecha: '2026-10-30', renglones: 1, motivo: 'Período cerrado (10/2026)' },
    { fecha: '2026-10-31', renglones: 1, motivo: 'Período cerrado (10/2026)' },
  ]);

  // Archivo con TODOS los días en octubre cerrado: no registra nada y avisa.
  const soloCerrado = await conEstado(
    subirFudo(dueno, 'fudo_ventas', 'ventas-solo-oct.xlsx', await fudoVentasSoloMesCerrado()),
    201,
  );
  expect(soloCerrado.id).toBeNull();
  expect(soloCerrado.propuestas).toBe(0);
  expect(soloCerrado.dias_rechazados).toEqual([
    { fecha: '2026-10-28', renglones: 1, motivo: 'Período cerrado (10/2026)' },
  ]);
  expect(soloCerrado.aviso).toMatch(/períodos cerrados/i);
});

test('7 · G5: otro negocio no ve ni edita medios de pago; contador sin permiso solo lee', async () => {
  await conEstado(listarMedios(solicitud(tercero.token, `/libros/${libroId}/medios-pago`), contexto(libroId)), 404);
  await conEstado(guardarMedio(tercero, {
    nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01'), canal: 'salon',
  }), 404);
  await conEstado(subirFudo(tercero, 'fudo_gastos', 'ajeno.xlsx', await fudoGastosEjemplo()), 404);

  // Contador solo con 'ver' puede leer medios, no editar ni importar.
  await conEstado(cambiarPermisos(solicitud(dueno.token, `/sujetos/${sujetoId}/permisos`, 'PATCH', {
    usuario_id: contador.id, permisos: ['ver'],
  }), contexto(sujetoId)), 200);

  await conEstado(listarMedios(solicitud(contador.token, `/libros/${libroId}/medios-pago`), contexto(libroId)), 200);
  await conEstado(guardarMedio(contador, {
    nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01'), canal: 'salon',
  }), 403);
  await conEstado(subirFudo(contador, 'fudo_gastos', 'contador.xlsx', await fudoGastosEjemplo()), 403);
});

test('8 · Controles negativos: sacar RLS en medios_pago o la huella única rompe las protecciones', async () => {
  const verificarAislamiento = async (tx: TransaccionPrueba) => {
    await tx`savepoint como_tercero`;
    try {
      await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'api' });
      const filas = await tx`select id from public.medios_pago where libro_id = ${libroId}`;
      expect(filas).toHaveLength(0);
    } finally {
      await tx`rollback to savepoint como_tercero`;
    }
  };

  await enTransaccionDePrueba(async (tx) => {
    await verificarAislamiento(tx);
    // Control negativo G5: desactivar RLS en medios_pago tiene que hacer fallar el aislamiento.
    await tx`alter table public.medios_pago disable row level security`;
    await expect(verificarAislamiento(tx)).rejects.toThrow();
  });

  await enTransaccionDePrueba(async (tx) => {
    const [{ huella, formato, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal }] =
      await tx`select huella, formato, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal
        from public.importaciones where libro_id = ${libroId} and formato = 'fudo_ventas' limit 1`;

    const intentarDuplicar = () => tx`
      insert into public.importaciones
        (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${libroId}, ${formato}, ${huella}, ${nombre_archivo}, ${cuenta_origen_id}, ${filas}, ${importado_por}, ${actor_tipo}, ${canal})`;

    // Con la restricción activa, duplicar falla.
    await tx`savepoint antes_duplicado`;
    await expect(intentarDuplicar()).rejects.toThrow();
    await tx`rollback to savepoint antes_duplicado`;

    // Control negativo G4: quitar la restricción única permite el duplicado (demuestra que la prueba detecta su ausencia).
    await tx`alter table public.importaciones drop constraint importaciones_huella_unica`;
    await expect(intentarDuplicar()).resolves.toBeDefined();
  });
});
