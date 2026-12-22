// Consulta de derechos para el PORTAL público.
// Se conecta a salud-db con el usuario validador_web, que SOLO puede ejecutar
// publico.fn_validar_derechos(documento): no ve tablas ni puede listar afiliados.
//
// .env:  SALUD_VALIDADOR_URL=postgres://validador_web:CLAVE@localhost:5433/salud   (local)
//        SALUD_VALIDADOR_URL=postgres://validador_web:CLAVE@salud-db:5432/salud    (VPS)
import pg from 'pg';

declare global {
  interface ImportMetaEnv { readonly SALUD_VALIDADOR_URL?: string }
  namespace NodeJS { interface ProcessEnv { SALUD_VALIDADOR_URL?: string } }
}

// En Docker llega por process.env; en local (npm run dev) por import.meta.env (debe escribirse literal)
const URL_BD: string | undefined = process.env.SALUD_VALIDADOR_URL ?? import.meta.env.SALUD_VALIDADOR_URL;

const g = globalThis as unknown as { __validadorPool?: pg.Pool };
const pool: pg.Pool =
  g.__validadorPool ??
  (g.__validadorPool = new pg.Pool({
    connectionString: URL_BD,
    max: 5,                         // 3 portales x 5 = 15 (el usuario permite 20)
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'portal-validador',
  }));

/** Lo que ve el usuario del portal (datos mínimos, nombre parcialmente oculto). */
export interface ResultadoDerechos {
  tipoDocumento: string;
  numeroDocumento: string;
  nombre: string;
  convenio: string;
  tipoAfiliado: string | null;
  parentesco: string | null;
  plan: string | null;
  sitioAtencion: string | null;
  vigenteHasta: string | null;
  estado: string;
  tieneDerechos: boolean;
  mensaje: string;
  consultadoEn: string;
}

export const TIPOS_DOCUMENTO = ['CC', 'TI', 'RC', 'CE', 'PA', 'PT'] as const;
export type TipoDocumento = (typeof TIPOS_DOCUMENTO)[number];

/** Limpia el documento: solo letras y números, 3 a 20 caracteres. Devuelve null si no es válido. */
export function limpiarDocumento(v: unknown): string | null {
  const s = String(v ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  return s.length >= 3 && s.length <= 20 ? s : null;
}

export async function validarDerechos(documento: string, tipo?: TipoDocumento | null): Promise<ResultadoDerechos[]> {
  if (!URL_BD) throw new Error('Falta SALUD_VALIDADOR_URL en el .env del portal');
  const r = await pool.query<ResultadoDerechos>(
    `SELECT tipo_documento   AS "tipoDocumento",
            numero_documento AS "numeroDocumento",
            nombre, convenio,
            tipo_afiliado    AS "tipoAfiliado",
            parentesco, plan,
            sitio_atencion   AS "sitioAtencion",
            to_char(fecha_expiracion, 'YYYY-MM-DD') AS "vigenteHasta",
            estado_afiliacion AS estado,
            tiene_derechos   AS "tieneDerechos",
            mensaje,
            to_char(consultado_en AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') AS "consultadoEn"
       FROM publico.fn_validar_derechos($1, $2)`,
    [documento, tipo ?? null]);
  return r.rows;
}
