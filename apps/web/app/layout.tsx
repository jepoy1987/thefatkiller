import './globals.css';
import type { Metadata } from 'next';
import { NavigationFeedback } from '../components/layout/navigation-feedback';

export const metadata: Metadata = { title: 'TFK — Your wellness. Connected.', description: 'Your TFK daily wellness plan for sustainable progress.' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body><NavigationFeedback>{children}</NavigationFeedback></body>
    </html>
  );
}
