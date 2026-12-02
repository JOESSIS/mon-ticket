const SUPABASE_URL = (
  process.env.SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  ''
)
  .trim()
  .replace(/\/$/, '')

const SUPABASE_SERVICE_KEY = (
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SECRET_KEY ||
  ''
).trim()

export const isSupabaseConfigured = Boolean(
  SUPABASE_URL &&
    SUPABASE_SERVICE_KEY &&
    !SUPABASE_URL.includes('votre-projet') &&
    !SUPABASE_SERVICE_KEY.startsWith('VOTRE_')
)

export function getSupabaseHeaders(extra?: Record<string, string>): HeadersInit {
  if (!isSupabaseConfigured) {
    throw new Error(
      'Supabase non configuré (SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY manquant).'
    )
  }

  const headers: Record<string, string> = {
    apikey: SUPABASE_SERVICE_KEY,
    'Content-Type': 'application/json',
    ...extra,
  }

  // Les clés JWT service_role (eyJ...) nécessitent aussi Authorization: Bearer
  if (!SUPABASE_SERVICE_KEY.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${SUPABASE_SERVICE_KEY}`
  }

  return headers
}

export async function supabaseRest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'HEAD'
    body?: unknown
    prefer?: string
  } = {}
): Promise<T> {
  if (!isSupabaseConfigured) {
    throw new Error(
      'Supabase non configuré (SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY manquant).'
    )
  }

  const extraHeaders: Record<string, string> = {}
  if (options.prefer) {
    extraHeaders.Prefer = options.prefer
  }

  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: options.method || 'GET',
    headers: getSupabaseHeaders(extraHeaders),
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: 'no-store',
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`Supabase REST error (${res.status}): ${errText}`)
  }

  if (options.method === 'HEAD' || res.status === 204) {
    return undefined as T
  }

  const text = await res.text()
  if (!text) return undefined as T
  return JSON.parse(text) as T
}
