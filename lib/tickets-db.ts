import { isSupabaseConfigured, supabaseRest } from './supabase'
import {
  generateTicketReference,
  normalizePhone,
  type PassType,
  type PaymentProvider,
  type TicketRecord,
  type TicketStatus,
} from './tickets'

interface TicketRow {
  id: string
  reference: string
  name: string
  phone: string
  normalized_phone: string
  standard_qty: number
  vip_qty: number
  total_amount: number
  payment_provider: PaymentProvider
  transaction_ref: string
  status: TicketStatus
  checked_in: boolean
  checked_in_at: string | null
  charged_amount: string | null
  net_amount: string | null
  created_at: string
}

export const PASS_PRICES: Record<PassType, number> = {
  standard: 3000,
  vip: 5000,
}

function rowToTicket(row: TicketRow): TicketRecord {
  return {
    id: row.id,
    reference: row.reference,
    name: row.name,
    phone: row.phone,
    normalizedPhone: row.normalized_phone,
    quantities: {
      standard: row.standard_qty,
      vip: row.vip_qty,
    },
    totalAmount: row.total_amount,
    paymentProvider: row.payment_provider,
    transactionRef: row.transaction_ref,
    status: row.status,
    checkedIn: row.checked_in,
    checkedInAt: row.checked_in_at,
    chargedAmount: row.charged_amount ?? undefined,
    netAmount: row.net_amount ?? undefined,
    createdAt: row.created_at,
  }
}

export function computeServerTotal(quantities: Record<PassType, number>): number {
  const std = Math.max(
    0,
    Math.min(20, Math.floor(Number(quantities.standard) || 0))
  )
  const vip = Math.max(0, Math.min(20, Math.floor(Number(quantities.vip) || 0)))
  return std * PASS_PRICES.standard + vip * PASS_PRICES.vip
}

export function sanitizeQuantities(
  quantities: Partial<Record<PassType, number>>
): Record<PassType, number> {
  return {
    standard: Math.max(
      0,
      Math.min(20, Math.floor(Number(quantities.standard) || 0))
    ),
    vip: Math.max(0, Math.min(20, Math.floor(Number(quantities.vip) || 0))),
  }
}

export async function createServerTicket(input: {
  name: string
  phone: string
  quantities: Partial<Record<PassType, number>>
  paymentProvider: PaymentProvider
  transactionRef: string
}): Promise<TicketRecord> {
  const cleanQty = sanitizeQuantities(input.quantities)
  const totalAmount = computeServerTotal(cleanQty)
  if (totalAmount <= 0) {
    throw new Error('Au moins un pass doit être sélectionné.')
  }

  if (!isSupabaseConfigured) {
    throw new Error('Supabase non configuré sur le serveur.')
  }

  const reference = generateTicketReference()
  const payload = {
    id: reference,
    reference,
    name: input.name.trim().slice(0, 120),
    phone: input.phone.trim().slice(0, 25),
    normalized_phone: normalizePhone(input.phone).slice(0, 15),
    standard_qty: cleanQty.standard,
    vip_qty: cleanQty.vip,
    total_amount: totalAmount,
    payment_provider: input.paymentProvider,
    transaction_ref: input.transactionRef.trim().slice(0, 128),
    status: 'pending_payment',
    checked_in: false,
    checked_in_at: null,
  }

  const rows = await supabaseRest<TicketRow[]>('tickets', {
    method: 'POST',
    prefer: 'return=representation',
    body: payload,
  })

  if (!rows || rows.length === 0) {
    throw new Error('Impossible de créer le billet dans Supabase.')
  }

  return rowToTicket(rows[0])
}

