// Registro interno del servidor MCP: solo motivo, estado e identificadores. Nunca la credencial ni el contenido.
export type EventoMcp = Readonly<{
  evento: 'credencial_invalida' | 'origen_bloqueado' | 'demasiadas_solicitudes' | 'demasiado_grande' | 'rechazo_herramienta';
  motivo?: string;
  estado: number;
  agente_id?: string;
  sujeto_id?: string;
  herramienta?: string;
}>;

export function registrarEventoMcp(evento: EventoMcp) {
  const { evento: tipo, motivo, estado, agente_id, sujeto_id, herramienta } = evento;
  console.warn(JSON.stringify({ registro: 'mcp', evento: tipo, motivo, estado, agente_id, sujeto_id, herramienta }));
}
