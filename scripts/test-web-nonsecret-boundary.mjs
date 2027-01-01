import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {canonicalJSON} from './web-release-provenance.mjs';
import {strictParse,canonicalTokens,compareArtifact,reconcile} from './web-nonsecret-boundary.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
const sha=x=>createHash('sha256').update(x).digest('hex');
const buf=s=>Buffer.from(s);
const check=(rel,a,b)=>compareArtifact(rel,buf(a),buf(b)).category;
const manifest='app-build-manifest.json';
const client='server/app/login/page_client-reference-manifest.js';
const server='server/server-reference-manifest.js';
const wrap=(s,k='"/login/page"')=>'globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});globalThis.__RSC_MANIFEST['+k+']='+s;
const sw=s=>'self.__RSC_SERVER_MANIFEST='+JSON.stringify(s);
const canonical=s=>canonicalTokens(strictParse(s));

test('object ordering diagnostic',()=>assert.equal(check(manifest,'{"b":2,"a":1}','{"a":1,"b":2}'),'manifest-object-order'));
test('nested object order and whitespace',()=>assert.equal(canonical('{"z":{"c":2,"b":1},"a": [1,2]}'),canonical('{"a":[1,2],"z":{"b":1,"c":2}}')));
test('duplicate decoded keys rejected',()=>assert.throws(()=>strictParse('{"a":1,"\\u0061":2}')));
test('duplicate nested keys rejected',()=>assert.throws(()=>strictParse('{"a":{"x":1,"x":1}}')));
test('trailing code rejected',()=>assert.throws(()=>strictParse('{"a":1};alert()')));
test('number token not rounded or normalized',()=>assert.equal(check(manifest,'{"a":9007199254740992}','{"a":9007199254740993}'),'blocked'));
test('number lexeme remains significant',()=>assert.equal(check(manifest,'{"a":1.0}','{"a":1}'),'blocked'));
test('string escape spelling significant',()=>assert.equal(check(manifest,'{"a":"\\u0061"}','{"a":"a"}'),'blocked'));
test('array order significant',()=>assert.equal(check(manifest,'{"a":[1,2]}','{"a":[2,1]}'),'blocked'));
test('property value change rejected',()=>assert.equal(check(manifest,'{"a":1}','{"a":2}'),'blocked'));
test('unknown JSON path never normalized',()=>assert.equal(check('custom.json','{"a":1,"b":2}','{"b":2,"a":1}'),'blocked'));
test('NFT never normalized',()=>assert.equal(check('server/app/a.nft.json','{"a":1,"b":2}','{"b":2,"a":1}'),'blocked'));
test('HTML identifier not masked',()=>assert.equal(check('server/app/a.html','<!DOCTYPE html><!--aaaaaaaaaaa--><p>x</p>','<!DOCTYPE html><!--bbbbbbbbbbb--><p>x</p>'),'blocked'));
test('exact client wrapper allowed',()=>assert.equal(check(client,wrap('{"a":1,"b":2}'),wrap('{"b":2,"a":1}')),'client-reference-object-order'));
test('client wrapper route key cannot change',()=>assert.equal(check(client,wrap('{"a":1}'),wrap('{"a":1}','"/different"')),'blocked'));
test('client wrapper executable suffix blocked',()=>assert.equal(check(client,wrap('{"a":1}'),wrap('{"a":1}')+';doSomething()'),'blocked'));
test('client nested duplicate keys blocked',()=>assert.equal(check(client,wrap('{"a":1}'),wrap('{"a":1,"a":1}')),'blocked'));
test('exact server wrapper allowed',()=>assert.equal(check(server,sw('{"a":1,"b":2}'),sw('{"b":2,"a":1}')),'server-reference-object-order'));
test('server action record change blocked',()=>assert.equal(check(server,sw('{"node":{"action":"a"}}'),sw('{"node":{"action":"b"}}')),'blocked'));
test('server wrapper code suffix blocked',()=>assert.equal(check(server,sw('{"a":1}'),sw('{"a":1}')+';doSomething()'),'blocked'));
test('invalid UTF8 blocked',()=>assert.equal(compareArtifact(manifest,buf('{"a":1}'),Buffer.from([0xff])).category,'blocked'));
test('depth limit enforced',()=>assert.throws(()=>strictParse('['.repeat(130)+'0'+']'.repeat(130))));
const preview=(seed)=>({previewModeId:sha(seed+'id').slice(0,32),previewModeSigningKey:sha(seed+'sign'),previewModeEncryptionKey:sha(seed+'encrypt')});
const pre=(seed,rest={routes:{a:1}})=>JSON.stringify({...rest,preview:preview(seed)});
test('only valid fresh preview values allowed',()=>assert.equal(check('prerender-manifest.json',pre('a'),pre('b')),'preview-fields-fresh-only'));
test('same preview keys do not pass freshness',()=>assert.equal(check('prerender-manifest.json',pre('a'),pre('a')),'blocked'));
test('one reused preview field blocked',()=>{
 const x=JSON.parse(pre('a')),y=JSON.parse(pre('b'));y.preview.previewModeId=x.preview.previewModeId;
 assert.equal(check('prerender-manifest.json',JSON.stringify(x),JSON.stringify(y)),'blocked');
});
test('preview extra property rejected',()=>{const x=JSON.parse(pre('b'));x.preview.other='unexpected';assert.throws(()=>check('prerender-manifest.json',pre('a'),JSON.stringify(x)));});
test('preview invalid length rejected',()=>{const x=JSON.parse(pre('b'));x.preview.previewModeId='ab';assert.throws(()=>check('prerender-manifest.json',pre('a'),JSON.stringify(x)));});
test('preview route change blocked',()=>assert.equal(check('prerender-manifest.json',pre('a'),pre('b',{routes:{a:2}})),'blocked'));
test('preview credential in another file cannot be masked',()=>assert.equal(check(manifest,pre('a'),pre('b')),'blocked'));

