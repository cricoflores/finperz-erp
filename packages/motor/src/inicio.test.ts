import { describe, expect, test } from 'vitest';

import {
  BLOQUES_INICIO,
  TABLERO_INICIO_BASE,
  calcularMetricasVentasInicio,
  clasificarFranjaHoraria,
  metricasVentasInicioDesdeAgregado,
  datosGuardarTableroInicio,
  mesAnteriorA,
  normalizarBloquesInicio,
  porcentajeDecimas,
  variacionDecimas,
} from './inicio';

describe('Inicio modular — lógica pura y aritmética entera (G6)', () => {
  test('mesAnteriorA calcula diciembre del año anterior desde enero', () => {
    expect(mesAnteriorA('2026-01')).toBe('2025-12');
    expect(mesAnteriorA('2026-11')).toBe('2026-10');
  });

  test('porcentajeDecimas y variacionDecimas redondean en enteros sin float', () => {
    expect(porcentajeDecimas(1n, 3n)).toBe(333);
    expect(porcentajeDecimas(2n, 3n)).toBe(667);
    expect(porcentajeDecimas(100n, 0n)).toBeNull();
    expect(variacionDecimas(112500n, 100000n)).toBe(125);
    expect(variacionDecimas(95000n, 100000n)).toBe(-50);
    expect(variacionDecimas(50000n, 0n)).toBeNull();
  });

  test('clasificarFranjaHoraria cubre las 24 horas', () => {
    expect(clasificarFranjaHoraria(7)).toBe('manana');
    expect(clasificarFranjaHoraria(11)).toBe('manana');
    expect(clasificarFranjaHoraria(12)).toBe('mediodia');
    expect(clasificarFranjaHoraria(14)).toBe('mediodia');
    expect(clasificarFranjaHoraria(15)).toBe('tarde');
    expect(clasificarFranjaHoraria(18)).toBe('tarde');
    expect(clasificarFranjaHoraria(19)).toBe('noche');
    expect(clasificarFranjaHoraria(22)).toBe('noche');
    expect(clasificarFranjaHoraria(23)).toBe('madrugada');
    expect(clasificarFranjaHoraria(2)).toBe('madrugada');
  });

  test('calcularMetricasVentasInicio agrupa pagos divididos como 1 ticket, descuenta anulaciones y calcula franjas', () => {
    const metricas = calcularMetricasVentasInicio(
      '2026-11',
      [
        // Venta V-1 con pago dividido (Efectivo + MP QR) a las 09 h: cuenta como 1 ticket de $15.000
        { fecha: '2026-11-02', importe_neto_centavos: '1000000', fudo_venta_id: 'V-1', canal: 'salon', medio_nombre: 'Efectivo', hora_venta: 9 },
        { fecha: '2026-11-02', importe_neto_centavos: '500000', fudo_venta_id: 'V-1', canal: 'salon', medio_nombre: 'Mercado Pago QR', hora_venta: 9 },
        // Venta V-2 en delivery a las 13 h: $20.000
        { fecha: '2026-11-05', importe_neto_centavos: '2000000', fudo_venta_id: 'V-2', canal: 'delivery', medio_nombre: 'PedidosYa', hora_venta: 13 },
        // Venta V-3 totalmente anulada el mismo día: neto 0, no infla tickets
        { fecha: '2026-11-05', importe_neto_centavos: '800000', fudo_venta_id: 'V-3', canal: 'salon', medio_nombre: 'Efectivo', hora_venta: 16 },
        { fecha: '2026-11-05', importe_neto_centavos: '-800000', fudo_venta_id: 'V-3', canal: 'salon', medio_nombre: 'Efectivo', hora_venta: 16 },
      ],
      [
        { fecha: '2026-10-10', importe_neto_centavos: '2500000', fudo_venta_id: 'V-0', canal: 'salon', medio_nombre: 'Efectivo', hora_venta: 10 },
      ],
    );

    expect(metricas.total_mes_centavos).toBe('3500000');
    expect(metricas.total_mes_anterior_centavos).toBe('2500000');
    expect(metricas.diferencia_centavos).toBe('1000000');
    expect(metricas.variacion_decimas).toBe(400); // +40,0 %
    expect(metricas.tickets_mes).toBe(2);
    expect(metricas.ticket_promedio_centavos).toBe('1750000'); // $17.500
    expect(metricas.tickets_mes_anterior).toBe(1);
    expect(metricas.ticket_promedio_anterior_centavos).toBe('2500000');
    expect(metricas.ticket_variacion_decimas).toBe(-300); // -30,0 %
    expect(metricas.por_dia).toHaveLength(30);
    expect(metricas.mejor_dia).toEqual({ dia: 5, fecha: '2026-11-05', importe_centavos: '2000000' });
    expect(metricas.por_canal).toEqual([
      { clave: 'delivery', nombre: 'Delivery y apps', importe_centavos: '2000000', porcentaje_decimas: 571 },
      { clave: 'salon', nombre: 'Salón', importe_centavos: '1500000', porcentaje_decimas: 429 },
    ]);
    expect(metricas.por_medio_pago.map((m) => [m.nombre, m.importe_centavos])).toEqual([
      ['PedidosYa', '2000000'],
      ['Efectivo', '1000000'],
      ['Mercado Pago QR', '500000'],
    ]);
    expect(metricas.tiene_horarios).toBe(true);
    expect(metricas.por_franja.map((f) => [f.clave, f.importe_centavos, f.tickets])).toEqual([
      ['manana', '1500000', 1],
      ['mediodia', '2000000', 1],
      ['tarde', '0', 0],
      ['noche', '0', 0],
    ]);
  });

  test('metricasVentasInicioDesdeAgregado conserva tickets, canal, medio, días y franjas desde el resumen SQL', () => {
    const metricas = metricasVentasInicioDesdeAgregado(
      '2026-11',
      {
        mes: { total_centavos: '160000', tickets: 2, total_tickets_positivos_centavos: '180000' },
        anterior: { total_centavos: '100000', tickets: 1, total_tickets_positivos_centavos: '100000' },
        dias: [{ dia: 2, importe_centavos: '150000' }, { dia: 5, importe_centavos: '10000' }],
        medios: [
          { medio_pago_id: 'm-1', importe_centavos: '150000', orden: '2026-11-02|a' },
          { medio_pago_id: null, importe_centavos: '10000', orden: '2026-11-05|b' },
        ],
        franjas: [
          { clave: 'manana', importe_centavos: '150000', tickets: 1 },
          { clave: 'madrugada', importe_centavos: '0', tickets: 0 },
        ],
        tiene_horarios: true,
      },
      [{ id: 'm-1', nombre: 'Efectivo', canal: 'salon' }],
    );

    expect(metricas.total_mes_centavos).toBe('160000');
    expect(metricas.tickets_mes).toBe(2);
    expect(metricas.ticket_promedio_centavos).toBe('90000'); // 180000 / 2 tickets positivos, no 160000 / 2
    expect(metricas.variacion_decimas).toBe(600);
    expect(metricas.ticket_variacion_decimas).toBe(-100);
    expect(metricas.mejor_dia).toEqual({ dia: 2, fecha: '2026-11-02', importe_centavos: '150000' });
    expect(metricas.por_canal.map((c) => [c.clave, c.importe_centavos, c.porcentaje_decimas])).toEqual([
      ['salon', '150000', 938], ['sin_asignar', '10000', 63],
    ]);
    expect(metricas.por_medio_pago.map((m) => [m.nombre, m.importe_centavos])).toEqual([
      ['Efectivo', '150000'], ['Sin medio', '10000'],
    ]);
    expect(metricas.por_franja.map((f) => [f.clave, f.tickets, f.porcentaje_decimas])).toEqual([
      ['manana', 1, 1000], ['mediodia', 0, 0], ['tarde', 0, 0], ['noche', 0, 0],
    ]);
  });

  test('validación de bloques rechaza duplicados, desconocidos y ancho 2 en KPI', () => {
    const libroId = '00000000-0000-4000-8000-000000000001';
    expect(datosGuardarTableroInicio.safeParse({ libro_id: libroId, bloques: [...TABLERO_INICIO_BASE] }).success).toBe(true);
    expect(datosGuardarTableroInicio.safeParse({ libro_id: libroId, bloques: [] }).success).toBe(true);
    expect(datosGuardarTableroInicio.safeParse({ libro_id: libroId, restablecer: true }).success).toBe(true);
    expect(datosGuardarTableroInicio.safeParse({
      libro_id: libroId,
      bloques: [{ id: 'k_ventas', ancho: 2 }],
    }).success).toBe(false);
    expect(datosGuardarTableroInicio.safeParse({
      libro_id: libroId,
      bloques: [{ id: 't_canal', ancho: 1 }, { id: 't_canal', ancho: 2 }],
    }).success).toBe(false);
    expect(datosGuardarTableroInicio.safeParse({
      libro_id: libroId,
      bloques: [{ id: 'inventado', ancho: 1 }],
    }).success).toBe(false);
    expect(normalizarBloquesInicio(null)).toHaveLength(BLOQUES_INICIO.length);
  });
});
