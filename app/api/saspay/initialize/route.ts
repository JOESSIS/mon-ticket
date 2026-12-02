import crypto from 'crypto'
import { NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/rate-limit'
import {
  SASPAY_BASE_URL,
  formatSasPayAmount,
  getSasPayApiKey,
  mapSasPayHttpError,
} from '@/lib/saspay'
import {
  createServerTicket,
  getServerTicket,
  sanitizeQuantities,
  updateServerTicket,
} from '@/lib/tickets-db'
import type { PassType, PaymentProvider } from '@/lib/tickets'

const NETWORK_MAP: Record<PaymentProvider, string> = {
  wave: 'wave_ci',
  orange: 'orange_ci',
  mtn: 'mtn_ci',
  moov: 'moov_ci',
}

const VALID_PROVIDERS: PaymentProvider[] = ['wave', 'orange', 'mtn', 'moov']

export async function POST(request: Request) {
  // Protection anti-spam / respect quota SasPay (8 initialisations / 5 min par IP)
  const rl = checkRateLimit({
    request,
    namespace: 'saspay-init',
    maxRequests: 8,
    windowMs: 5 * 60 * 1000,
  })
  if (!rl.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: {
          message:
            'Trop de tentatives de paiement. Veuillez patienter quelques minutes.',
        },
      },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    )
  }

  try {
    const body = await request.json()
    const {
      provider,
      name,
      phone,
      email,
      quantities,
      existingReference,
      idempotencyKey,
      otp,
    }: {
      provider: PaymentProvider
      name: string
      phone: string
      email?: string
      quantities: Partial<Record<PassType, number>>
      existingReference?: string
      idempotencyKey?: string
      otp?: string
    } = body

    if (
      !provider ||
      !VALID_PROVIDERS.includes(provider) ||
      !name ||
      name.trim().length < 2 ||
      !phone ||
      phone.replace(/\D/g, '').length < 8
    ) {
      return NextResponse.json(
        {
          success: false,
          error: {
            message:
              'Informations participant ou opérateur Mobile Money invalides.',
          },
        },
        { status: 400 }
      )
    }

    const cleanQty = sanitizeQuantities(quantities || {})
    if (cleanQty.standard + cleanQty.vip < 1) {
      return NextResponse.json(
        {
          success: false,
          error: { message: 'Veuillez sélectionner au moins un pass.' },
        },
        { status: 400 }
      )
    }

    // Orange Money CI exige un code OTP généré via #144*82# option 2 avant le paiement
    const apiKey = getSasPayApiKey()
    if (apiKey && provider === 'orange' && (!otp || otp.trim().length < 4)) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'prepayment_otp_missing',
            message:
              'Orange Money CI exige un code OTP : composez #144*82# puis option 2 sur votre téléphone et saisissez le code reçu.',
          },
        },
        { status: 422 }
      )
    }

    // 1. Créer (ou récupérer) le billet côté serveur avec montant calculé côté serveur
    let ticket = existingReference
      ? await getServerTicket(existingReference)
      : null

    if (!ticket) {
      ticket = await createServerTicket({
        name,
        phone,
        quantities: cleanQty,
        paymentProvider: provider,
        transactionRef: 'INIT_SASPAY',
      })
    }

    const serverAmount = ticket.totalAmount
    const cleanDigits = phone.replace(/\D/g, '')
    const formattedPhone = cleanDigits.startsWith('225')
      ? `+${cleanDigits}`
      : `+225${cleanDigits}`

    const nameParts = name.trim().split(/\s+/)
    const firstName = nameParts[0] || 'Invite'
    const lastName = nameParts.slice(1).join(' ') || 'Highlight'
    const network = NETWORK_MAP[provider]

    // Mode test si SASPAY_API_KEY n'est pas encore renseignée
    if (!apiKey) {
      const mockPaymentId = `saspay_sim_${ticket.reference}_${Date.now()}`
      const updated =
        (await updateServerTicket(ticket.reference, {
          transactionRef: mockPaymentId,
        })) || { ...ticket, transactionRef: mockPaymentId }

      return NextResponse.json({
        success: true,
        simulated: true,
        ticket: updated,
        data: {
          id: mockPaymentId,
          status: 'PENDING',
          network,
          checkout_url: '',
          message:
            'Mode test SasPay actif (ajoutez SASPAY_API_KEY dans .env.local pour activer les vrais encaissements Mobile Money).',
          instructions: `Demande de paiement ${network.toUpperCase()} de ${formatSasPayAmount(serverAmount)} XOF envoyée sur ${formattedPhone}.`,
        },
      })
    }

    // 2. Appel conforme à la spécification SasPay : POST /api/v1/payments/softpay/
    const resolvedIdempotencyKey =
      idempotencyKey?.trim() || crypto.randomUUID()

    const saspayPayload: Record<string, unknown> = {
      amount: formatSasPayAmount(serverAmount),
      currency: 'XOF',
      country: 'CI',
      network,
      description: `Billet Soirée Highlight 2026 (#${ticket.reference})`,
      metadata: {
        ticket_reference: ticket.reference,
        event: 'highlight-2026',
      },
      customer: {
        email: email?.trim() || `${cleanDigits}@highlight2026.mon-ticket.ci`,
        first_name: firstName,
        last_name: lastName,
        phone: formattedPhone,
      },
    }

    if (otp && otp.trim()) {
      saspayPayload.otp = otp.trim()
    }

    const response = await fetch(`${SASPAY_BASE_URL}/payments/softpay/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': resolvedIdempotencyKey,
      },
      body: JSON.stringify(saspayPayload),
    })

    const result = await response.json().catch(() => null)

    if (!response.ok || !result?.success) {
      const mapped = mapSasPayHttpError(response.status, result)
      return NextResponse.json(
        {
          success: false,
          error: { message: mapped.message, code: mapped.code },
        },
        { status: mapped.status }
      )
    }

    const saspayId = String(result.data?.id || '')
    const updated =
      (saspayId
        ? await updateServerTicket(ticket.reference, {
            transactionRef: saspayId,
          })
        : ticket) || ticket

    return NextResponse.json({
      success: true,
      simulated: false,
      ticket: updated,
      data: result.data,
    })
  } catch (error) {
    console.error('Erreur SasPay initialize:', error)
    return NextResponse.json(
      {
        success: false,
        error: {
          message:
            error instanceof Error
              ? error.message
              : 'Erreur serveur lors de la connexion à SasPay.',
        },
      },
      { status: 500 }
    )
  }
}
