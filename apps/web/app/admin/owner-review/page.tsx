import {notFound} from 'next/navigation';
import {requireLocalMember} from '../../../lib/data/member-account';
import {AdminMfaForm} from '../support/mfa-form';
import {OwnerReviewForm} from './owner-form';
export const dynamic='force-dynamic';
export default async function OwnerReview(){
 const {supabase}=await requireLocalMember();
 const {data,error}=await supabase.rpc('tfk_owner_review_access');
 if(error||(data!=='ready'&&data!=='mfa_required'))notFound();
 return <main className="mx-auto max-w-xl space-y-5 px-4 py-10"><h1 className="text-3xl font-bold">Owner case authorization</h1><p>Local rehearsal only. Issue a time-limited grant for an independently verified current member request. This page does not enumerate members or reveal their records.</p>{data==='ready'?<OwnerReviewForm/>:<AdminMfaForm/>}</main>;
}
