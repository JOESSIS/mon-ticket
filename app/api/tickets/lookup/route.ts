import { NextResponse } from 'next/server'
import { lookupTicketsServer } from '@/lib/tickets-db'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const q = (searchParams.get('q') || '').trim()

    if (q.length < 4) {
      return NextResponse.json(
        {
          tickets: [],
          error:
            'Saisissez votre référence complète (#SH26-XXXX) ou votre numéro de téléphone.',
        },
        { status: 400 }
      )
    }

    const tickets = await lookupTicketsServer(q)
    return NextResponse.json({ tickets })
  } catch (error) {
    console.error('Erreur recherche billet:', error)
    return NextResponse.json(
      { tickets: [], error: 'Impossible de rechercher le billet pour le moment.' },
      { status: 500 }
    )
  }
}
