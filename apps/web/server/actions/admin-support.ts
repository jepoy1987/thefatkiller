'use server';

import { createClient } from '../../lib/data/client';
import { requireUser } from '../../lib/data/session';

export type SupportResult =
  | { status:'idle'|'denied' }
  | { status:'success'; memberId:string; planCode:string|null; subscriptionStatus:string|null };

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function lookupSupportCase(_previous:SupportResult,form:FormData):Promise<SupportResult> {
  const memberId=form.get('member_id');
  const caseId=form.get('case_id');
  if(typeof memberId!=='string'||typeof caseId!=='string'||!uuid.test(memberId)||!uuid.test(caseId)) return {status:'denied'};
  const supabase=await createClient();
  await requireUser(supabase);
  const {data:role}=await supabase.rpc('get_current_app_role');
  if(role!=='admin') return {status:'denied'};
  const {data,error}=await supabase.rpc('admin_support_lookup',{p_target_user_id:memberId,p_case_id:caseId});
  if(error||!data||typeof data!=='object'||Array.isArray(data)||data.member_id!==memberId.toLowerCase()) return {status:'denied'};
  return {status:'success',memberId:data.member_id,planCode:typeof data.plan_code==='string'?data.plan_code:null,subscriptionStatus:typeof data.subscription_status==='string'?data.subscription_status:null};
}
