import { ClientLayout } from "@/components/client-layout"
import { StructuredData } from "@/components/seo/structured-data"
import { Analytics } from '@vercel/analytics/next'
import 'katex/dist/katex.min.css'
import type { Metadata, Viewport } from 'next'
import { Inter } from "next/font/google"
import "./globals.css"

const inter = Inter({ subsets: ["latin"] })

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'light',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#000000' }
  ],
}

const TITLE = 'QuantumPDF: ask your documents, see the page behind every answer'
const DESCRIPTION =
  'Ask questions about your PDF, Word, slide, spreadsheet, EPUB and picture files. Every answer cites the page it came from. Bring your own AI provider key.'

export const metadata: Metadata = {
  metadataBase: new URL('https://quantum-pdf.vercel.app'),
  title: {
    default: TITLE,
    template: '%s | QuantumPDF'
  },
  description: DESCRIPTION,
  authors: [{ name: 'Kedhareswer', url: 'https://github.com/Kedhareswer' }],
  creator: 'Kedhareswer',
  publisher: 'QuantumPDF',
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  generator: 'Next.js',
  applicationName: 'QuantumPDF ChatApp',
  referrer: 'origin-when-cross-origin',
  robots: {
    index: true,
    follow: true,
    nocache: false,
    googleBot: {
      index: true,
      follow: true,
      noimageindex: false,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  openGraph: {
    type: 'website',
    siteName: 'QuantumPDF',
    title: TITLE,
    description: DESCRIPTION,
    url: 'https://quantum-pdf.vercel.app',
    locale: 'en_US',
  },
  twitter: { card: 'summary', title: TITLE, description: DESCRIPTION },
  alternates: {
    canonical: 'https://quantum-pdf.vercel.app',
  },
  category: 'technology',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <head>
        <StructuredData />
        {/* PWA Meta Tags */}
        {/* app/manifest.ts is served at /manifest.webmanifest — /manifest.json 404s. */}
        <link rel="manifest" href="/manifest.webmanifest" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="QuantumPDF" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
        <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png" />

        {/* PWA Splash Screens for iOS */}
        <link rel="apple-touch-startup-image" href="/icon-512.png" />

        {/* Microsoft Tiles */}
        <meta name="msapplication-TileColor" content="#000000" />
        <meta name="msapplication-TileImage" content="/icon-144.png" />
        <meta name="msapplication-config" content="/browserconfig.xml" />
      </head>
      <body className={inter.className} suppressHydrationWarning>
        <ClientLayout>
          {children}
        </ClientLayout>
        <Analytics />
      </body>
    </html>
  )
}
