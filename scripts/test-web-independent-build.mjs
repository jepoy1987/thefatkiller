import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {localBuildDeterminism} from '../packages/config/web-build-identity.mjs';
import {actualToolchain,verifyToolchain,installedTree,verifyInstalled} from './web-release-toolchain.mjs';
import {classifyDifference} from './web-independent-build.mjs';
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