function fixture(t,opts={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'tfk-boundary-fixture-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const pinPath=path.join(here,'web-release-toolchain-pin.json'),pin=JSON.parse(fs.readFileSync(pinPath)),pinSha256=sha(fs.readFileSync(pinPath)),runnerSha256=sha(fs.readFileSync(path.join(here,'web-independent-build.mjs')));
 const source={files:['fixture'],sha256:sha(canonicalJSON(['fixture'])),lockSha256:pin.lockSha256},installed={manager:'pnpm@9.15.0',folders:['fixture'],manifests:['fixture'],sha256:sha(canonicalJSON({dirs:['fixture'],manifests:['fixture']}))};
 const input=sha(canonicalJSON({source:source.sha256,toolchain:pin.toolchain,pinSha256,runnerSha256,environment:'local-loopback-utc-c-cpus1'})),ev={},summary={};
 const record=(p,data,mode=0o644)=>({path:p,bytes:Buffer.byteLength(data),mode,sha256:sha(data)});
 for(const label of ['a','b']){
   const snap=path.join(root,label+'-artifacts');fs.mkdirSync(snap);
   const evidence={schema:1,scope:'local-synthetic-web-only-not-release-authority',buildContract:{local:true},source,installed,toolchain:pin.toolchain,apps:{}};
   for(const app of ['web','website']){
     const prePath='apps/'+app+'/.next/',id='tfk-local-'+app+'-'+input,artifactList=[],variant=opts.identical?'a':label;
     const content={
       BUILD_ID:id,'app-build-manifest.json':variant==='a'?'{"a":1,"b":2}':'{"b":2,"a":1}',
       'prerender-manifest.json':pre(opts.reuseAcrossApps?variant:variant+app),
       'server/app/login/page_client-reference-manifest.js':variant==='a'?wrap('{"a":1,"b":2}'):wrap('{"b":2,"a":1}'),
       'server/app/page.js.nft.json':'{"files":["fixture"]}', 'server/app/page.js':'synthetic',
     };
     if(opts.semanticChange&&label==='b'&&app==='web')content['app-build-manifest.json']='{"a":2,"b":1}';
     if(opts.unknownChange&&label==='b'&&app==='web')content['server/app/page.js']='changed';
     if(opts.duplicateKeys&&label==='b'&&app==='web')content['app-build-manifest.json']='{"a":1,"b":2,"b":2}';
     if(opts.idMismatch&&label==='b'&&app==='web')content.BUILD_ID='wrong';
     for(const [rel,data] of Object.entries(content)){
       const p=prePath+rel,mode=opts.modeChange&&label==='b'&&app==='web'&&rel==='app-build-manifest.json'?0o600:0o644;
       const file=path.join(snap,p);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data,{mode});fs.chmodSync(file,mode);
       artifactList.push(record(p,data,mode));
     }
     const traced=artifactList.find(r=>r.path.endsWith('_client-reference-manifest.js'));
     const traces=[{path:prePath+'server/app/page.js.nft.json',references:1,mappingSha256:(opts.mappingChange&&label==='b'?'c':'b').repeat(64)}];
     const traceTargets=[opts.traceBindingMismatch&&label==='b'?{...traced,sha256:'d'.repeat(64)}:traced,record('node_modules/.pnpm/fixture/file',opts.externalTraceDiff&&label==='b'?'different':'same')];
     const traceDirectories=[{path:'node_modules/.pnpm/fixture',mode:0o755,files:1,sha256:(opts.directoryChange&&label==='b'?'c':'b').repeat(64)}];
     evidence.apps[app]={buildId:id,artifacts:artifactList,traces,traceTargets,traceDirectories,artifactSha256:sha(canonicalJSON(artifactList)),traceSha256:sha(canonicalJSON({traces,traceTargets,traceDirectories}))};
   }
   ev[label]=evidence;
   fs.writeFileSync(path.join(root,label+'-evidence.json'),JSON.stringify(evidence));
 }
 const diff=(a,b)=>a.filter((r,i)=>canonicalJSON(r)!==canonicalJSON(b[i])).length;
 for(const app of ['web','website']){
   const a=ev.a.apps[app],b=ev.b.apps[app];
   summary[app]={artifactsA:a.artifacts.length,artifactsB:b.artifacts.length,rawDifferences:diff(a.artifacts,b.artifacts),traceMappingDifferences:diff(a.traces,b.traces),traceFileDifferences:diff(a.traceTargets,b.traceTargets),traceDirectoryDifferences:diff(a.traceDirectories,b.traceDirectories),buildIdEqual:true};
 }
 const report={scope:'local-only-strict-byte-gate',inputSha256:input,sourceFiles:1,independentInstalls:2,toolchainVerified:true,exactInstalledMatch:true,runnerSha256,pinSha256,virtualStore:{portable:pin.installedTree,sha256:'a'.repeat(64),bytes:1},apps:summary,exactGatePass:!!opts.identical};
 if(opts.reportMismatch)report.apps.web.rawDifferences++;
 if(opts.badToolchain)report.virtualStore.portable={...pin.installedTree,sha256:'0'.repeat(64)};
 fs.writeFileSync(path.join(root,'report.json'),JSON.stringify(report));
 const pins={a:sha(fs.readFileSync(path.join(root,'a-evidence.json'))),b:sha(fs.readFileSync(path.join(root,'b-evidence.json'))),report:sha(fs.readFileSync(path.join(root,'report.json')))};
 return {root,pins,run:()=>reconcile(root,pins)};
}
test('positive structural gate never greenlights exact or release',t=>{const f=fixture(t),r=f.run();assert.equal(r.rawSnapshotFilesVerified,24);assert.equal(r.structuralComparisonPass,true);assert.equal(r.strictByteGatePass,false);assert.equal(r.releaseReady,false);assert(!JSON.stringify(r).includes(preview('aweb').previewModeId));});
for(const [name,opts] of [
 ['semantic change',{semanticChange:true}],['unknown file change',{unknownChange:true}],
 ['duplicate keys with valid repinned raw evidence',{duplicateKeys:true}],['cross-app preview reuse',{reuseAcrossApps:true}],
 ['mode change',{modeChange:true}],['unaccounted external trace',{externalTraceDiff:true}],
 ['trace mapping change',{mappingChange:true}],['trace directory change',{directoryChange:true}],
])test(name+' blocks structural and release gates',t=>{const r=fixture(t,opts).run();assert.equal(r.structuralComparisonPass,false);assert.equal(r.releaseReady,false);});
for(const [name,opts] of [
 ['trace/retained binding mismatch',{traceBindingMismatch:true}],['report metric mismatch',{reportMismatch:true}],
 ['actual build ID mismatch',{idMismatch:true}],['repinned wrong toolchain aggregate',{badToolchain:true}],
])test(name+' rejects',t=>assert.throws(()=>fixture(t,opts).run()));
test('raw file tamper rejects even if changes are serialization only',t=>{const f=fixture(t);fs.writeFileSync(path.join(f.root,'b-artifacts/apps/web/.next/app-build-manifest.json'),'{"a":1,"b":2}');assert.throws(f.run);});
test('extra file rejects',t=>{const f=fixture(t);fs.writeFileSync(path.join(f.root,'b-artifacts/apps/web/.next/extra'),'x');assert.throws(f.run);});
test('missing file rejects',t=>{const f=fixture(t);fs.unlinkSync(path.join(f.root,'b-artifacts/apps/web/.next/BUILD_ID'));assert.throws(f.run);});
test('symlink rejects even when target exact bytes',t=>{const f=fixture(t),p=path.join(f.root,'b-artifacts/apps/web/.next/BUILD_ID');fs.unlinkSync(p);fs.symlinkSync(path.join(f.root,'a-artifacts/apps/web/.next/BUILD_ID'),p);assert.throws(f.run);});
test('wrong evidence pin rejects',t=>{const f=fixture(t);assert.throws(()=>reconcile(f.root,{...f.pins,b:'0'.repeat(64)}));});

test('exact raw match with reused preview does not greenlight release',t=>{const r=fixture(t,{identical:true}).run();assert.equal(r.strictByteGatePass,true);assert.equal(r.structuralComparisonPass,false);assert.equal(r.releaseReady,false);});

test('shared inode hardlink rejects',t=>{const f=fixture(t),p=path.join(f.root,'b-artifacts/apps/web/.next/BUILD_ID');fs.unlinkSync(p);fs.linkSync(path.join(f.root,'a-artifacts/apps/web/.next/BUILD_ID'),p);assert.throws(f.run);});
