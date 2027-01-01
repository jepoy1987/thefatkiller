export const reviewKinds = {
  full_data_access: 'Full data access or export review', eligibility_review: 'Eligibility or correction review',
  privacy_support: 'Privacy support', billing_support: 'Billing support', cancellation_review: 'Subscription cancellation review',
} as const;
export type ReviewKind = keyof typeof reviewKinds;
export const validReviewKind = (v: unknown): v is ReviewKind =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(reviewKinds, v);
type Review = {kind: ReviewKind; state: 'queued_local' | 'withdrawn'; revision: number; requestedAt: string; updatedAt: string};
type Billing = {kind: 'none'} | {kind: 'current' | 'historical'; plan: string; status: string; periodEnd: string | null; cancelAtPeriodEnd: boolean; recordUpdatedAt: string};
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const timestamp = (v: unknown): v is string => typeof v === 'string' && v.length < 40 && /^\d{4}-\d{2}-\d{2}T/.test(v) && Number.isFinite(Date.parse(v));
export function parseReviewStatus(v: unknown): Review[] | null {
  if (!Array.isArray(v) || v.length > Object.keys(reviewKinds).length) return null;
  const result: Review[] = [];
  for (const item of v) {
    if (!record(item) || !validReviewKind(item.kind) || (item.state !== 'queued_local' && item.state !== 'withdrawn') ||
      typeof item.revision !== 'number' || !Number.isSafeInteger(item.revision) || item.revision < 1 ||
      !timestamp(item.requestedAt) || !timestamp(item.updatedAt) || result.some(r => r.kind === item.kind)) return null;
    result.push({kind:item.kind,state:item.state,revision:item.revision,requestedAt:item.requestedAt,updatedAt:item.updatedAt});
  }
  return result;
}
export function parseBillingSummary(v: unknown): Billing | null {
  if (!record(v)) return null;
  if (v.kind === 'none') return {kind:'none'};
  if ((v.kind !== 'current' && v.kind !== 'historical') || typeof v.plan !== 'string' || !v.plan || v.plan.length > 80 ||
      typeof v.status !== 'string' || !['active','trialing','past_due','incomplete','canceled','expired'].includes(v.status) ||
      (v.kind === 'current') !== ['active','trialing','past_due','incomplete'].includes(v.status) ||
      (v.periodEnd !== null && !timestamp(v.periodEnd)) || typeof v.cancelAtPeriodEnd !== 'boolean' || !timestamp(v.recordUpdatedAt)) return null;
  return {kind:v.kind,plan:v.plan,status:v.status,periodEnd:v.periodEnd,cancelAtPeriodEnd:v.cancelAtPeriodEnd,recordUpdatedAt:v.recordUpdatedAt};
}
export function parseExpectedRevision(v: FormDataEntryValue | null): number | null | undefined {
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !/^[1-9]\d{0,15}$/.test(v)) return undefined;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : undefined;
}
export function formatRecordedDate(value: string): string {
  return new Intl.DateTimeFormat('en', { dateStyle:'medium', timeZone:'UTC' }).format(new Date(value));
}
const exportFields = {
  trackingReceipts:['revision','policyId','kind','digest','recordedAt'],
  checkIns:['date','recordedAt'],
  optionalChoices:['feature','documentId','generation','digest','baseRevision','granted','revision'],
  optionalReceipts:['feature','revision','documentId','generation','digest','granted','recordedAt'],
  reviewRequests:['kind','state','revision','requestedAt','updatedAt'],
} as const;
const exportArrays = Object.keys(exportFields) as (keyof typeof exportFields)[];
const stateFields=['ageStatus','agePolicy','ageCheckedAt','policyId','termsDigest','privacyDigest','processingDigest','setupComplete','revision'];
function exactPrimitiveRecord(v:unknown,fields:readonly string[]):boolean {
  return record(v) && Object.keys(v).length===fields.length && fields.every(key=>
    Object.prototype.hasOwnProperty.call(v,key) && (v[key]===null || typeof v[key]==='string' || typeof v[key]==='boolean' || (typeof v[key]==='number' && Number.isSafeInteger(v[key]))));
}
// The database explicitly projects each record; enforce top-level scope and
// identity before returning bytes. Never forward unrelated top-level fields.
export function scopedExport(value: unknown, memberId: string): Record<string, unknown> | null {
  if (!record(value) || value.schemaVersion !== 1 || value.scope !== 'tracking_foundation_only' ||
    value.memberId !== memberId || !timestamp(value.generatedAt) ||
    (value.eligibilityAndConsent !== null && !exactPrimitiveRecord(value.eligibilityAndConsent,stateFields))) return null;
  let total = value.eligibilityAndConsent === null ? 0 : 1;
  for (const key of exportArrays) {
    if (!Array.isArray(value[key]) || !(value[key] as unknown[]).every(row=>exactPrimitiveRecord(row,exportFields[key]))) return null;
    total += (value[key] as unknown[]).length;
  }
  if (total > 5000) return null;
  return {schemaVersion:1,scope:'tracking_foundation_only',generatedAt:value.generatedAt,memberId,
    eligibilityAndConsent:value.eligibilityAndConsent,trackingReceipts:value.trackingReceipts,checkIns:value.checkIns,
    optionalChoices:value.optionalChoices,optionalReceipts:value.optionalReceipts,reviewRequests:value.reviewRequests};
}
