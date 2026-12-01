import crypto from 'crypto'
import { NextResponse } from 'next/server'
import {
  SASPAY_BASE_URL,
  getSasPayApiKey,
  mapSasPayHttpError,
} from '@/lib/saspay'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const {
      paymentId,
      idempotencyKey,
    }: { paymentId?: string; idempotencyKey?: string } = body

    if (!paymentId) {
      return NextResponse.json(
        { success: false, error: { message: 'paymentId requis.' } },
        { status: 400 }
      )
    }

    const apiKey = getSasPayApiKey()
    if (paymentId.startsWith('saspay_sim_') || !apiKey) {
      return NextResponse.json({
        success: true,
        simulated: true,
        data: { id: paymentId, status: 'PENDING' },
      })
    }

    const response = await fetch(
      `${SASPAY_BASE_URL}/payments/${encodeURIComponent(paymentId)}/retry/`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey?.trim() || crypto.randomUUID(),
        },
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

    return NextResponse.json({
      success: true,
      simulated: false,
      data: result.data,
    })
  } catch (error) {
    console.error('Erreur SasPay retry:', error)
    return NextResponse.json(
      {
        success: false,
        error: { message: 'Erreur serveur lors de la relance du paiement.' },
      },
      { status: 500 }
    )
  }
}
