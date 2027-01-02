import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {localBuildDeterminism} from '../packages/config/web-build-identity.mjs';
import {actualToolchain,verifyToolchain,installedTree,verifyInstalled} from './web-release-toolchain.mjs';
import {instrument,tfkOrdered,tfkAction} from './web-build-manifests.mjs';
import {buildEnvironment,classifyDifference,pairInputs,seedPreview,verifyPairInputs} from './web-independent-build.mjs';
const env={TFK_LOCAL_BUILD_DETERMINISM:'1',TFK_LOCAL_BUILD_INPUT_SHA256:'a'.repeat(64),NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:54321',NEXT_PUBLIC_SUPABASE_ANON_KEY:'local-placeholder',NEXT_PUBLIC_APP_URL:'http://127.0.0.1:3001',NEXT_PUBLIC_SITE_URL:'http://127.0.0.1:3001'};
test('default config unchanged',()=>assert.deepEqual(localBuildDeterminism('web',{}),{}));
test('deterministic app-specific ID and one worker only locally',async()=>{
 const a=localBuildDeterminism('web',env),b=localBuildDeterminism('website',env);
 assert.equal(await a.generateBuildId(),await localBuildDeterminism('web',env).generateBuildId());
 assert.notEqual(await a.generateBuildId(),await b.generateBuildId());
 assert.equal(a.experimental.cpus,1);
 assert.notEqual(await a.generateBuildId(),await localBuildDeterminism('web',{...env,TFK_LOCAL_BUILD_INPUT_SHA256:'b'.repeat(64)}).generateBuildId());
});
for(const [name,change] of [
 ['partial mode',{TFK_LOCAL_BUILD_DETERMINISM:undefined}],['wrong digest',{TFK_LOCAL_BUILD_INPUT_SHA256:'bad'}],
 ['hosted environment',{VERCEL:'1'}],['hosted CI',{GITHUB_ACTIONS:'true'}],
 ['nonloopback backend',{NEXT_PUBLIC_SUPABASE_URL:'https://example.invalid'}],
 ['non-synthetic key',{NEXT_PUBLIC_SUPABASE_ANON_KEY:'other'}],['nonloopback app',{NEXT_PUBLIC_APP_URL:'https://example.invalid'}]
])test('reject '+name,()=>assert.throws(()=>localBuildDeterminism('web',{...env,...change})));
test('reject wrong app',()=>assert.throws(()=>localBuildDeterminism('mobile',env)));
const pnpm=process.argv[2];
test('actual toolchain and pin rejection',()=>{
 const actual=actualToolchain(pnpm);
 assert.deepEqual(verifyToolchain(pnpm,actual),actual);
 assert.throws(()=>verifyToolchain(pnpm,{...actual,pnpmCoreSha256:'0'.repeat(64)}));
});
function fixture(t){
 const parent=fs.mkdtempSync(path.join(os.tmpdir(),'tfk-tree-fixture-'));t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
 const make=name=>{
  const root=path.join(parent,name),base=path.join(root,'node_modules/.pnpm');
  fs.mkdirSync(path.join(base,'pkg/.bin'),{recursive:true});
  fs.writeFileSync(path.join(base,'pkg/file'),'synthetic payload');
  fs.writeFileSync(path.join(base,'pkg/.bin/run'),'#!/bin/sh\n'+root+'/node_modules/.pnpm/pkg/file\n');
  fs.symlinkSync('pkg',path.join(base,'link'));
  return {root,base};
 };
 return [make('a'),make('longer-b')];
}
test('only exact generated checkout prefix normalized; full raw still differs',t=>{
 const [a,b]=fixture(t),x=installedTree(a.root),y=verifyInstalled(b.root,x.portable);
 assert.deepEqual(x.portable,y.portable);assert.notEqual(x.sha256,y.sha256);
});
test('package byte tamper rejected',t=>{
 const [a,b]=fixture(t),x=installedTree(a.root);
 fs.appendFileSync(path.join(b.base,'pkg/file'),'changed');
 assert.throws(()=>verifyInstalled(b.root,x.portable));
});
test('generated launcher code tamper rejected',t=>{
 const [a,b]=fixture(t),x=installedTree(a.root);
 fs.appendFileSync(path.join(b.base,'pkg/.bin/run'),'changed');
 assert.throws(()=>verifyInstalled(b.root,x.portable));
});
test('mode tamper rejected',t=>{
 const [a,b]=fixture(t),x=installedTree(a.root);
 fs.chmodSync(path.join(b.base,'pkg/file'),0o600);
 assert.throws(()=>verifyInstalled(b.root,x.portable));
});
test('outside symlink rejected',t=>{
 const [a]=fixture(t);
 fs.symlinkSync('/tmp',path.join(a.base,'escape'));
 assert.throws(()=>installedTree(a.root));
});
test('JSON object ordering diagnostic only',()=>assert.equal(classifyDifference('x.json','{"a":1,"b":2}','{"b":2,"a":1}'),'json-object-order'));
test('array ordering not normalized',()=>assert.equal(classifyDifference('x.json','[1,2]','[2,1]'),'other-exact-difference'));
test('exact known client wrapper comparison',()=>{
 const prefix='globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});globalThis.__RSC_MANIFEST["/page"]=';
 assert.equal(classifyDifference('x_client-reference-manifest.js',prefix+'{"a":1,"b":2}',prefix+'{"b":2,"a":1}'),'client-reference-object-order');
 assert.equal(classifyDifference('x_client-reference-manifest.js',prefix+'{"a":1}',prefix+'{"a":2}'),'other-exact-difference');
});
test('preview credential diagnostic requires all fresh values and unchanged other data',()=>{
 const v=c=>({preview:{previewModeId:c.repeat(32),previewModeSigningKey:c.repeat(64),previewModeEncryptionKey:c.repeat(64)},routes:{a:1}});
 assert.equal(classifyDifference('apps/web/.next/prerender-manifest.json',JSON.stringify(v('a')),JSON.stringify(v('b'))),'fresh-preview-credentials-only');
 assert.equal(classifyDifference('apps/web/.next/prerender-manifest.json',JSON.stringify(v('a')),JSON.stringify({...v('b'),routes:{a:2}})),'other-exact-difference');
});
test('leading HTML identifier diagnostic only',()=>assert.equal(classifyDifference('x.html','<!DOCTYPE html><!--aaaaaaaaaaa--><p>x</p>','<!DOCTYPE html><!--bbbbbbbbbbb--><p>x</p>'),'leading-html-identifier-only'));
test('HTML body mutation not normalized',()=>assert.equal(classifyDifference('x.html','<!DOCTYPE html><!--aaaaaaaaaaa--><p>x</p>','<!DOCTYPE html><!--bbbbbbbbbbb--><p>y</p>'),'other-exact-difference'));
test('missing or additional artifacts fail classification',()=>assert.equal(classifyDifference('x.js',undefined,'x'),'missing-or-extra'));


test('fresh per-app inputs, private preview seed, no existing build reuse',t=>{
 const a=pairInputs(),b=pairInputs();
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tfk-inputs-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const tokens=new Set();
 for(const pair of [a,b])for(const input of Object.values(pair)){
   tokens.add(input.action);
   for(const value of Object.values(input.preview))tokens.add(value);
 }
 assert.equal(tokens.size,16);
 seedPreview(dir,a.web);
 const p=path.join(dir,'.next/cache/.previewinfo');
 assert.equal(fs.statSync(p).mode&0o077,0);
 assert.deepEqual(JSON.parse(fs.readFileSync(p)),{...a.web.preview,expireAt:a.web.expireAt});
 assert.throws(()=>seedPreview(dir,b.web));
});

test('verify both actual output bindings and reject ignored preview cache or action key',t=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'tfk-bind-')));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const inputs=pairInputs();
 for(const [app,input] of Object.entries(inputs)){
   const dir=path.join(root,'apps',app,'.next');
   fs.mkdirSync(path.join(dir,'server'),{recursive:true});
   const data={node:{},edge:{},encryptionKey:input.action};
   fs.writeFileSync(path.join(dir,'prerender-manifest.json'),JSON.stringify({preview:input.preview}));
   fs.writeFileSync(path.join(dir,'server/server-reference-manifest.json'),JSON.stringify(data));
   data.encryptionKey='process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY';
   fs.writeFileSync(path.join(dir,'server/server-reference-manifest.js'),'self.__RSC_SERVER_MANIFEST='+JSON.stringify(JSON.stringify(data)));
 }
 const result=verifyPairInputs(root,inputs);
 assert.equal(result.expectedPreviewInputsChecked,true);
 assert.equal(result.expectedActionInputsChecked,true);
 assert.equal(JSON.stringify(result).includes(inputs.web.preview.previewModeId),false);
 assert.throws(()=>verifyPairInputs(root,{...inputs,web:{...inputs.web,preview:inputs.website.preview}}),/Preview inputs/);
 assert.throws(()=>verifyPairInputs(root,{...inputs,web:{...inputs.web,action:inputs.website.action}}),/Action key/);
});

