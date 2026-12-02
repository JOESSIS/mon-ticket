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
import type { PassType } from '@/lib/tickets'

function resolveAppUrl(request: Request): string {
  const configured = (process.env.APP_URL || '').trim().replace(/\/$/, '')
  if (configured && configured.startsWith('http')) {
    return configured
  }
  try {
    return new URL(request.url).origin.replace(/\/$/, '')
  } catch {
    return 'https://mon-ticket-two.vercel.app'
  }
}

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
      name,
      phone,
      email,
      quantities,
      existingReference,
    }: {
      name: string
      phone: string
      email?: string
      quantities: Partial<Record<PassType, number>>
      existingReference?: string
    } = body

    if (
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
              'Veuillez renseigner votre nom complet et un numéro de téléphone valide.',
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
          error: { message: 'Veuillez choisir au moins un pass.' },
        },
        { status: 400 }
      )
    }

    // 1. Créer (ou récupérer si non payé) le billet côté serveur avec montant calculé côté serveur
    let ticket = existingReference
      ? await getServerTicket(existingReference)
      : null

    if (!ticket || ticket.status === 'confirmed') {
      ticket = await createServerTicket({
        name,
        phone,
        quantities: cleanQty,
        paymentProvider: 'saspay',
        transactionRef: 'INIT_CHECKOUT',
      })
    }

    const serverAmount = ticket.totalAmount
    const cleanDigits = phone.replace(/\D/g, '')
    const formattedPhone = cleanDigits.startsWith('225')
      ? `+${cleanDigits}`
      : `+225${cleanDigits}`
    const appUrl = resolveAppUrl(request)
    const returnUrl = `${appUrl}/?payment_return=1&ref=${encodeURIComponent(ticket.reference)}`

    const apiKey = getSasPayApiKey()
    if (!apiKey) {
      return NextResponse.json(
        {
          success: false,
          error: {
            message:
              'La passerelle SasPay n’est pas encore configurée sur le serveur.',
          },
        },
        { status: 500 }
      )
    }

    // 2. Créer une session officielle SasPay Checkout hébergé : POST /api/v1/checkout-sessions/
    const checkoutPayload = {
      amount: formatSasPayAmount(serverAmount),
      currency: 'XOF',
      country: 'CI',
      description: `Billet Soirée Highlight 2026 (#${ticket.reference})`,
      customer_email:
        email?.trim() || `${cleanDigits}@highlight2026.mon-ticket.ci`,
      customer_name: name.trim(),
      customer_phone: formattedPhone,
      return_url: returnUrl,
      metadata: {
        ticket_reference: ticket.reference,
        event: 'highlight-2026',
      },
    }

    const response = await fetch(`${SASPAY_BASE_URL}/checkout-sessions/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(checkoutPayload),
    })

    const result = await response.json().catch(() => null)

    if (!response.ok || !result?.success || !result?.data?.checkout_url) {
      const mapped = mapSasPayHttpError(response.status, result)
      return NextResponse.json(
        {
          success: false,
          error: { message: mapped.message, code: mapped.code },
        },
        { status: mapped.status }
      )
    }

    const sessionId = String(result.data.id || '')
    const updated =
      (sessionId
        ? await updateServerTicket(ticket.reference, {
            transactionRef: sessionId,
          })
        : ticket) || ticket

    return NextResponse.json({
      success: true,
      ticket: updated,
      data: {
        id: sessionId,
        slug: result.data.slug || '',
        checkout_url: String(result.data.checkout_url),
      },
    })
  } catch (error) {
    console.error('Erreur SasPay checkout-sessions:', error)
    return NextResponse.json(
      {
        success: false,
        error: {
          message:
            error instanceof Error
              ? error.message
              : 'Erreur serveur lors de la création de la page de paiement SasPay.',
        },
      },
      { status: 500 }
    )
  }
}
