import type { Metadata } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import { Toaster } from 'sonner'
import { AadResultLogger } from '@/components/aad-result-logger'
import './globals.css'

const _geist = Geist({ subsets: ["latin"] });
const _geistMono = Geist_Mono({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: 'MAISON - Premium Fashion Store',
  description: 'Curated fashion for the modern individual. Shop premium clothing, accessories, and more.',
  generator: 'v0.app',
  icons: {
    icon: [
      {
        url: '/icon-light-32x32.png',
        media: '(prefers-color-scheme: light)',
      },
      {
        url: '/icon-dark-32x32.png',
        media: '(prefers-color-scheme: dark)',
      },
      {
        url: '/icon.svg',
        type: 'image/svg+xml',
      },
    ],
    apple: '/apple-icon.png',
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <head>
        {/* Auth0 Agent Detection — identifies AI agents/bots/automated browsers.
            Advisory client-side signal only; no enforcement happens here (see
            AadResultLogger below) — real enforcement is the dashboard's policy
            or a server-side check against the event id. */}
        <script
          async
          src="https://aad-edge.demotime.dev/v1/a.js"
          data-key="aad_pk_49Iw5JKOHONcLFG2uitV2Y"
        />
      </head>
      <body className="font-sans antialiased">
        {children}
        <Toaster position="bottom-right" richColors />
        {process.env.NODE_ENV === 'production' && <Analytics />}
        <AadResultLogger />
      </body>
    </html>
  )
}