test('lookup ordering preserves values, array order, and original inputs',()=>{
 const input={z:[2,1],a:{z:1,a:2},['__proto__']:'literal'};
 const result=tfkOrdered(input);
 assert.deepEqual(Object.keys(result),['__proto__','a','z']);
 assert.deepEqual(result,input);
 assert.equal(result.z,input.z);
 assert.deepEqual(Object.keys(input),['z','a','__proto__']);
 assert.throws(()=>tfkOrdered([2,1]));
});

test('action metadata is stable and preserves unknown fields',()=>{
 const action={workers:{z:1,a:2},layer:{z:'client',a:'server'},extra:[3,1]};
 const result=tfkAction(action);
 assert.deepEqual(result,action);
 for(const key of ['workers','layer'])assert.deepEqual(Object.keys(result[key]),['a','z']);
 assert.deepEqual(result.extra,[3,1]);
});

test('pinned emitter accepts only reviewed Next sources and synthetic builds',()=>{
 assert.throws(()=>instrument('index.js',Buffer.from('unknown')),/Unreviewed/);
 const env=buildEnvironment(pairInputs().web);
 assert.match(env.NODE_OPTIONS,/^--import=file:.*web-build-manifests\.mjs$/);
 assert.equal(env.TFK_MANIFEST_EMITTER,'1');
 const child=spawnSync(process.execPath,['-e',''],{env:{...env,VERCEL:'1'},encoding:'utf8'});
 assert.notEqual(child.status,0);
 assert.match(child.stderr,/Synthetic local builds only/);
});

test('local webpack uses wider deterministic IDs and fails on collision',()=>{
 class Plugin{constructor(options){this.options=options;}}
 const config={optimization:{},plugins:[]};
 const local=localBuildDeterminism('web',env);
 assert.equal(local.webpack(config,{webpack:{ids:{DeterministicModuleIdsPlugin:Plugin}}}),config);
 assert.equal(config.optimization.moduleIds,false);
 assert.deepEqual(config.plugins[0].options,{maxLength:9,fixedLength:true,failOnConflict:true});
 assert.equal(localBuildDeterminism('web',{}).webpack,undefined);
});
