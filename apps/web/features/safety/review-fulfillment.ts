import { validReviewKind, type ReviewKind, scopedExport, parseBillingSummary } from './member-account';

export const outcomes = {
  export_ready:'Reviewed account subset authorized',
  eligibility_review_recorded:'Eligibility review recorded; verification still required',
  privacy_review_recorded:'Privacy review recorded; no external delivery',
  billing_review_recorded:'Billing review recorded; provider not verified',
  cancellation_recorded_locally:'Cancellation is recorded locally; provider confirmation still required',
  cancellation_unconfirmed:'Cancellation is not confirmed; no payment action performed',
} as const;
type Outcome=keyof typeof outcomes;
const validOutcome=(v:unknown):v is Outcome=>typeof v==='string'&&Object.prototype.hasOwnProperty.call(outcomes,v);
export const caseUuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const timestamp=(v:unknown):v is string=>typeof v==='string'&&v.length<40&&/^\d{4}-\d{2}-\d{2}T/.test(v)&&Number.isFinite(Date.parse(v));
const revision=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const matches=(kind:ReviewKind,outcome:Outcome)=>({full_data_access:['export_ready'],eligibility_review:['eligibility_review_recorded'],privacy_support:['privacy_review_recorded'],billing_support:['billing_review_recorded'],cancellation_review:['cancellation_recorded_locally','cancellation_unconfirmed']})[kind].includes(outcome);
export type CaseResult={caseId:string;targetId:string;kind:ReviewKind;revision:number;expiresAt:string;outcome:Outcome|null};
export function parseCase(value:unknown,expected:string,resolving:boolean):CaseResult|null{
  if(!record(value)||!caseUuid(value.caseId)||value.caseId!==expected||!caseUuid(value.targetId)||!validReviewKind(value.kind)||!revision(value.revision)||!timestamp(value.expiresAt))return null;
  if(resolving?(!validOutcome(value.outcome)||!matches(value.kind,value.outcome)):value.outcome!==null)return null;
  return {caseId:value.caseId,targetId:value.targetId,kind:value.kind,revision:value.revision,expiresAt:value.expiresAt,outcome:value.outcome as Outcome|null};
}
type Fulfillment={kind:ReviewKind;revision:number;outcome:Outcome;recordedAt:string;downloadAvailable:boolean;downloadExpiresAt:string|null};
export function parseFulfillments(value:unknown):Fulfillment[]|null {
  if(!Array.isArray(value)||value.length>5)return null;
  const rows:Fulfillment[]=[];
  for(const r of value){
    if(!record(r)||!validReviewKind(r.kind)||!revision(r.revision)||!validOutcome(r.outcome)||!matches(r.kind,r.outcome)||!timestamp(r.recordedAt)||typeof r.downloadAvailable!=='boolean'
      ||(r.outcome==='export_ready'?!timestamp(r.downloadExpiresAt):r.downloadExpiresAt!==null||r.downloadAvailable)||rows.some(x=>x.kind===r.kind))return null;
    rows.push({kind:r.kind,revision:r.revision,outcome:r.outcome,recordedAt:r.recordedAt,downloadAvailable:r.downloadAvailable,downloadExpiresAt:r.downloadExpiresAt as string|null});
  }
  return rows;
}
const fields={weightEntries:['id','weightKg','recordedAt'],bodyMeasurements:['id','type','value','recordedAt'],waterLogs:['id','amountMl','loggedAt'],dailyCheckIns:['id','date','mood','energy','hunger','sleepQuality','stress']} as const;
const excluded=['unreviewed legacy fields and records','shared or third-party data','free text','media and storage data','provider identifiers','authentication credentials','backup and audit records'];
function exact(v:unknown,keys:readonly string[]):boolean{
 return record(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k)&&(v[k]===null||typeof v[k]==='string'||typeof v[k]==='boolean'||(typeof v[k]==='number'&&Number.isFinite(v[k]))));
}
export function parseReviewedExport(v:unknown,actor:string):Record<string,unknown>|null{
 if(!record(v)||v.schemaVersion!==1||v.scope!=='reviewed_account_subset'||v.memberId!==actor||!timestamp(v.generatedAt)||!caseUuid(actor)
 ||(v.profile!==null&&!exact(v.profile,['firstName','lastName','displayName','timezone']))
 ||JSON.stringify(v.excludedCategories)!==JSON.stringify(excluded))return null;
 const foundation=scopedExport(v.trackingFoundation,actor),billing=parseBillingSummary(v.billingSummary);
 if(!foundation||!billing)return null;
 let count=0;
 for(const key of Object.keys(fields) as (keyof typeof fields)[]){
  const data=v[key];if(!Array.isArray(data)||!data.every(row=>exact(row,fields[key])))return null;count+=data.length;
 }
 if(count>5000)return null;
 return {schemaVersion:1,scope:'reviewed_account_subset',generatedAt:v.generatedAt,memberId:actor,trackingFoundation:foundation,profile:v.profile,
 weightEntries:v.weightEntries,bodyMeasurements:v.bodyMeasurements,waterLogs:v.waterLogs,dailyCheckIns:v.dailyCheckIns,billingSummary:billing,excludedCategories:excluded};
}
