import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'
import { db, isFirebaseConfigured } from './firebase'
import {
  generateTicketReference,
  normalizePhone,
  type PassType,
  type PaymentProvider,
  type TicketRecord,
  type TicketStatus,
} from './tickets'

const COLLECTION_NAME = 'tickets'

export const PASS_PRICES: Record<PassType, number> = {
  standard: 3000,
  vip: 5000,
}

export function computeServerTotal(quantities: Record<PassType, number>): number {
  const std = Math.max(0, Math.min(20, Math.floor(Number(quantities.standard) || 0)))
  const vip = Math.max(0, Math.min(20, Math.floor(Number(quantities.vip) || 0)))
  return std * PASS_PRICES.standard + vip * PASS_PRICES.vip
}

export function sanitizeQuantities(
  quantities: Partial<Record<PassType, number>>
): Record<PassType, number> {
  return {
    standard: Math.max(0, Math.min(20, Math.floor(Number(quantities.standard) || 0))),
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

  const reference = generateTicketReference()
  const now = new Date().toISOString()
  const ticket: TicketRecord = {
    id: reference,
    reference,
    name: input.name.trim().slice(0, 120),
    phone: input.phone.trim().slice(0, 25),
    normalizedPhone: normalizePhone(input.phone).slice(0, 15),
    quantities: cleanQty,
    totalAmount,
    paymentProvider: input.paymentProvider,
    transactionRef: input.transactionRef.trim().slice(0, 128),
    status: 'pending_payment',
    checkedIn: false,
    checkedInAt: null,
    createdAt: now,
  }

  if (!isFirebaseConfigured || !db) {
    throw new Error('Firebase Firestore non configuré sur le serveur.')
  }

  await setDoc(doc(db, COLLECTION_NAME, reference), ticket)
  return ticket
}

export async function getServerTicket(
  reference: string
): Promise<TicketRecord | null> {
  if (!isFirebaseConfigured || !db) return null
  const cleanRef = reference.replace(/^#/, '').toUpperCase()
  const snap = await getDoc(doc(db, COLLECTION_NAME, cleanRef))
  if (!snap.exists()) return null
  return snap.data() as TicketRecord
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
  if (!isFirebaseConfigured || !db) {
    throw new Error('Firebase Firestore non configuré sur le serveur.')
  }

  const cleanRef = reference.replace(/^#/, '').toUpperCase()
  const docRef = doc(db, COLLECTION_NAME, cleanRef)
  const existingSnap = await getDoc(docRef)
  if (!existingSnap.exists()) return null

  const existing = existingSnap.data() as TicketRecord
  const safePatch: {
    status?: TicketStatus
    transactionRef?: string
    checkedIn?: boolean
    checkedInAt?: string | null
    chargedAmount?: string
    netAmount?: string
  } = {}

  if (patch.transactionRef) {
    safePatch.transactionRef = patch.transactionRef.trim().slice(0, 128)
  }

  // Idempotence : un billet confirmé ne peut jamais être rétrogradé
  if (patch.status) {
    if (existing.status === 'confirmed') {
      safePatch.status = 'confirmed'
    } else {
      safePatch.status = patch.status
    }
  }

  // Un check-in déjà validé ne peut jamais être réinitialisé
  if (patch.checkedIn === true) {
    safePatch.status = 'confirmed'
    safePatch.checkedIn = true
    safePatch.checkedInAt =
      existing.checkedInAt || patch.checkedInAt || new Date().toISOString()
  }

  if (patch.chargedAmount !== undefined) {
    safePatch.chargedAmount = String(patch.chargedAmount)
  }
  if (patch.netAmount !== undefined) {
    safePatch.netAmount = String(patch.netAmount)
  }

  await updateDoc(docRef, safePatch)
  return { ...existing, ...safePatch }
}

export async function lookupTicketsServer(
  searchQuery: string
): Promise<TicketRecord[]> {
  if (!isFirebaseConfigured || !db) return []

  const q = searchQuery.trim()
  if (q.length < 4) return []

  const cleanRef = q.replace(/^#/, '').toUpperCase()
  const cleanPhone = normalizePhone(q)

  const colRef = collection(db, COLLECTION_NAME)
  const resultsMap = new Map<string, TicketRecord>()

  // 1. Recherche exacte par référence (#SH26-XXXX)
  if (/^SH26-[A-Z0-9]{4,8}$/.test(cleanRef)) {
    const snap = await getDoc(doc(db, COLLECTION_NAME, cleanRef))
    if (snap.exists()) {
      resultsMap.set(snap.id, snap.data() as TicketRecord)
    }
  }

  // 2. Recherche exacte par numéro de téléphone normalisé (>= 8 chiffres)
  if (cleanPhone.length >= 8) {
    const phoneQuery = query(colRef, where('normalizedPhone', '==', cleanPhone))
    const phoneSnap = await getDocs(phoneQuery)
    phoneSnap.forEach((d) => resultsMap.set(d.id, d.data() as TicketRecord))
  }

  // 3. Recherche exacte par référence de transaction SasPay
  if (resultsMap.size === 0 && q.length >= 6) {
    const txQuery = query(colRef, where('transactionRef', '==', q))
    const txSnap = await getDocs(txQuery)
    txSnap.forEach((d) => resultsMap.set(d.id, d.data() as TicketRecord))
  }

  return Array.from(resultsMap.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  )
}

export async function listAllTicketsServer(): Promise<TicketRecord[]> {
  if (!isFirebaseConfigured || !db) return []
  const colRef = collection(db, COLLECTION_NAME)
  const q = query(colRef, orderBy('createdAt', 'desc'))
  const snap = await getDocs(q)
  const items: TicketRecord[] = []
  snap.forEach((d) => items.push(d.data() as TicketRecord))
  return items
}