export async function getServerTicket(
  reference: string
): Promise<TicketRecord | null> {
  if (!isSupabaseConfigured) return null
  const cleanRef = reference.replace(/^#/, '').toUpperCase()
  const rows = await supabaseRest<TicketRow[]>(
    `tickets?reference=eq.${encodeURIComponent(cleanRef)}&limit=1`
  )
  return rows && rows.length > 0 ? rowToTicket(rows[0]) : null
}

export async function findTicketsByTransactionRef(
  transactionRef: string
): Promise<TicketRecord[]> {
  if (!isSupabaseConfigured) return []
  const cleanTx = transactionRef.trim()
  if (!cleanTx) return []
  const rows = await supabaseRest<TicketRow[]>(
    `tickets?transaction_ref=eq.${encodeURIComponent(cleanTx)}&order=created_at.desc`
  )
  return (rows || []).map(rowToTicket)
}

export async function updateServerTicket(
  reference: string,
  patch: {
    status?: TicketStatus
    transactionRef?: string
    checkedIn?: boolean
    checkedInAt?: string | null
    chargedAmount?: string
    netAmount?: string
  }
): Promise<TicketRecord | null> {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase non configuré sur le serveur.')
  }

  const cleanRef = reference.replace(/^#/, '').toUpperCase()
  const existing = await getServerTicket(cleanRef)
  if (!existing) return null

  const safePatch: Record<string, unknown> = {}

  if (patch.transactionRef && existing.status !== 'confirmed') {
    safePatch.transaction_ref = patch.transactionRef.trim().slice(0, 128)
  }

  // Idempotence : un billet confirmé ne peut jamais être rétrogradé
  if (patch.status) {
    safePatch.status =
      existing.status === 'confirmed' ? 'confirmed' : patch.status
  }

  // Un check-in déjà validé ne peut jamais être réinitialisé
  if (patch.checkedIn === true) {
    safePatch.status = 'confirmed'
    safePatch.checked_in = true
    safePatch.checked_in_at =
      existing.checkedInAt || patch.checkedInAt || new Date().toISOString()
  }

  if (patch.chargedAmount !== undefined) {
    safePatch.charged_amount = String(patch.chargedAmount)
  }
  if (patch.netAmount !== undefined) {
    safePatch.net_amount = String(patch.netAmount)
  }

  if (Object.keys(safePatch).length === 0) {
    return existing
  }

  const rows = await supabaseRest<TicketRow[]>(
    `tickets?reference=eq.${encodeURIComponent(cleanRef)}`,
    {
      method: 'PATCH',
      prefer: 'return=representation',
      body: safePatch,
    }
  )

  return rows && rows.length > 0 ? rowToTicket(rows[0]) : existing
}

export async function lookupTicketsServer(
  searchQuery: string
): Promise<TicketRecord[]> {
  if (!isSupabaseConfigured) return []

  const q = searchQuery.trim()
  if (q.length < 4) return []

  const cleanRef = q.replace(/^#/, '').toUpperCase()
  const cleanPhone = normalizePhone(q)
  const resultsMap = new Map<string, TicketRecord>()

  // 1. Recherche exacte par référence (#SH26-XXXX)
  if (/^SH26-[A-Z0-9]{4,8}$/.test(cleanRef)) {
    const t = await getServerTicket(cleanRef)
    if (t) resultsMap.set(t.reference, t)
  }

  // 2. Recherche exacte par téléphone normalisé (>= 8 chiffres)
  if (cleanPhone.length >= 8) {
    const rows = await supabaseRest<TicketRow[]>(
      `tickets?normalized_phone=eq.${encodeURIComponent(cleanPhone)}&order=created_at.desc`
    )
    for (const row of rows || []) {
      resultsMap.set(row.reference, rowToTicket(row))
    }
  }

  // 3. Recherche par référence de transaction SasPay
  if (resultsMap.size === 0 && q.length >= 6) {
    const byTx = await findTicketsByTransactionRef(q)
    for (const t of byTx) {
      resultsMap.set(t.reference, t)
    }
  }

  return Array.from(resultsMap.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  )
}

export async function listAllTicketsServer(): Promise<TicketRecord[]> {
  if (!isSupabaseConfigured) return []
  const rows = await supabaseRest<TicketRow[]>(
    'tickets?select=*&order=created_at.desc'
  )
  return (rows || []).map(rowToTicket)
}

export async function pingSupabaseDatabase(): Promise<boolean> {
  if (!isSupabaseConfigured) return false
  await supabaseRest<Array<{ id: string }>>('tickets?select=id&limit=1')
  return true
}
