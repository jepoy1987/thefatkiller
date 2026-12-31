import Link from 'next/link';
import type { Metadata } from 'next';
import { AuthShell } from '../../../components/layout/auth-shell';
import { InviteForm } from './invite-form';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Accept your TFK invitation',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function InvitationPage() {
  return <AuthShell eyebrow="Your invitation" title="Create your password" description="Finish setting up your TFK account. You will sign in with your new password afterward." footer={<Link className="font-bold text-primary hover:underline" href="/login">Return to login</Link>}>
    <InviteForm />
  </AuthShell>;
}
