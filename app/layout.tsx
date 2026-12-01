import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Soirée Highlight 2026 — MonTicket',
  description:
    'Réservez votre pass pour la Soirée Highlight 2026, le dîner gala des distingués organisé par Bloom City Anagkazo. Dress code : Élégance à l’africaine.',
  icons: {
    icon: [
      {
        url: '/logo-monticket.jpg',
        type: 'image/jpeg',
      },
    ],
    shortcut: '/logo-monticket.jpg',
    apple: '/logo-monticket.jpg',
  },
}

export const viewport: Viewport = {
  colorScheme: 'dark',
  themeColor: '#09090B',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="fr">
      <body className="antialiased">
        {children}
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
