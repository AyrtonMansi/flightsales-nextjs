import './globals.css';
import './ship-polish.css';
import './product.css';
import './marketplace.css';
import AppProvider from '@/components/AppProvider';
import CompareProvider from '@/components/CompareProvider';
import Footer from '@/components/Footer';
import PasswordGate from '@/components/PasswordGate';
import { isSiteGated } from '@/lib/siteGate';
import { SITE_URL } from '@/lib/routes';

// Evaluated on the server at build/render time. Single source of truth for
// whether the pre-launch password wall is up — see src/lib/siteGate.js.
const GATED = isSiteGated();

const DESCRIPTION = 'Browse and list aircraft for sale across Australia. FlightSales connects buyers with aviation businesses and private sellers.';

export const metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "FlightSales | Australia's aircraft marketplace",
    template: '%s | FlightSales',
  },
  description: DESCRIPTION,
  applicationName: 'FlightSales',
  robots: GATED
    ? { index: false, follow: false }
    : {
        index: true,
        follow: true,
        googleBot: {
          index: true,
          follow: true,
          'max-image-preview': 'large',
          'max-snippet': -1,
        },
      },
  openGraph: {
    title: "FlightSales | Australia's aircraft marketplace",
    description: DESCRIPTION,
    url: '/',
    siteName: 'FlightSales',
    locale: 'en_AU',
    type: 'website',
  },
  twitter: { card: 'summary_large_image' },
  formatDetection: { telephone: false },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0a0a0a',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en-AU" data-scroll-behavior="smooth">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap"
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,400..600;1,9..144,400..600&display=swap"
        />
        {process.env.NEXT_PUBLIC_PLAUSIBLE_DOMAIN && (
          <>
            <script
              defer
              data-domain={process.env.NEXT_PUBLIC_PLAUSIBLE_DOMAIN}
              src="https://plausible.io/js/script.js"
            />
            <script
              dangerouslySetInnerHTML={{
                __html:
                  'window.plausible=window.plausible||function(){(window.plausible.q=window.plausible.q||[]).push(arguments)}',
              }}
            />
          </>
        )}
      </head>
      <body>
        <PasswordGate enabled={GATED}>
          <CompareProvider>
            <AppProvider footer={<Footer />}>{children}</AppProvider>
          </CompareProvider>
        </PasswordGate>
      </body>
    </html>
  );
}
