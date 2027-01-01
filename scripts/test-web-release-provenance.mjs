// Synthetic artifact/signature tests; no app code or provider calls.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash,generateKeyPairSync} from 'node:crypto';
import {canonicalJSON,createEvidence,signEvidence,verifyEvidence,keyFingerprint} from './web-release-provenance.mjs';
const [pnpm]=process.argv.slice(2);
if(!pnpm||!path.isAbsolute(pnpm))throw new Error('Provide absolute trusted pnpm 9.15.0 entrypoint');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'tfk-provenance-test-'));
const root=path.join(temp,'checkout');
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const fingerprint=keyFingerprint(publicKey);
const other=generateKeyPairSync('ed25519');
function put(rel,value){const file=path.join(root,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value));}
function unlink(rel){fs.unlinkSync(path.join(root,rel))}
function link(rel,target){fs.symlinkSync(target,path.join(root,rel))}
function pass(name){console.log('PASS '+name)}
const pkg='node_modules/.pnpm/fixture@1.0.0/node_modules/fixture';
try{
  put('package.json',{packageManager:'pnpm@9.15.0'});
  for(const f of ['pnpm-lock.yaml','pnpm-workspace.yaml','tsconfig.base.json','turbo.json','vercel.json'])put(f,'synthetic fixture');
  put('apps/mobile/package.json',{name:'fixture-mobile'});
  put('packages/config/package.json',{name:'fixture-config'});
  put('node_modules/.modules.yaml','layoutVersion: 5\nnodeLinker: isolated\npackageManager: pnpm@9.15.0\n');
  put(pkg+'/package.json',{name:'fixture',version:'1.0.0'});
  put(pkg+'/directory/inside.js','traced directory file');put(pkg+'/one.js','identical fixture bytes');put(pkg+'/two.js','identical fixture bytes');link(pkg+'/linked.js','one.js');
  for(const app of ['web','website']){
    const base='apps/'+app;
    put(base+'/package.json',{name:'fixture-'+app});
    put(base+'/public/icon.txt','asset');
    put(base+'/.next/BUILD_ID','synthetic-build-id');
    put(base+'/.next/routes-manifest.json',{routes:[]});
    put(base+'/.next/required-server-files.json',{files:['.next/BUILD_ID','.next/routes-manifest.json','.next/required-server-files.json']});
    put(base+'/.next/static/chunks/app.js','export const fixture = true;');
    put(base+'/.next/next-server.js.nft.json',{files:['../../../'+pkg+'/linked.js','../../../'+pkg+'/directory']});
  }
  const evidence=createEvidence(root,pnpm),envelope=signEvidence(evidence,privateKey);
  const verify=(proof=envelope,key=publicKey,pin=fingerprint)=>verifyEvidence(root,pnpm,proof,key,pin);
  assert.ok(verify().verified);pass('signed exact evidence verified');
  assert.equal(canonicalJSON(createEvidence(root,pnpm)),canonicalJSON(evidence));pass('repeat canonical evidence identical');
  const reordered={z:[2,1],a:{y:1,x:2}};
  assert.equal(canonicalJSON(reordered),canonicalJSON({a:{x:2,y:1},z:[2,1]}));
  assert.notEqual(canonicalJSON(reordered),canonicalJSON({a:{x:2,y:1},z:[1,2]}));pass('only object order canonicalized; array order retained');
  assert.throws(()=>verify(envelope,other.publicKey,fingerprint));assert.throws(()=>verify(envelope,other.publicKey,keyFingerprint(other.publicKey)));pass('untrusted or substituted public key denied');
  assert.throws(()=>verify(envelope,publicKey,'0'.repeat(64)));pass('incorrect independent fingerprint denied');
  const changed=structuredClone(envelope);changed.statement.apps.web.artifacts[0].sha256='0'.repeat(64);
  changed.statementSha256=createHash('sha256').update(canonicalJSON(changed.statement)).digest('hex');
  assert.throws(()=>verify(changed));pass('changed signed statement with recomputed digest denied');
  const bad=structuredClone(envelope);bad.signature=Buffer.alloc(64).toString('base64');
  assert.throws(()=>verify(bad));pass('forged signature denied');
  function mutate(name,doIt,undo){
    doIt();try{assert.throws(()=>verify());pass(name);}finally{undo();}
  }
  const chunk='apps/web/.next/static/chunks/app.js';
  mutate('changed exact emitted bytes denied',()=>put(chunk,'different'),()=>put(chunk,'export const fixture = true;'));
  mutate('additional artifact denied',()=>put('apps/web/.next/static/extra.js','extra'),()=>unlink('apps/web/.next/static/extra.js'));
  mutate('missing artifact denied',()=>unlink(chunk),()=>put(chunk,'export const fixture = true;'));
  mutate('modified public asset denied',()=>put('apps/website/public/icon.txt','tampered'),()=>put('apps/website/public/icon.txt','asset'));
  mutate('modified traced dependency denied',()=>put(pkg+'/one.js','tampered'),()=>put(pkg+'/one.js','identical fixture bytes'));
  mutate('repointed trace symlink denied even for identical bytes',()=>{unlink(pkg+'/linked.js');link(pkg+'/linked.js','two.js');},()=>{unlink(pkg+'/linked.js');link(pkg+'/linked.js','one.js');});
  mutate('changed file in traced directory denied',()=>put(pkg+'/directory/inside.js','tampered'),()=>put(pkg+'/directory/inside.js','traced directory file'));
  mutate('extra file in traced directory denied',()=>put(pkg+'/directory/extra.js','extra'),()=>unlink(pkg+'/directory/extra.js'));
  const outside=path.join(temp,'outside.js');fs.writeFileSync(outside,'synthetic');
  mutate('trace symlink escape denied',()=>{unlink(pkg+'/linked.js');link(pkg+'/linked.js',outside);},()=>{unlink(pkg+'/linked.js');link(pkg+'/linked.js','one.js');});
  mutate('symlink inside traced directory denied',()=>link(pkg+'/directory/escape.js',outside),()=>unlink(pkg+'/directory/escape.js'));
  const trace='apps/web/.next/next-server.js.nft.json';
  mutate('trace traversal denied',()=>put(trace,{files:['../../../../outside.js']}),()=>put(trace,{files:['../../../'+pkg+'/linked.js','../../../'+pkg+'/directory']}));
  mutate('lock change denied',()=>put('pnpm-lock.yaml','altered'),()=>put('pnpm-lock.yaml','synthetic fixture'));
  mutate('source change denied',()=>put('packages/config/package.json',{name:'altered'}),()=>put('packages/config/package.json',{name:'fixture-config'}));
  mutate('mobile importer denied',()=>fs.mkdirSync(path.join(root,'apps/mobile/node_modules')),()=>fs.rmdirSync(path.join(root,'apps/mobile/node_modules')));
  mutate('dotenv input denied',()=>put('apps/web/.env.local','synthetic=1'),()=>unlink('apps/web/.env.local'));
  put('apps/web/.next/cache/local.txt','non-release local cache');assert.ok(verify().verified);pass('explicitly excluded local build cache does not alter release evidence');
  assert.ok(verify().verified);pass('restored exact evidence accepted');
}finally{fs.rmSync(temp,{recursive:true,force:true});}
