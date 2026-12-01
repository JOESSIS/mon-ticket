import crypto from 'crypto'
import { cookies } from 'next/headers'

export const STAFF_SESSION_COOKIE = 'highlight_staff_session'
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 12 // 12 heures

function getExpectedAccessCode(): string | null {
  const code = process.env.ADMIN_ACCESS_CODE?.trim()
  return code && code.length > 0 ? code : null
}

function computeSessionToken(accessCode: string): string {
  return crypto
    .createHmac('sha256', accessCode)
    .update('highlight-2026-portail-staff-session-v1')
    .digest('hex')
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

export function verifyAccessCode(inputCode: string): {
  valid: boolean
  configured: boolean
} {
  const expected = getExpectedAccessCode()
  if (!expected) {
    return { valid: false, configured: false }
  }
  return {
    valid: safeEqual(inputCode.trim(), expected),
    configured: true,
  }
}

export function createSessionTokenForConfiguredCode(): string | null {
  const expected = getExpectedAccessCode()
  if (!expected) return null
  return computeSessionToken(expected)
}

export async function isStaffAuthenticated(): Promise<boolean> {
  const expected = getExpectedAccessCode()
  if (!expected) return false

  const cookieStore = await cookies()
  const sessionCookie = cookieStore.get(STAFF_SESSION_COOKIE)?.value
  if (!sessionCookie) return false

  const expectedToken = computeSessionToken(expected)
  return safeEqual(sessionCookie, expectedToken)
}

export function getStaffCookieOptions() {
  return {
    name: STAFF_SESSION_COOKIE,
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  }
}
