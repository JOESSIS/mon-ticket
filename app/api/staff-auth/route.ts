import { NextResponse } from 'next/server'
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
