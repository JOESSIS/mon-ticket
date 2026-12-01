import type { Metadata } from 'next'
import StaffPortal from '@/components/staff-portal'
import { isStaffAuthenticated } from '@/lib/staff-auth'

export const metadata: Metadata = {
  title: 'Portail Staff — Soirée Highlight 2026',
  robots: {
    index: false,
    follow: false,
    googleBot: {
      index: false,
      follow: false,
    },
  },
}

export const dynamic = 'force-dynamic'

export default async function PortailStaffPage() {
  const authenticated = await isStaffAuthenticated()
  return <StaffPortal initialAuthenticated={authenticated} />
}
