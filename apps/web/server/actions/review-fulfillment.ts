'use server';
import { requireLocalMember } from '../../lib/data/member-account';
import { caseUuid, parseCase, type CaseResult } from '../../features/safety/review-fulfillment';
export type ReviewResult={status:'idle'|'denied'}|{status:'success';case:CaseResult};
export async function reviewCase(_previous:ReviewResult,form:FormData):Promise<ReviewResult>{
 const {supabase}=await requireLocalMember();
 const id=form.get('caseId'), choice=form.get('choice');
 if(!caseUuid(id)||(choice!=='inspect'&&choice!=='resolve'&&choice!=='verify')||(choice!=='inspect'&&form.get('confirm')!=='yes'))return {status:'denied'};
 const {data,error}=choice==='verify'?await supabase.rpc('tfk_admin_resolve_sandbox_billing',{p_case:id,p_confirm:true}):await supabase.rpc('tfk_admin_review_case',{p_case:id,p_resolve:choice==='resolve'});
 const result=error?null:parseCase(data,id,choice!=='inspect');
 return result?{status:'success',case:result}:{status:'denied'};
}
