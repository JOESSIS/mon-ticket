import { NextResponse } from 'next/server'
import { checkRateLimit, resetRateLimit } from '@/lib/rate-limit'
import {
  STAFF_SESSION_COOKIE,
  createSessionTokenForConfiguredCode,
  getStaffCookieOptions,
  isStaffAuthenticated,
  verifyAccessCode,
} from '@/lib/staff-auth'

export async function GET() {
  const authenticated = await isStaffAuthenticated()
  return NextResponse.json({ authenticated })
}

export async function POST(request: Request) {
  // Protection anti brute-force : 5 tentatives / 15 min par IP
  const rl = checkRateLimit({
    request,
    namespace: 'staff-auth',
    maxRequests: 5,
    windowMs: 15 * 60 * 1000,
  })
  if (!rl.allowed) {
    return NextResponse.json(
      {
        authenticated: false,
        error: `Trop de tentatives. Réessayez dans ${Math.ceil(rl.retryAfterSec / 60)} minute(s).`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(rl.retryAfterSec) },
      }
    )
  }

  try {
    const body = await request.json()
    const code = typeof body?.code === 'string' ? body.code : ''

    if (!code.trim()) {
      return NextResponse.json(
        { authenticated: false, error: 'Veuillez saisir le code d’accès.' },
        { status: 400 }
      )
    }

    const { valid, configured } = verifyAccessCode(code)

    if (!configured) {
      return NextResponse.json(
        {
          authenticated: false,
          error:
            'Variable ADMIN_ACCESS_CODE non configurée sur le serveur.',
        },
        { status: 500 }
      )
    }

    if (!valid) {
      return NextResponse.json(
        { authenticated: false, error: 'Code d’accès incorrect.' },
        { status: 401 }
      )
    }

    resetRateLimit(request, 'staff-auth')

    const token = createSessionTokenForConfiguredCode()
    if (!token) {
      return NextResponse.json(
        { authenticated: false, error: 'Erreur de configuration serveur.' },
        { status: 500 }
      )
    }

    const response = NextResponse.json({ authenticated: true })
    response.cookies.set({
      ...getStaffCookieOptions(),
      value: token,
    })
    return response
  } catch {
    return NextResponse.json(
      { authenticated: false, error: 'Requête invalide.' },
      { status: 400 }
    )
  }
}

export async function DELETE() {
  const response = NextResponse.json({ authenticated: false })
  response.cookies.set({
    name: STAFF_SESSION_COOKIE,
    value: '',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  })
  return response
}
