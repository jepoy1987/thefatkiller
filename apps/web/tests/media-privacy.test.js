const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const {createHash}=require('node:crypto');
function load(path,extra={}){
 const context={exports:{},Date,TextEncoder,Buffer,Response,Request,URLSearchParams,Headers,...extra};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
 return context.exports;
}
const account=load('features/safety/member-account.ts');
const review=load('features/safety/review-fulfillment.ts',{require:()=>account});
const privacy=load('features/safety/media-privacy.ts',{require:()=>review});
const media=load('server/privacy/reviewed-media.ts',{require:name=>name==='node:crypto'?{createHash}:review});
const boundary=load('features/safety/release-boundary.ts');
const owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',item='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const stamp='2027-01-01T16:00:00+00:00';
const bytes=Buffer.from('89504e470d0a1a0a0000000d4948445200000004000000040802000000269309290000001449444154789c630cc8eb618001260624809b0300413c0152efc24fe10000000049454e44ae426082','hex');
const payload={memberId:owner,id:item,mediaType:'image/png',size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),base64:bytes.toString('base64')};
const context={schemaVersion:1,scope:'redacted_privacy_context',memberId:owner,generatedAt:stamp,identity:{createdAt:stamp,emailConfirmed:true},sharedContext:{ownAuthoredMessages:1,participations:1,clientVisibleGoals:0,clientVisibleNotes:1,ownNotifications:2,ownNotificationsRead:1},mediaInventory:{progressReferences:1,foodReferences:0,reviewedCopies:1,availableCopies:1},fulfillmentComplete:false,excludedCategories:['third-party identities and shared record text','private coach records','AI generated content and inputs','unreviewed or expired media bytes','unreviewed legacy fields','external billing and authentication credentials','audit and backup records','large-volume export and human redaction review']};
test('manifest projects only opaque item metadata, validates bounds and uniqueness',()=>{
 const row={id:item,kind:'progress_photo',size:bytes.length,expiresAt:stamp,remaining:2,path:'private'};
 assert.equal(privacy.parseReviewedMediaManifest([row])[0].path,undefined);
 for(const bad of [[row,row],[{...row,size:1048577}],[{...row,remaining:0}],[{...row,kind:'avatar'}]])assert.equal(privacy.parseReviewedMediaManifest(bad),null);
});
test('redacted context validates exact nested count projection and incomplete scope',()=>{
 assert.equal(privacy.parseRedactedContext({...context,secret:'ignored'},owner).secret,undefined);
 for(const bad of [{...context,memberId:item},{...context,fulfillmentComplete:true},{...context,sharedContext:{...context.sharedContext,message:'SECRET'}},{...context,mediaInventory:{...context.mediaInventory,availableCopies:2}}])assert.equal(privacy.parseRedactedContext(bad,owner),null);
});
test('media bytes validate exact member, item, PNG structure, CRC, digest and bounds',()=>{
 assert.deepEqual(media.parseReviewedMedia(payload,owner,item),bytes);
 for(const bad of [{...payload,memberId:item},{...payload,id:owner},{...payload,sha256:'0'.repeat(64)},{...payload,mediaType:'text/html'},{...payload,base64:payload.base64+'A'},{...payload,size:1048577}])assert.equal(media.parseReviewedMedia(bad,owner,item),null);
 const corrupt=Buffer.from(bytes);corrupt[45]^=1;assert.equal(media.pngContainer(corrupt),false);
 assert.equal(media.pngContainer(Buffer.concat([bytes,Buffer.from('x')])),false);
});
test('request parser accepts only bounded single item ID and exact form type',async()=>{
 const req=(body,type='application/x-www-form-urlencoded')=>new Request('http://127.0.0.1:3000',{method:'POST',headers:{'content-type':type},body});
 assert.equal(await media.parseMediaRequest(req('itemId='+item)),item);
 assert.equal(await media.parseMediaRequest(req('itemId='+item+'&itemId='+item)),null);
 assert.equal(await media.parseMediaRequest(req('itemId='+item+'&path=other')),null);
 assert.equal(await media.parseMediaRequest(req('x'.repeat(129))),null);
 assert.equal(await media.parseMediaRequest(req('itemId='+item,'application/json')),null);
});
test('new paths allow POST only, legacy storage and admin remain quarantined',()=>{
 for(const path of ['/api/member/reviewed-media','/api/member/redacted-context']){
  assert.equal(boundary.releaseRouteDecision(path,'POST',true),'allow');
  for(const m of ['GET','HEAD','DELETE'])assert.equal(boundary.releaseRouteDecision(path,m,true),'deny');
  assert.equal(boundary.releaseRouteDecision(path+'/extra','POST',true),'deny');
 }
 assert.equal(boundary.releaseRouteDecision('/admin/support','GET',true),'setup');
 assert.equal(boundary.legacyFeatureAvailable(),false);
});
function fixture({local=true,user=owner,result=payload,error=null}={}){
 const calls=[];
 const route=load('app/api/member/reviewed-media/route.ts',{process:{env:{}},require(name){
  if(name.endsWith('/lib/supabase/server'))return {createClient:async()=>{calls.push('client');return {auth:{getUser:async()=>({data:{user:user?{id:user}:null},error:null})},rpc:async(name,args)=>{calls.push([name,args.p_item]);return {data:result,error}}}}};
  if(name.endsWith('/features/safety/foundation'))return {localSafetyFoundationEnabled:()=>local};
  if(name.endsWith('/server/privacy/reviewed-media'))return media;
  throw Error(name);
 }});
 const post=(origin='http://127.0.0.1:3000',body='itemId='+item)=>{const r=new Request('http://127.0.0.1:3000',{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded'},body});r.nextUrl={origin:'http://127.0.0.1:3000'};return route.POST(r);};
 return {post,calls,route};
}
test('local download is an exact no-store PNG attachment and fixed RPC',async()=>{
 const f=fixture(),r=await f.post();assert.equal(r.status,200);
 assert.match(r.headers.get('cache-control'),/no-store/);assert.equal(r.headers.get('content-type'),'image/png');assert.equal(r.headers.get('content-disposition'),'attachment; filename="tfk-reviewed-media.png"');
 assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes);
 assert.deepEqual(f.calls,['client',['tfk_member_reviewed_media',item]]);assert.equal(f.route.GET,undefined);
});
test('hosted/cross-origin/invalid body deny before client; wrong member and missing session fail',async()=>{
 const h=fixture({local:false});assert.equal((await h.post()).status,404);assert.deepEqual(h.calls,[]);
 const x=fixture();assert.equal((await x.post('https://outside.test')).status,403);assert.deepEqual(x.calls,[]);
 const bad=fixture();assert.equal((await bad.post(undefined,'itemId=invalid')).status,400);assert.deepEqual(bad.calls,[]);
 assert.equal((await fixture({user:null}).post()).status,401);
 assert.equal((await fixture({result:{...payload,memberId:item}}).post()).status,503);
 assert.equal((await fixture({error:{code:'42501'}}).post()).status,403);
});
