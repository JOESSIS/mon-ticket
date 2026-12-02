import { NextResponse } from 'next/server'
import { pingSupabaseDatabase } from '@/lib/tickets-db'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const ok = await pingSupabaseDatabase()
    if (!ok) {
      return NextResponse.json(
        { ok: false, database: 'not_configured' },
        { status: 503 }
      )
    }
    return NextResponse.json({
      ok: true,
      database: 'supabase_active',
      timestamp: new Date().toISOString(),
    })
  } catch (error) {
    console.error('Healthcheck Supabase error:', error)
    return NextResponse.json(
      { ok: false, database: 'error' },
      { status: 500 }
    )
  }
}
