import type { Metadata } from 'next';
import { SiteFooter } from '../components/site-footer';
import { SiteHeader } from '../components/site-header';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL('https://thefatkiller.com'),
  title: { default: 'The Fat Killer | Your Wellness. Connected.', template: '%s | The Fat Killer' },
  description: 'TFK connects daily wellness tracking with a broader vision of nutrition, movement, lifestyle and independent care.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main-content">Skip to content</a>
        <SiteHeader />
        {children}
        <SiteFooter />
      </body>
    </html>
  );
}
