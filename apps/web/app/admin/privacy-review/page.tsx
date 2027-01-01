import {notFound} from 'next/navigation';
import {requireLocalMember} from '../../../lib/data/member-account';
import {AdminMfaForm} from '../support/mfa-form';
import {ReviewCaseForm} from './case-form';
export const dynamic='force-dynamic';
export default async function AdminPrivacyReview(){
 const {supabase}=await requireLocalMember();
 const {data,error}=await supabase.rpc('tfk_admin_review_access');
 if(error|| (data!=='ready'&&data!=='mfa_required'))notFound();
 return <main className="mx-auto max-w-xl space-y-5 px-4 py-10">
  <h1 className="text-3xl font-bold">Protected privacy review</h1>
  <p>Local rehearsal. Only an owner-issued, expiring case for a specific request revision is accepted. Export data is delivered to the member, not this operator.</p>
  {data==='ready'?<ReviewCaseForm/>:<AdminMfaForm/>}
 </main>;
}
