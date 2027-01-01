import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readPhotoRequestBody } from '../server/food-photo/request-body.ts';

const makeRequest = (body, opts = {}) => new Request('https://preview.example.test/nutrition/photo/analyze',{
  method:'POST', body, duplex:'half', ...opts,
});
const stream = (parts) => new ReadableStream({start(c){for(const part of parts)c.enqueue(part);c.close();}});
const bytes = (...parts) => new Uint8Array(parts);

test('valid multipart form survives the body reader unchanged',async()=>{
  const data=new FormData();data.set('analysis_id','synthetic');data.set('photo',new Blob([bytes(1,2,3)],{type:'image/jpeg'}),'synthetic.jpg');
  const req=makeRequest(data);
  const type=req.headers.get('content-type');
  const result=await readPhotoRequestBody(req,4096);
  assert.equal(result.ok,true);
  const decoded=await new Response(result.bytes,{headers:{'content-type':type}}).formData();
  assert.equal(decoded.get('analysis_id'),'synthetic');
  assert.deepEqual(new Uint8Array(await decoded.get('photo').arrayBuffer()),bytes(1,2,3));
});
test('exact declared length and exact maximum accepted; fragmented bytes preserved',async()=>{
  const r=await readPhotoRequestBody(makeRequest(stream([bytes(1,2),bytes(3,4)]),{headers:{'content-length':'4'}}),4);
  assert.deepEqual(r,{ok:true,bytes:bytes(1,2,3,4)});
});
test('declared oversized or actual oversized body rejected',async()=>{
  assert.equal((await readPhotoRequestBody(makeRequest(bytes(1),{headers:{'content-length':'5'}}),4)).status,413);
  assert.equal((await readPhotoRequestBody(makeRequest(stream([bytes(1,2),bytes(3,4,5)])),4)).status,413);
});
test('empty, truncated, inconsistent and invalid content lengths rejected',async()=>{
  for(const [body,length] of [[bytes(),null],[bytes(1),'0'],[bytes(1),'2'],[bytes(1,2),'1'],[bytes(1),'bogus']]){
    const req=makeRequest(body,length===null?{}:{headers:{'content-length':length}});
    assert.equal((await readPhotoRequestBody(req,4)).status,400);
  }
});
test('compressed uploads rejected, explicit identity accepted',async()=>{
  assert.equal((await readPhotoRequestBody(makeRequest(bytes(1),{headers:{'content-encoding':'gzip'}}),4)).status,415);
  assert.equal((await readPhotoRequestBody(makeRequest(bytes(1),{headers:{'content-encoding':'identity'}}),4)).ok,true);
});
test('zero-byte chunk flood stops and cancels without buffering a giant chunk list',async()=>{
  let canceled=false;let sent=0;
  const body=new ReadableStream({pull(c){sent++;c.enqueue(bytes());},cancel(){canceled=true;}});
  const result=await readPhotoRequestBody(makeRequest(body),4);
  assert.equal(result.status,413);assert.ok(canceled);assert.ok(sent<=8194);
});
test('stalled upload and a hung cancellation return a bounded sanitized timeout',async()=>{
  const body=new ReadableStream({pull(){return new Promise(()=>{});},cancel(){return new Promise(()=>{});}});
  const result=await readPhotoRequestBody(makeRequest(body),4,15);
  assert.equal(result.status,408);
});
test('abort during upload returns timeout and does not expose exception details',async()=>{
  const controller=new AbortController();
  const body=new ReadableStream({pull(){controller.abort();}});
  assert.equal((await readPhotoRequestBody(makeRequest(body,{signal:controller.signal}),4)).status,408);
  const broken=new ReadableStream({pull(c){c.error(new Error('PRIVATE DATA'));}});
  const r=await readPhotoRequestBody(makeRequest(broken),4);assert.equal(r.status,400);assert.doesNotMatch(r.error,/PRIVATE DATA/);
});
test('verified user, entitlement and staging feature guard run before reader and image worker',()=>{
  const src=readFileSync(new URL('../app/nutrition/photo/analyze/route.ts',import.meta.url),'utf8');
  const body=src.indexOf('await readPhotoRequestBody(request');
  for(const check of ['request.headers.get(\'origin\')','await client.auth.getUser()','hasFeature(await getCurrentEntitlements(client)','foodPhotoMode(process.env,user.id)']) assert.ok(src.indexOf(check)>=0&&src.indexOf(check)<body);
  assert.ok(body<src.indexOf('.formData()'));assert.ok(body<src.indexOf('await analyzeFoodPhoto('));
});
