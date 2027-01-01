'use server';
import {requireLocalMember} from '../../lib/data/member-account';
import {caseUuid} from '../../features/safety/review-fulfillment';
import {validReviewKind,parseExpectedRevision} from '../../features/safety/member-account';
export type OwnerResult={status:'idle'|'denied'|'revoked'}|{status:'issued';caseId:string};
export async function ownerReview(_previous:OwnerResult,form:FormData):Promise<OwnerResult>{
 const {supabase}=await requireLocalMember();
 if(form.get('confirm')!=='yes')return {status:'denied'};
 const choice=form.get('choice');
 if(choice==='issue'){
  const operator=form.get('operator'),target=form.get('target'),kind=form.get('kind'),revision=parseExpectedRevision(form.get('revision')),hours=form.get('hours');
  if(!caseUuid(operator)||!caseUuid(target)||operator===target||!validReviewKind(kind)||typeof revision!=='number'||typeof hours!=='string'||!['1','4','12','24'].includes(hours))return {status:'denied'};
  const result=await supabase.rpc('tfk_owner_issue_review',{p_operator:operator,p_target:target,p_kind:kind,p_revision:revision,p_hours:Number(hours),p_confirm:true});
  return !result.error&&caseUuid(result.data)?{status:'issued',caseId:result.data}:{status:'denied'};
 }
 const id=form.get('caseId');if(choice!=='revoke'||!caseUuid(id))return {status:'denied'};
 const result=await supabase.rpc('tfk_owner_revoke_review',{p_case:id,p_confirm:true});
 return !result.error&&result.data===true?{status:'revoked'}:{status:'denied'};
}
