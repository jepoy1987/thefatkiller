import { notFound } from 'next/navigation';
import { AppShell } from '../../../components/layout/app-shell';
import { Card, CardContent, CardHeader } from '../../../components/ui/card';
import { PageHeader } from '../../../components/ui/headings';
import { createClient } from '../../../lib/data/client';
import { requireUser } from '../../../lib/data/session';
import { SupportForm } from './support-form';

export default async function AdminSupportPage() {
  const supabase=await createClient();
  await requireUser(supabase);
  const {data:role}=await supabase.rpc('get_current_app_role');
  if(role!=='admin') notFound();
  return <AppShell active="support"><div className="grid gap-6">
    <PageHeader title="Support case" description="Look up the minimum membership information for a specific owner-authorized case."/>
    <Card><CardHeader title="Case authorization" description="Access is limited to the specified member, case and expiry. Coaching records and payment details are not available."/><CardContent><SupportForm/></CardContent></Card>
  </div></AppShell>;
}
