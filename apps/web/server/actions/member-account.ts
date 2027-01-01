'use server';
import { redirect } from 'next/navigation';
import { requireLocalMember } from '../../lib/data/member-account';
import { parseExpectedRevision, validReviewKind } from '../../features/safety/member-account';

export async function recordMemberCheckIn() {
  const {supabase}=await requireLocalMember();
  const {error}=await supabase.rpc('tfk_tracking_record_check_in');
  redirect(error ? '/member?error=1' : '/member');
}
export async function changeMemberReview(form:FormData) {
  const {supabase}=await requireLocalMember();
  const kind=form.get('kind');
  const submit=form.get('choice');
  const revision=parseExpectedRevision(form.get('revision'));
  const path=kind==='billing_support'||kind==='cancellation_review'?'/settings/billing':'/settings/privacy';
  if (!validReviewKind(kind) || (submit!=='submit'&&submit!=='withdraw') || revision===undefined || form.get('confirm')!=='yes') redirect(path+'?error=1');
  const {error}=await supabase.rpc('tfk_member_review_choice',{p_kind:kind,p_submit:submit==='submit',p_expected_revision:revision,p_confirm:true});
  redirect(error?path+'?error=1':path);
}
