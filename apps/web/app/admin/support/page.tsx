import { requireLegacyPage } from '../../../lib/data/legacy-page';
import { notFound } from 'next/navigation';
import { AppShell } from '../../../components/layout/app-shell';
import { Card, CardContent, CardHeader } from '../../../components/ui/card';
import { PageHeader } from '../../../components/ui/headings';
import { createClient } from '../../../lib/data/client';
import { requireUser } from '../../../lib/data/session';
import { SupportForm } from './support-form';
import { AdminMfaForm } from './mfa-form';

export default async function AdminSupportPage() {
  requireLegacyPage();

  const supabase=await createClient();
  await requireUser(supabase);
  const {data:role}=await supabase.rpc('get_current_app_role');
  if(role!=='admin') notFound();
  const {data:ready,error}=await supabase.rpc('admin_mfa_ready');
  return <AppShell active="support"><div className="grid gap-6">
    <PageHeader title="Support case" description="Look up the minimum membership information for a specific owner-authorized case."/>
    <Card><CardHeader title="Case authorization" description="Access is limited to the specified member, case and expiry. Coaching records and payment details are not available."/><CardContent>{error?<p role="alert">Security verification is unavailable. Try again later.</p>:ready===true?<SupportForm/>:<AdminMfaForm/>}</CardContent></Card>
  </div></AppShell>;
}
