export type PassType = 'standard' | 'vip'
export type PaymentProvider =
  | 'saspay'
  | 'wave'
  | 'orange'
  | 'mtn'
  | 'moov'
  | 'djamo'
export type TicketStatus = 'pending_payment' | 'confirmed' | 'cancelled'

export interface TicketRecord {
  id: string
  reference: string
  name: string
  phone: string
  normalizedPhone: string
  quantities: Record<PassType, number>
  totalAmount: number
  chargedAmount?: string
  netAmount?: string
  paymentProvider: PaymentProvider
  transactionRef: string
  status: TicketStatus
  checkedIn: boolean
  checkedInAt?: string | null
  createdAt: string
}

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '')
  if (digits.startsWith('225') && digits.length > 10) {
    return digits.slice(3)
  }
  return digits
}

export function generateTicketReference(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let suffix = ''
  for (let i = 0; i < 4; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return `SH26-${suffix}`
}
