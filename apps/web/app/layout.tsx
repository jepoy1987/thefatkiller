import './globals.css';
import type { Metadata, Viewport } from 'next';
import { NavigationFeedback } from '../components/layout/navigation-feedback';
import { PwaInstallProvider } from '../components/layout/pwa-install';

export const metadata: Metadata = {
  title: 'TFK — Your wellness. Connected.',
  description: 'Your TFK daily wellness plan for sustainable progress.',
  appleWebApp: { capable: true, title: 'TFK', statusBarStyle: 'default' },
  // Next.js emits mobile-web-app-capable; retain the legacy iOS-specific hint too.
  other: { 'apple-mobile-web-app-capable': 'yes' },
  icons: {
    icon: [
      { url: '/icons/tfk-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/tfk-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = { themeColor: '#c8fa24', viewportFit: 'cover' };


export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body><PwaInstallProvider><NavigationFeedback>{children}</NavigationFeedback></PwaInstallProvider></body>
    </html>
  );
}
