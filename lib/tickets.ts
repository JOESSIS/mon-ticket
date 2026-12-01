import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore'
import { db, isFirebaseConfigured } from './firebase'

export type PassType = 'standard' | 'vip'
export type PaymentProvider = 'wave' | 'orange' | 'mtn' | 'moov'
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

const COLLECTION_NAME = 'tickets'
const LOCAL_STORAGE_KEY = 'highlight_2026_tickets_v1'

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

function getLocalTickets(): TicketRecord[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY)
    if (!raw) return []
    return JSON.parse(raw) as TicketRecord[]
  } catch {
    return []
  }
}

function saveLocalTickets(tickets: TicketRecord[]) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(tickets))
    window.dispatchEvent(new CustomEvent('local-tickets-updated'))
  } catch (e) {
    console.error('Erreur sauvegarde locale:', e)
  }
}

export async function createTicket(input: {
  reference?: string
  name: string
  phone: string
  quantities: Record<PassType, number>
  totalAmount: number
  paymentProvider: PaymentProvider
  transactionRef: string
  status?: TicketStatus
}): Promise<TicketRecord> {
  const reference = input.reference || generateTicketReference()
  const now = new Date().toISOString()
  const ticket: TicketRecord = {
    id: reference,
    reference,
    name: input.name.trim(),
    phone: input.phone.trim(),
    normalizedPhone: normalizePhone(input.phone),
    quantities: input.quantities,
    totalAmount: input.totalAmount,
    paymentProvider: input.paymentProvider,
    transactionRef: input.transactionRef.trim(),
    status: input.status || 'pending_payment',
    checkedIn: false,
    checkedInAt: null,
    createdAt: now,
  }

  // Toujours sauvegarder en local aussi pour que l'utilisateur retrouve son billet hors-ligne ou sans latence
  const local = getLocalTickets()
  saveLocalTickets([ticket, ...local.filter((t) => t.reference !== ticket.reference)])

  if (isFirebaseConfigured && db) {
    const docRef = doc(db, COLLECTION_NAME, reference)
    await setDoc(docRef, ticket)
  }

  return ticket
}

export async function findTicketsByQuery(searchQuery: string): Promise<TicketRecord[]> {
  const q = searchQuery.trim()
  if (!q) return []

  const cleanRef = q.replace(/^#/, '').toUpperCase()
  const cleanPhone = normalizePhone(q)

  if (isFirebaseConfigured && db) {
    const colRef = collection(db, COLLECTION_NAME)
    const resultsMap = new Map<string, TicketRecord>()

    // 1. Recherche par référence exacte (ex: SH26-0842)
    const refQuery = query(colRef, where('reference', '==', cleanRef))
    const refSnap = await getDocs(refQuery)
    refSnap.forEach((d) => resultsMap.set(d.id, d.data() as TicketRecord))

    // 2. Recherche par téléphone normalisé
    if (cleanPhone.length >= 6) {
      const phoneQuery = query(colRef, where('normalizedPhone', '==', cleanPhone))
      const phoneSnap = await getDocs(phoneQuery)
      phoneSnap.forEach((d) => resultsMap.set(d.id, d.data() as TicketRecord))
    }

    // 3. Recherche par référence de transaction Mobile Money
    const txQuery = query(colRef, where('transactionRef', '==', cleanRef))
    const txSnap = await getDocs(txQuery)
    txSnap.forEach((d) => resultsMap.set(d.id, d.data() as TicketRecord))

    return Array.from(resultsMap.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    )
  }

  // Fallback local si Firebase n'est pas encore configuré
  const local = getLocalTickets()
  return local.filter(
    (t) =>
      t.reference.toUpperCase() === cleanRef ||
      (cleanPhone.length >= 4 && t.normalizedPhone.includes(cleanPhone)) ||
      t.transactionRef.toUpperCase() === cleanRef ||
      t.name.toLowerCase().includes(q.toLowerCase())
  )
}

export async function updateTicketStatus(
  reference: string,
  updates: Partial<
    Pick<
      TicketRecord,
      'status' | 'checkedIn' | 'checkedInAt' | 'chargedAmount' | 'netAmount'
    >
  >
): Promise<void> {
  const cleanRef = reference.replace(/^#/, '').toUpperCase()

  const local = getLocalTickets()
  const updatedLocal = local.map((t) => (t.reference === cleanRef ? { ...t, ...updates } : t))
  saveLocalTickets(updatedLocal)

  if (isFirebaseConfigured && db) {
    const docRef = doc(db, COLLECTION_NAME, cleanRef)
    await updateDoc(docRef, updates)
  }
}

export function subscribeToAllTickets(
  onData: (tickets: TicketRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (isFirebaseConfigured && db) {
    const colRef = collection(db, COLLECTION_NAME)
    const q = query(colRef, orderBy('createdAt', 'desc'))
    return onSnapshot(
      q,
      (snapshot) => {
        const items: TicketRecord[] = []
        snapshot.forEach((d) => items.push(d.data() as TicketRecord))
        onData(items)
      },
      (err) => {
        console.error('Erreur écoute Firestore:', err)
        onError?.(err)
      }
    )
  }

  // Mode local temps réel
  const emitLocal = () => onData(getLocalTickets())
  emitLocal()
  if (typeof window !== 'undefined') {
    window.addEventListener('local-tickets-updated', emitLocal)
    return () => window.removeEventListener('local-tickets-updated', emitLocal)
  }
  return () => {}
}
