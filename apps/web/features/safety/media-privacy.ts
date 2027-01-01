import {caseUuid} from './review-fulfillment';
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const stamp=(v:unknown):v is string=>typeof v==='string'&&v.length<40&&/^\d{4}-\d{2}-\d{2}T/.test(v)&&Number.isFinite(Date.parse(v));
const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
type MediaItem={id:string;kind:'progress_photo'|'food_photo';size:number;expiresAt:string;remaining:number};
export function parseReviewedMediaManifest(v:unknown):MediaItem[]|null{
 if(!Array.isArray(v)||v.length>10)return null;
 const rows:MediaItem[]=[];let total=0;
 for(const item of v){
  if(!record(item)||!caseUuid(item.id)||rows.some(r=>r.id===item.id)||(item.kind!=='progress_photo'&&item.kind!=='food_photo')||!count(item.size)||item.size<57||item.size>1048576||!stamp(item.expiresAt)||!count(item.remaining)||item.remaining<1||item.remaining>2)return null;
  rows.push({id:item.id,kind:item.kind,size:item.size,expiresAt:item.expiresAt,remaining:item.remaining});total+=item.size;
 }
 return total<=5*1024*1024?rows:null;
}
const contextKeys=['ownAuthoredMessages','participations','clientVisibleGoals','clientVisibleNotes','ownNotifications','ownNotificationsRead'] as const;
const mediaKeys=['progressReferences','foodReferences','reviewedCopies','availableCopies'] as const;
const excluded=['third-party identities and shared record text','private coach records','AI generated content and inputs','unreviewed or expired media bytes','unreviewed legacy fields','external billing and authentication credentials','audit and backup records','large-volume export and human redaction review'];
function counts<K extends string>(v:unknown,keys:readonly K[]):Record<K,number>|null{
 if(!record(v)||Object.keys(v).length!==keys.length)return null;
 const result={} as Record<K,number>;
 for(const key of keys){if(!count(v[key]))return null;result[key]=v[key];}
 return result;
}
export function parseRedactedContext(v:unknown,actor:string):Record<string,unknown>|null{
 if(!record(v)||v.schemaVersion!==1||v.scope!=='redacted_privacy_context'||v.memberId!==actor||!caseUuid(actor)||!stamp(v.generatedAt)||v.fulfillmentComplete!==false||JSON.stringify(v.excludedCategories)!==JSON.stringify(excluded)||!record(v.identity)||Object.keys(v.identity).length!==2||(v.identity.createdAt!==null&&!stamp(v.identity.createdAt))||typeof v.identity.emailConfirmed!=='boolean')return null;
 const sharedContext=counts(v.sharedContext,contextKeys),mediaInventory=counts(v.mediaInventory,mediaKeys);
 if(!sharedContext||!mediaInventory||sharedContext.ownNotificationsRead>sharedContext.ownNotifications||mediaInventory.availableCopies>mediaInventory.reviewedCopies)return null;
 return {schemaVersion:1,scope:'redacted_privacy_context',memberId:actor,generatedAt:v.generatedAt,identity:{createdAt:v.identity.createdAt,emailConfirmed:v.identity.emailConfirmed},sharedContext,mediaInventory,fulfillmentComplete:false,excludedCategories:excluded};
}
