import crypto from 'crypto'

export const SASPAY_BASE_URL = (
  process.env.SASPAY_API_BASE_URL || 'https://api.saspay.me/api/v1'
).replace(/\/$/, '')

export function getSasPayApiKey(): string | null {
  const key = (
    process.env.SASPAY_API_KEY ||
    process.env.SASPAY_SECRET_KEY ||
    ''
  ).trim()
  if (
    !key ||
    key === 'sk_test_VOTRE_CLE_SASPAY' ||
    key.startsWith('VOTRE_')
  ) {
    return null
  }
  return key
}

export function getSasPayWebhookSecret(): string | null {
  const secret = (process.env.SASPAY_WEBHOOK_SECRET || '').trim()
  if (!secret || secret.startsWith('VOTRE_')) return null
  return secret
}

export function formatSasPayAmount(amount: number): string {
  return Number(amount).toFixed(2)
}

export function mapSasPayHttpError(
  status: number,
  body: Record<string, unknown> | null
): { status: number; message: string; code?: string } {
  const errObj =
    body && typeof body.error === 'object' && body.error !== null
      ? (body.error as Record<string, unknown>)
      : null
  const apiCode =
    typeof errObj?.code === 'string' ? errObj.code : undefined
  const apiMessage =
    typeof errObj?.message === 'string' ? errObj.message : undefined

  if (status === 401) {
    return {
      status: 401,
      code: apiCode || 'unauthorized',
      message:
        'Clé API SasPay absente, invalide ou expirée. Vérifiez SASPAY_API_KEY côté serveur.',
    }
  }
  if (status === 403) {
    return {
      status: 403,
      code: apiCode || 'forbidden',
      message:
        apiMessage ||
        'Accès refusé par SasPay (compte suspendu, ressource non autorisée ou IP non whitelistée).',
    }
  }
  if (status === 404) {
    return {
      status: 404,
      code: apiCode || 'not_found',
      message: apiMessage || 'Transaction SasPay introuvable.',
    }
  }
  if (status === 409) {
    return {
      status: 409,
      code: apiCode || 'conflict',
      message:
        apiMessage ||
        'Requête déjà en cours ou conflit d’idempotence. Vérifiez le statut du paiement.',
    }
  }
  if (status === 410) {
    return {
      status: 410,
      code: apiCode || 'expired',
      message: apiMessage || 'La session de paiement a expiré.',
    }
  }
  if (status === 429) {
    return {
      status: 429,
      code: apiCode || 'rate_limited',
      message:
        'Trop de requêtes vers SasPay. Veuillez patienter quelques secondes avant de réessayer.',
    }
  }
  if (status === 422) {
    if (apiCode === 'prepayment_otp_missing') {
      return {
        status: 422,
        code: 'prepayment_otp_missing',
        message:
          'Cet opérateur nécessite un code OTP généré avant le paiement.',
      }
    }
    return {
      status: 422,
      code: apiCode || 'unprocessable_entity',
      message:
        apiMessage ||
        'Paiement impossible en l’état (vérifiez le numéro, le solde ou les paramètres).',
    }
  }

  // Validation error format: { field: ["message"] }
  if (body && !errObj && typeof body === 'object') {
    const firstKey = Object.keys(body).find((k) => Array.isArray(body[k]))
    if (firstKey) {
      const msgs = body[firstKey] as string[]
      return {
        status: status || 400,
        code: 'validation_error',
        message: `${firstKey}: ${msgs[0]}`,
      }
    }
  }

  return {
    status: status || 400,
    code: apiCode,
    message: apiMessage || 'Erreur lors de la communication avec SasPay.',
  }
}

export function verifySasPayWebhookSignature(params: {
  rawBody: string
  signature: string | null
  timestamp: string | null
  secret: string
}): { valid: boolean; reason?: string } {
  const { rawBody, signature, timestamp, secret } = params

  if (!signature || !timestamp) {
    return { valid: false, reason: 'Missing signature or timestamp headers' }
  }

  const tsNum = Number(timestamp)
  if (!Number.isFinite(tsNum)) {
    return { valid: false, reason: 'Invalid timestamp format' }
  }

  const nowSeconds = Math.floor(Date.now() / 1000)
  if (Math.abs(nowSeconds - tsNum) > 300) {
    return { valid: false, reason: 'Webhook timestamp outside 300s window' }
  }

  const signedPayload = `${timestamp}.${rawBody}`
  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(signedPayload, 'utf8')
    .digest('hex')
    .toLowerCase()

  const receivedHex = signature.trim().toLowerCase()
  const bufExpected = Buffer.from(expectedHex, 'utf8')
  const bufReceived = Buffer.from(receivedHex, 'utf8')

  if (bufExpected.length !== bufReceived.length) {
    return { valid: false, reason: 'Invalid signature length' }
  }

  const match = crypto.timingSafeEqual(bufExpected, bufReceived)
  return match ? { valid: true } : { valid: false, reason: 'Signature mismatch' }
}
