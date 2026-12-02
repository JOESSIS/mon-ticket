import { NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/rate-limit'
import {
  SASPAY_BASE_URL,
  getSasPayApiKey,
  mapSasPayHttpError,
} from '@/lib/saspay'
import { getServerTicket, updateServerTicket } from '@/lib/tickets-db'

function normalizeSasPayStatus(data: Record<string, unknown> | null): 'SUCCESS' | 'FAILED' | 'PENDING' {
  if (!data) return 'PENDING'

  const candidates: string[] = []
  if (typeof data.status === 'string') candidates.push(data.status.toUpperCase())

  const payment =
    typeof data.payment === 'object' && data.payment !== null
      ? (data.payment as Record<string, unknown>)
      : null
  if (typeof payment?.status === 'string') {
    candidates.push(payment.status.toUpperCase())
  }

  const transaction =
    typeof data.transaction === 'object' && data.transaction !== null
      ? (data.transaction as Record<string, unknown>)
      : null
  if (typeof transaction?.status === 'string') {
    candidates.push(transaction.status.toUpperCase())
  }

  if (candidates.some((s) => s === 'SUCCESS' || s === 'COMPLETED' || s === 'PAID')) {
    return 'SUCCESS'
  }
  if (candidates.some((s) => s === 'FAILED' || s === 'EXPIRED' || s === 'CANCELLED')) {
    return 'FAILED'
  }
  return 'PENDING'
}

function extractAmounts(data: Record<string, unknown> | null): {
  requested: number | null
  charged?: string
  net?: string
} {
  if (!data) return { requested: null }
  const amounts =
    typeof data.amounts === 'object' && data.amounts !== null
      ? (data.amounts as Record<string, unknown>)
      : null
  const payment =
    typeof data.payment === 'object' && data.payment !== null
      ? (data.payment as Record<string, unknown>)
      : null

  const rawReq =
    data.requested_amount ??
    amounts?.requested ??
    payment?.requested_amount ??
    data.amount ??
    payment?.amount

  const reqNum = rawReq !== undefined && rawReq !== null ? Number(rawReq) : null
  const rawCharged =
    data.debited_amount ??
    amounts?.charged ??
    data.charged ??
    payment?.debited_amount
  const rawNet =
    data.net_amount ?? amounts?.net ?? payment?.net_amount

  return {
    requested: reqNum !== null && Number.isFinite(reqNum) ? reqNum : null,
    charged:
      rawCharged !== undefined && rawCharged !== null
        ? String(rawCharged)
        : undefined,
    net:
      rawNet !== undefined && rawNet !== null ? String(rawNet) : undefined,
  }
}

export async function GET(request: Request) {
  const rl = checkRateLimit({
    request,
    namespace: 'saspay-verify',
    maxRequests: 35,
    windowMs: 2 * 60 * 1000,
  })
  if (!rl.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: {
          message:
            'Trop de vérifications en cours. Patientez quelques secondes.',
        },
      },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    )
  }

  try {
    const { searchParams } = new URL(request.url)
    const reference = (searchParams.get('reference') || '').trim().toUpperCase()
    let paymentId = (searchParams.get('paymentId') || '').trim()

    if (!reference && !paymentId) {
      return NextResponse.json(
        {
          success: false,
          error: { message: 'Paramètre reference ou paymentId requis.' },
        },
        { status: 400 }
      )
    }

    let targetTicket = reference ? await getServerTicket(reference) : null

    if (reference && !targetTicket) {
      return NextResponse.json(
        {
          success: false,
          error: { message: `Billet #${reference} introuvable.` },
        },
        { status: 404 }
      )
    }

    // Si le webhook SasPay a déjà confirmé le billet dans Supabase, on le débloque immédiatement !
    if (targetTicket && targetTicket.status === 'confirmed') {
      return NextResponse.json({
        success: true,
        ticket: targetTicket,
        data: {
          id: targetTicket.transactionRef,
          status: 'SUCCESS',
        },
      })
    }

    // Si paymentId n'est pas fourni dans l'URL, on utilise la session enregistrée côté serveur
    if (!paymentId && targetTicket) {
      paymentId = targetTicket.transactionRef
    }

    // Contrôle anti-rejeu inter-billets : le paymentId doit correspondre au billet demandé
    if (targetTicket && targetTicket.transactionRef !== paymentId) {
      return NextResponse.json(
        {
          success: false,
          error: {
            message:
              'Cette transaction ne correspond pas à la référence de billet indiquée.',
          },
        },
        { status: 403 }
      )
    }

    const apiKey = getSasPayApiKey()
    if (!apiKey) {
      return NextResponse.json(
        {
          success: false,
          error: { message: 'Clé API SasPay non configurée sur le serveur.' },
        },
        { status: 500 }
      )
    }

    // 1. Interroger le statut de la session Checkout : GET /api/v1/checkout-sessions/{id}/status/
    let response = await fetch(
      `${SASPAY_BASE_URL}/checkout-sessions/${encodeURIComponent(paymentId)}/status/`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        cache: 'no-store',
      }
    )

    // 2. Rétrocompatibilité : si 404 (ancien paiement Softpay), basculer sur /payments/{id}/verify/
    if (response.status === 404) {
      response = await fetch(
        `${SASPAY_BASE_URL}/payments/${encodeURIComponent(paymentId)}/verify/`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          cache: 'no-store',
        }
      )
    }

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

    const dataObj =
      result?.data && typeof result.data === 'object'
        ? (result.data as Record<string, unknown>)
        : null
    const status = normalizeSasPayStatus(dataObj)
    const amounts = extractAmounts(dataObj)

    // Seul le serveur confirme le billet, UNIQUEMENT sur statut vérifié SUCCESS
    if (targetTicket) {
      if (status === 'SUCCESS') {
        if (
          amounts.requested !== null &&
          amounts.requested < targetTicket.totalAmount
        ) {
          return NextResponse.json(
            {
              success: false,
              error: {
                message:
                  'Montant payé inférieur au prix du billet. Contactez les organisateurs.',
              },
            },
            { status: 422 }
          )
        }

        targetTicket = await updateServerTicket(targetTicket.reference, {
          status: 'confirmed',
          chargedAmount: amounts.charged,
          netAmount: amounts.net,
        })
      } else if (status === 'FAILED') {
        targetTicket = await updateServerTicket(targetTicket.reference, {
          status: 'cancelled',
        })
      }
    }

    return NextResponse.json({
      success: true,
      ticket: targetTicket,
      data: {
        id: paymentId,
        status,
        checkout_url:
          typeof dataObj?.checkout_url === 'string' ? dataObj.checkout_url : '',
      },
    })
  } catch (error) {
    console.error('Erreur SasPay verify:', error)
    return NextResponse.json(
      {
        success: false,
        error: {
          message:
            error instanceof Error
              ? error.message
              : 'Erreur serveur lors de la vérification SasPay.',
        },
      },
      { status: 500 }
    )
  }
}
