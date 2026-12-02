import { NextResponse } from 'next/server'
import {
  getSasPayWebhookSecret,
  verifySasPayWebhookSignature,
} from '@/lib/saspay'
import { isSupabaseConfigured } from '@/lib/supabase'
import {
  findTicketsByTransactionRef,
  updateServerTicket,
} from '@/lib/tickets-db'

export async function POST(request: Request) {
  try {
    // 1. Lire le corps brut avant tout parsing JSON (obligatoire pour la vérification HMAC)
    const rawBody = await request.text()

    const signature = request.headers.get('x-webhook-signature')
    const timestamp = request.headers.get('x-webhook-timestamp')
    const headerEvent = request.headers.get('x-webhook-event')

    const webhookSecret = getSasPayWebhookSecret()
    if (!webhookSecret) {
      console.error('SASPAY_WEBHOOK_SECRET manquant côté serveur.')
      return NextResponse.json(
        { received: false, error: 'Webhook secret not configured' },
        { status: 500 }
      )
    }

    // 2. Vérifier l'horodatage (<= 300s) et la signature HMAC SHA-256 sur `${timestamp}.${rawBody}`
    const verification = verifySasPayWebhookSignature({
      rawBody,
      signature,
      timestamp,
      secret: webhookSecret,
    })

    if (!verification.valid) {
      return NextResponse.json(
        { received: false, error: verification.reason || 'Invalid signature' },
        { status: 401 }
      )
    }

    const payload = JSON.parse(rawBody)
    const eventName: string = (
      headerEvent ||
      payload?.event ||
      ''
    ).toLowerCase()
    const paymentData = payload?.data || {}

    // 3. Répondre immédiatement à l'événement de test du tableau de bord SasPay
    if (eventName === 'webhook.test') {
      return NextResponse.json({ received: true, test: true }, { status: 200 })
    }

    const paymentId: string | undefined =
      paymentData?.id || paymentData?.payment_id

    if (!paymentId) {
      return NextResponse.json(
        { received: true, updated: false, reason: 'No payment id in payload' },
        { status: 200 }
      )
    }

    // 4. Traitement idempotent : seul `transaction.success` (ou status === 'SUCCESS') confirme le billet
    const rawStatus = String(paymentData?.status || '').toUpperCase()
    const isSuccess =
      eventName === 'transaction.success' || rawStatus === 'SUCCESS'
    const isFailed =
      eventName === 'transaction.failed' ||
      eventName === 'transaction.cancelled' ||
      rawStatus === 'FAILED'

    if ((isSuccess || isFailed) && isSupabaseConfigured) {
      const matchingTickets = await findTicketsByTransactionRef(paymentId)

      await Promise.all(
        matchingTickets.map(async (ticket) => {
          // Idempotence : ne jamais écraser un billet déjà confirmé
          if (ticket.status === 'confirmed') return

          if (isSuccess) {
            await updateServerTicket(ticket.reference, {
              status: 'confirmed',
              chargedAmount:
                paymentData?.charged !== undefined
                  ? String(paymentData.charged)
                  : undefined,
              netAmount:
                paymentData?.net_amount !== undefined
                  ? String(paymentData.net_amount)
                  : undefined,
            })
          } else if (isFailed) {
            await updateServerTicket(ticket.reference, { status: 'cancelled' })
          }
        })
      )
    }

    return NextResponse.json({ received: true, updated: true }, { status: 200 })
  } catch (error) {
    console.error('Erreur Webhook SasPay:', error)
    return NextResponse.json(
      { received: false, error: 'Webhook processing error' },
      { status: 500 }
    )
  }
}
