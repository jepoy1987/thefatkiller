import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {compare} from './web-cached-artifact-comparison.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
function fixture(t) {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'tfk-cache-compare-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const roots=['a','b'].map(x=>path.join(temp,x));for(const r of roots)fs.mkdirSync(r);
  function evidence(root,text='same'){
    const apps={};
    for(const app of ['web','website']){
      const rel='apps/'+app+'/.next/BUILD_ID',p=path.join(root,rel);
      fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,text,{mode:0o600});
      const row={path:rel,bytes:Buffer.byteLength(text),mode:0o600,sha256:sha(text)};
      apps[app]={buildId:'same',artifacts:[row],traces:[{path:'trace',mappingSha256:'x'}],
        traceTargets:[{path:'target',sha256:'x'}],traceDirectories:[{path:'dir',sha256:'x'}]};
    }
    return {source:{sha256:'source'},installed:{sha256:'install'},toolchain:{node:'pinned'},apps};
  }
  return {roots,evidence};
}
test('exact cache-backed result is never release authorization',t=>{
  const {roots,evidence}=fixture(t);const a=evidence(roots[0]),b=evidence(roots[1]);
  const result=compare(a,b,...roots);
  assert.equal(result.exactCacheBackedByteGatePass,true);
  assert.equal(result.releaseReady,false);
});
test('byte differences remain blocked rather than normalized',t=>{
  const {roots,evidence}=fixture(t);const a=evidence(roots[0]),b=evidence(roots[1],'different');
  const result=compare(a,b,...roots);
  assert.equal(result.exactCacheBackedByteGatePass,false);
  assert.equal(result.apps.web.byteDifferences,1);
});
test('tampered, extra, wrong-input and missing artifacts fail closed',t=>{
  const {roots,evidence}=fixture(t);const a=evidence(roots[0]),b=evidence(roots[1]);
  assert.throws(()=>compare(a,{...b,source:{sha256:'different'}},...roots));
  const file=path.join(roots[1],'apps/web/.next/BUILD_ID');
  fs.writeFileSync(file,'evil');assert.throws(()=>compare(a,b,...roots));
  fs.writeFileSync(file,'same');fs.writeFileSync(path.join(roots[1],'extra'),'x');
  assert.throws(()=>compare(a,b,...roots));fs.unlinkSync(path.join(roots[1],'extra'));
  fs.unlinkSync(file);assert.throws(()=>compare(a,b,...roots));
});
