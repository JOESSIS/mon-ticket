import { NextResponse } from 'next/server'
import { isStaffAuthenticated } from '@/lib/staff-auth'
import {
  getServerTicket,
  listAllTicketsServer,
  updateServerTicket,
} from '@/lib/tickets-db'

export async function GET() {
  const authed = await isStaffAuthenticated()
  if (!authed) {
    return NextResponse.json({ error: 'Non autorisé.' }, { status: 401 })
  }

  try {
    const tickets = await listAllTicketsServer()
    return NextResponse.json({ tickets })
  } catch (error) {
    console.error('Erreur lecture billets staff:', error)
    return NextResponse.json(
      { error: 'Impossible de charger les réservations Firestore.' },
      { status: 500 }
    )
  }
}

export async function PATCH(request: Request) {
  const authed = await isStaffAuthenticated()
  if (!authed) {
    return NextResponse.json({ error: 'Non autorisé.' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const reference =
      typeof body?.reference === 'string'
        ? body.reference.replace(/^mon-ticket:/i, '').replace(/^#/, '').trim().toUpperCase()
        : ''
    const action = body?.action as 'confirm' | 'checkin'

    if (!reference || (action !== 'confirm' && action !== 'checkin')) {
      return NextResponse.json(
        { error: 'Paramètres invalides (reference / action).' },
        { status: 400 }
      )
    }

    const existing = await getServerTicket(reference)
    if (!existing) {
      return NextResponse.json(
        { error: `Aucun billet trouvé avec la référence #${reference}.` },
        { status: 404 }
      )
    }

    if (action === 'checkin') {
      if (existing.checkedIn) {
        return NextResponse.json(
          {
            error: `ATTENTION : Le billet #${existing.reference} (${existing.name}) a DÉJÀ été scanné !`,
            alreadyCheckedIn: true,
            ticket: existing,
          },
          { status: 409 }
        )
      }

      const updated = await updateServerTicket(existing.reference, {
        status: 'confirmed',
        checkedIn: true,
        checkedInAt: new Date().toISOString(),
      })
      return NextResponse.json({ ticket: updated })
    }

    const updated = await updateServerTicket(existing.reference, {
      status: 'confirmed',
    })
    return NextResponse.json({ ticket: updated })
  } catch (error) {
    console.error('Erreur mise à jour billet staff:', error)
    return NextResponse.json(
      { error: 'Erreur serveur lors de la mise à jour du billet.' },
      { status: 500 }
    )
  }
}
