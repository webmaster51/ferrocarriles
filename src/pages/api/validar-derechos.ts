// POST /api/validar-derechos   { documento: "41468086", tipoDocumento?: "CC" }
// Endpoint público del portal. Protecciones:
//  - Solo acepta llamadas desde el propio portal (cabecera Origin)
//  - Límite de consultas por IP
//  - Campo trampa "web" contra robots
//  - No guarda ni registra el documento consultado
export const prerender = false;
import type { APIRoute } from 'astro';
import { validarDerechos, limpiarDocumento, TIPOS_DOCUMENTO, type TipoDocumento } from '@/server/validadorDerechos';

const LIMITE_POR_MINUTO = 10;
const LIMITE_POR_HORA = 60;
const consultas = new Map<string, number[]>();

function ipDe(request: Request, clientAddress: () => string): string {
  // Nginx Proxy Manager pone la IP real del visitante en X-Real-IP. En X-Forwarded-For
  // el visitante puede inventar los primeros valores; el confiable es el ÚLTIMO (lo agrega el proxy).
  const real = request.headers.get('x-real-ip')?.trim();
  if (real) return real;
  const fwd = request.headers.get('x-forwarded-for')?.split(',').map((x) => x.trim()).filter(Boolean);
  const ultimo = fwd?.[fwd.length - 1];
  if (ultimo) return ultimo;
  try { return clientAddress(); } catch { return 'desconocida'; }
}

/** Devuelve los segundos a esperar si la IP superó el límite, o 0 si puede consultar. */
function limite(ip: string): number {
  const ahora = Date.now();
  const lista = (consultas.get(ip) ?? []).filter((t) => ahora - t < 3_600_000);
  const ultimoMinuto = lista.filter((t) => ahora - t < 60_000);
  if (ultimoMinuto.length >= LIMITE_POR_MINUTO) return Math.ceil((60_000 - (ahora - (ultimoMinuto[0] ?? ahora))) / 1000);
  if (lista.length >= LIMITE_POR_HORA) return Math.ceil((3_600_000 - (ahora - (lista[0] ?? ahora))) / 1000);
  lista.push(ahora);
  consultas.set(ip, lista);
  if (consultas.size > 10_000) {                       // limpieza para no crecer sin control
    for (const [k, v] of consultas) if (!v.some((t) => ahora - t < 3_600_000)) consultas.delete(k);
  }
  return 0;
}

const responder = (data: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
      ...extra,
    },
  });

export const POST: APIRoute = async ({ request, clientAddress }) => {
  // 1) Solo desde el mismo sitio (evita que otras páginas usen el servicio)
  //    Detrás de Nginx Proxy Manager el host público llega en Host / X-Forwarded-Host.
  const origen = request.headers.get('origin');
  if (origen) {
    const hostPublico = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? new URL(request.url).host;
    let hostOrigen = '';
    try { hostOrigen = new URL(origen).host; } catch { /* origen inválido */ }
    if (hostOrigen !== hostPublico) return responder({ error: 'Origen no permitido' }, 403);
  }

  // 2) Límite por IP
  const espera = limite(ipDe(request, () => clientAddress));
  if (espera > 0) {
    return responder({ error: `Hiciste muchas consultas seguidas. Intenta de nuevo en ${espera} segundos.` }, 429,
      { 'Retry-After': String(espera) });
  }

  // 3) Datos
  let body: Record<string, unknown>;
  try {
    const tipo = request.headers.get('content-type') ?? '';
    body = tipo.includes('application/json')
      ? await request.json() as Record<string, unknown>
      : Object.fromEntries(await request.formData());
  } catch {
    return responder({ error: 'Solicitud inválida' }, 400);
  }

  // Campo trampa: las personas no lo ven; si viene lleno es un robot. Se responde como "no encontrado".
  if (String(body['web'] ?? '').trim() !== '') return responder({ encontrado: false, resultados: [] });

  const documento = limpiarDocumento(body['documento']);
  if (!documento) return responder({ error: 'Escribe un número de documento válido (solo números, mínimo 3).' }, 400);
  const t = String(body['tipoDocumento'] ?? '').toUpperCase();
  const tipoDocumento: TipoDocumento | null = (TIPOS_DOCUMENTO as readonly string[]).includes(t) ? t as TipoDocumento : null;

  // 4) Consulta
  try {
    const resultados = await validarDerechos(documento, tipoDocumento);
    return responder({ encontrado: resultados.length > 0, resultados });
  } catch (e) {
    console.error('[validar-derechos] error de consulta:', (e as Error).message);   // sin el documento
    return responder({ error: 'El servicio de validación no está disponible en este momento. Intenta más tarde.' }, 503);
  }
};

// Cualquier otro método no está permitido
export const ALL: APIRoute = () => responder({ error: 'Método no permitido' }, 405, { Allow: 'POST' });
