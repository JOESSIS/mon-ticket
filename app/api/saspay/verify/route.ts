import { NextResponse } from 'next/server'
import {
  SASPAY_BASE_URL,
  getSasPayApiKey,
  mapSasPayHttpError,
} from '@/lib/saspay'
import { getServerTicket, updateServerTicket } from '@/lib/tickets-db'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const paymentId = (searchParams.get('paymentId') || '').trim()
    const reference = (searchParams.get('reference') || '').trim()
    const simulateSuccess = searchParams.get('simulateSuccess') === 'true'

    if (!paymentId) {
      return NextResponse.json(
        {
          success: false,
          error: { message: 'Paramètre paymentId requis.' },
        },
        { status: 400 }
      )
    }

    const apiKey = getSasPayApiKey()

    // Mode simulation UNIQUEMENT si aucune clé API SasPay n'est configurée
    if (!apiKey && paymentId.startsWith('saspay_sim_')) {
      const simStatus = simulateSuccess ? 'SUCCESS' : 'PENDING'
      let ticket = reference ? await getServerTicket(reference) : null
      if (simStatus === 'SUCCESS' && ticket) {
        ticket = await updateServerTicket(ticket.reference, {
          status: 'confirmed',
        })
      }
      return NextResponse.json({
        success: true,
        simulated: true,
        ticket,
        data: {
          id: paymentId,
          status: simStatus,
        },
      })
    }

    if (!apiKey) {
      return NextResponse.json(
        {
          success: false,
          error: { message: 'Clé API SasPay non configurée sur le serveur.' },
        },
        { status: 500 }
      )
    }

    // Appel conforme à la spécification SasPay : GET /api/v1/payments/{payment_id}/verify/
    const response = await fetch(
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

    const status = String(result.data?.status || '').toUpperCase()
    let updatedTicket = reference ? await getServerTicket(reference) : null

    // Seul le serveur confirme le billet, et UNIQUEMENT sur status === 'SUCCESS'
    if (updatedTicket) {
      if (status === 'SUCCESS') {
        updatedTicket = await updateServerTicket(updatedTicket.reference, {
          status: 'confirmed',
          chargedAmount:
            result.data?.charged !== undefined
              ? String(result.data.charged)
              : undefined,
          netAmount:
            result.data?.net_amount !== undefined
              ? String(result.data.net_amount)
              : undefined,
        })
      } else if (status === 'FAILED') {
        updatedTicket = await updateServerTicket(updatedTicket.reference, {
          status: 'cancelled',
        })
      }
    }

    return NextResponse.json({
      success: true,
      simulated: false,
      ticket: updatedTicket,
      data: result.data,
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
