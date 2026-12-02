import { NextResponse } from 'next/server'
import {
  getSasPayWebhookSecret,
  verifySasPayWebhookSignature,
} from '@/lib/saspay'
import { isSupabaseConfigured } from '@/lib/supabase'
import {
  findTicketsByTransactionRef,
  getServerTicket,
  updateServerTicket,
} from '@/lib/tickets-db'
import type { TicketRecord } from '@/lib/tickets'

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

    const rawStatus = String(paymentData?.status || '').toUpperCase()
    const isSuccess =
      eventName === 'transaction.success' ||
      rawStatus === 'SUCCESS' ||
      rawStatus === 'COMPLETED' ||
      rawStatus === 'PAID'
    const isFailed =
      eventName === 'transaction.failed' ||
      eventName === 'transaction.cancelled' ||
      rawStatus === 'FAILED'

    if ((isSuccess || isFailed) && isSupabaseConfigured) {
      const ticketsMap = new Map<string, TicketRecord>()

      // Recherche 1 : via metadata.ticket_reference (fiable pour Checkout hébergé ET Softpay)
      const metaRef =
        typeof paymentData?.metadata?.ticket_reference === 'string'
          ? paymentData.metadata.ticket_reference
          : null
      if (metaRef) {
        const byRef = await getServerTicket(metaRef)
        if (byRef) ticketsMap.set(byRef.reference, byRef)
      }

      // Recherche 2 : via checkout_session (ID de session stocké dans transaction_ref)
      const checkoutSessionId =
        typeof paymentData?.checkout_session === 'string'
          ? paymentData.checkout_session
          : typeof paymentData?.checkout_session?.id === 'string'
            ? paymentData.checkout_session.id
            : null
      if (checkoutSessionId) {
        const bySession = await findTicketsByTransactionRef(checkoutSessionId)
        for (const t of bySession) ticketsMap.set(t.reference, t)
      }

      // Recherche 3 : via payment id (rétrocompatibilité Softpay)
      const paymentId =
        typeof paymentData?.id === 'string'
          ? paymentData.id
          : typeof paymentData?.payment_id === 'string'
            ? paymentData.payment_id
            : null
      if (paymentId) {
        const byPayment = await findTicketsByTransactionRef(paymentId)
        for (const t of byPayment) ticketsMap.set(t.reference, t)
      }

      const rawCharged =
        paymentData?.debited_amount ??
        paymentData?.amounts?.charged ??
        paymentData?.charged
      const rawNet = paymentData?.net_amount ?? paymentData?.amounts?.net

      await Promise.all(
        Array.from(ticketsMap.values()).map(async (ticket) => {
          // Idempotence : ne jamais écraser un billet déjà confirmé
          if (ticket.status === 'confirmed') return

          if (isSuccess) {
            await updateServerTicket(ticket.reference, {
              status: 'confirmed',
              chargedAmount:
                rawCharged !== undefined && rawCharged !== null
                  ? String(rawCharged)
                  : undefined,
              netAmount:
                rawNet !== undefined && rawNet !== null
                  ? String(rawNet)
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
