// Independent offline builds, canonical work path; strict byte gate never normalizes.
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkCredentials} from './web-selected-candidate.mjs';
import {sourceInventory,createEvidence,canonicalJSON} from './web-release-provenance.mjs';
import {fileHash,sha256,verifyToolchain,verifyInstalled} from './web-release-toolchain.mjs';
const script=fileURLToPath(import.meta.url), repo=path.dirname(path.dirname(script));
const pinPath=path.join(path.dirname(script),'web-release-toolchain-pin.json');
const pin=JSON.parse(fs.readFileSync(pinPath,'utf8'));
const read=p=>fs.readFileSync(p,'utf8');
const eq=(a,b)=>canonicalJSON(a)===canonicalJSON(b);
const diff=(a,b)=>[...new Set([...a.keys(),...b.keys()])].sort().filter(x=>!a.has(x)||!b.has(x)||!eq(a.get(x),b.get(x)));
const records=a=>new Map(a.map(x=>[x.path,x]));

export function classifyDifference(rel,a,b){
  if(a===undefined||b===undefined)return 'missing-or-extra';
  if(rel.endsWith('.json')){
    try{
      const x=JSON.parse(a),y=JSON.parse(b);
      if(eq(x,y))return 'json-object-order';
      if(rel.endsWith('/prerender-manifest.json')){
        const keys=['previewModeId','previewModeSigningKey','previewModeEncryptionKey'];
        const valid=v=>v&&eq(Object.keys(v).sort(),[...keys].sort())&&keys.every((k,i)=>typeof v[k]==='string'&&new RegExp('^[a-f0-9]{'+(i===0?32:64)+'}$').test(v[k]));
        if(valid(x.preview)&&valid(y.preview)&&keys.every(k=>x.preview[k]!==y.preview[k])){
          if(eq({...x,preview:null},{...y,preview:null}))return 'fresh-preview-credentials-only';
        }
      }
    }catch{}
  }
  if(rel.endsWith('_client-reference-manifest.js')){
    const parse=v=>{const m=v.match(/^globalThis\.__RSC_MANIFEST=\(globalThis\.__RSC_MANIFEST\|\|\{\}\);globalThis\.__RSC_MANIFEST\[("(?:[^"\\]|\\.)*")\]=(\{.*\});?\s*$/s);if(!m)throw Error('Unsupported wrapper');return [JSON.parse(m[1]),JSON.parse(m[2])];};
    try{if(eq(parse(a),parse(b)))return 'client-reference-object-order';}catch{}
  }
  if(rel.endsWith('server-reference-manifest.js')){
    const parse=v=>{const m=v.match(/^self\.__RSC_SERVER_MANIFEST=(.*?);?\s*$/s);if(!m)throw Error('Unsupported wrapper');return JSON.parse(JSON.parse(m[1]));};
    try{if(eq(parse(a),parse(b)))return 'server-reference-object-order';}catch{}
  }
  if(rel.endsWith('.html')){
    const strip=v=>v.replace(/^<!DOCTYPE html><!--[A-Za-z0-9_-]{10,128}-->/,'<!DOCTYPE html><!--LEADING_IDENTIFIER-->');
    if(strip(a)===strip(b)&&strip(a)!==a&&strip(b)!==b)return 'leading-html-identifier-only';
  }
  return 'other-exact-difference';
}
function networkBoundary(parent){
  if(!/^net:\[\d+\]$/.test(parent??'')||fs.readlinkSync('/proc/self/ns/net')===parent||!eq(read('/proc/net/dev').split('\n').slice(2).filter(x=>x.includes(':')).map(x=>x.split(':')[0].trim()),['lo']))throw Error('Require a private loopback-only namespace');
  if(read('/proc/net/route').split('\n').slice(1).some(x=>x.trim()&&!x.startsWith('lo\t')))throw Error('Unexpected network route');
}
// Each independent install gets the same *inputs*, never an earlier build's
// output. Rotate between runs and isolate apps. No production keys or seeds.
export function pairInputs(){
  const hex=n=>randomBytes(n).toString('hex');
  return Object.fromEntries(['web','website'].map(app=>[app,{
    action:randomBytes(32).toString('base64'),
    preview:{previewModeId:hex(16),previewModeSigningKey:hex(32),previewModeEncryptionKey:hex(32)},
    expireAt:Date.now()+60*60*1000,
  }]));
}
export function seedPreview(appDir,input){
  // Next 15.5.31 reads only this file for preview inputs on persistent hosts.
  // Require a pristine output tree. Unsupported hosts must fail verification.
  const dist=path.join(appDir,'.next'),cache=path.join(dist,'cache');
  fs.mkdirSync(dist,{mode:0o700});
  fs.mkdirSync(cache,{mode:0o700});
  fs.writeFileSync(path.join(cache,'.previewinfo'),JSON.stringify({...input.preview,expireAt:input.expireAt}),{flag:'wx',mode:0o600});
}
export function verifyPairInputs(checkout,inputs){
  const apps=['web','website'];
  const bound=checkCredentials(checkout,Object.fromEntries(apps.map(app=>[app,inputs[app].action])));
  for(const app of apps){
    const manifest=JSON.parse(read(path.join(checkout,'apps',app,'.next/prerender-manifest.json')));
    if(!eq(manifest.preview,inputs[app].preview))throw Error('Preview inputs ignored or changed');
  }
  return {...bound,expectedPreviewInputsChecked:true};
}
export function buildEnvironment(input){
  // Bind the build-only hook to the runner digest used in the input identity.
  const hook=new URL('./web-build-manifests.mjs',import.meta.url).href;
  if(fileHash(fileURLToPath(hook))!=='a36737b48012ab439cda28e2b1bda24f3db98856fa412949437ab95b8584d176')
    throw Error('Unreviewed manifest emitter');
  return {NEXT_SERVER_ACTIONS_ENCRYPTION_KEY:input.action,TFK_MANIFEST_EMITTER:'1',NODE_OPTIONS:'--import='+hook};
}
function main(){
  const [pnpm,store,out,parentNet]=process.argv.slice(2);
  if(![pnpm,store,out].every(p=>typeof p==='string'&&path.isAbsolute(p)&&path.normalize(p)===p)||!parentNet)throw Error('Usage: independent-build ABS_PNPM ABS_STORE NEW_OUTPUT PARENT_NET_NS');
  networkBoundary(parentNet);
  if(pin.schema!==1||pin.scope!=='local-verified-pr68-baseline-not-publisher-attestation')throw Error('Unexpected pin');
  const tools=verifyToolchain(pnpm,pin.toolchain);
  if(fileHash(path.join(repo,'pnpm-lock.yaml'))!==pin.lockSha256)throw Error('Lockfile differs from reviewed baseline');
  const source=sourceInventory(repo);
  const inputSha256=sha256(canonicalJSON({source:source.sha256,toolchain:tools,pinSha256:fileHash(pinPath),runnerSha256:fileHash(script),environment:'local-loopback-utc-c-cpus1'}));
  const parent=fs.realpathSync(path.dirname(out));
  if(parent!==path.dirname(out)||out===repo||out.startsWith(repo+path.sep)||repo.startsWith(out+path.sep))throw Error('Output must be a new separate private directory');
  fs.mkdirSync(out,{mode:0o700});
  const checkout=path.join(out,'work'),home=path.join(out,'home'),tmp=path.join(out,'tmp');
  const inputs=pairInputs();
  const env={PATH:path.dirname(fs.realpathSync(process.execPath))+':/usr/bin:/bin',HOME:home,TMPDIR:tmp,CI:'1',TZ:'UTC',LANG:'C',LC_ALL:'C',SOURCE_DATE_EPOCH:'0',NEXT_TELEMETRY_DISABLED:'1',COREPACK_ENABLE_NETWORK:'0',NPM_CONFIG_OFFLINE:'true',
    NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:54321',NEXT_PUBLIC_SUPABASE_ANON_KEY:'local-placeholder',NEXT_PUBLIC_APP_URL:'http://127.0.0.1:3001',NEXT_PUBLIC_SITE_URL:'http://127.0.0.1:3001',TFK_LOCAL_BUILD_DETERMINISM:'1',TFK_LOCAL_BUILD_INPUT_SHA256:inputSha256};
  function run(cwd,args,label,runEnv=env){
    const fd=fs.openSync(path.join(out,label+'.log'),'wx',0o600);
    try{const r=spawnSync(process.execPath,[pnpm,...args],{cwd,env:runEnv,stdio:['ignore',fd,fd],timeout:300000});if(r.error||r.status!==0)throw Error(label+' failed; see local log');}finally{fs.closeSync(fd);}
  }
  const snapshots=[];
  for(const label of ['a','b']){
    fs.mkdirSync(checkout,{mode:0o700});fs.mkdirSync(home,{mode:0o700});fs.mkdirSync(tmp,{mode:0o700});
    for(const item of source.files){
      const p=path.join(checkout,item.path);
      fs.mkdirSync(path.dirname(p),{recursive:true});fs.copyFileSync(path.join(repo,item.path),p,fs.constants.COPYFILE_EXCL);fs.chmodSync(p,item.mode);
    }
    if(!eq(sourceInventory(checkout),source))throw Error('Copied source differs');
    run(checkout,['--version'],label+'-version');
    if(read(path.join(out,label+'-version.log')).trim()!=='9.15.0')throw Error('Pinned pnpm version mismatch');
    run(checkout,['--filter','@tfk/web...','--filter','@tfk/website...','install','--frozen-lockfile','--offline','--ignore-scripts','--verify-store-integrity','--package-import-method=copy','--store-dir',store],label+'-install');
    if(fs.existsSync(path.join(checkout,'apps/mobile/node_modules')))throw Error('Mobile importer unexpectedly installed');
    const installedBefore=verifyInstalled(checkout,pin.installedTree);
    for(const app of ['website','web']){
      const dir=path.join(checkout,'apps',app);
      seedPreview(dir,inputs[app]);
      run(dir,['run','build'],label+'-'+app,{...env,...buildEnvironment(inputs[app])});
    }
    const binding=verifyPairInputs(checkout,inputs);
    if(!eq(sourceInventory(checkout),source))throw Error('Build changed source');
    const installedAfter=verifyInstalled(checkout,pin.installedTree);
    if(!eq(installedBefore,installedAfter))throw Error('Exact installed bytes changed during build');
    verifyToolchain(pnpm,pin.toolchain);
    const evidence=createEvidence(checkout,pnpm);
    for(const app of ['web','website'])if(evidence.apps[app].buildId!==`tfk-local-${app}-${inputSha256}`)throw Error('Build ID mismatch');
    // Retain exact selected artifact files (not entire install) plus private
    // evidence for A, then discard only our generated working checkout. B is
    // independently reinstalled at the same canonical path with fresh HOME/tmp.
    const retained=path.join(out,label+'-artifacts');fs.mkdirSync(retained,{mode:0o700});
    for(const app of Object.values(evidence.apps))for(const f of app.artifacts){
      const p=path.join(retained,f.path);fs.mkdirSync(path.dirname(p),{recursive:true});fs.copyFileSync(path.join(checkout,f.path),p,fs.constants.COPYFILE_EXCL);fs.chmodSync(p,f.mode);
      if(fileHash(p)!==f.sha256)throw Error('Retained artifact mismatch');
    }
    fs.writeFileSync(path.join(out,label+'-evidence.json'),JSON.stringify(evidence),{mode:0o600,flag:'wx'});
    snapshots.push({binding,evidence,retained,installedBefore,installedAfter});
    if(label==='a'){fs.rmSync(checkout,{recursive:true});fs.rmSync(home,{recursive:true});fs.rmSync(tmp,{recursive:true});}
    console.log('Completed independent build '+label);
  }
  const [a,b]=snapshots;
  const report={scope:'local-only-strict-byte-gate',credentialChecks:snapshots.map(s=>s.binding),inputSha256,sourceFiles:source.files.length,toolchainVerified:true,virtualStore:a.installedBefore,independentInstalls:2,runnerSha256:fileHash(script),pinSha256:fileHash(pinPath),apps:{}};
  for(const app of ['web','website']){
    const x=a.evidence.apps[app],y=b.evidence.apps[app],paths=diff(records(x.artifacts),records(y.artifacts)),categories={};
    for(const rel of paths){
      const get=s=>{const f=path.join(s.retained,rel);return fs.existsSync(f)?read(f):undefined;};
      const category=classifyDifference(rel,get(a),get(b));categories[category]=(categories[category]??0)+1;
    }
    report.apps[app]={artifactsA:x.artifacts.length,artifactsB:y.artifacts.length,rawDifferences:paths.length,categories,traceMappingDifferences:diff(records(x.traces),records(y.traces)).length,traceFileDifferences:diff(records(x.traceTargets),records(y.traceTargets)).length,traceDirectoryDifferences:diff(records(x.traceDirectories),records(y.traceDirectories)).length,buildIdEqual:x.buildId===y.buildId};
  }
  report.exactInstalledMatch=eq(a.installedAfter,b.installedAfter);
  report.exactGatePass=report.exactInstalledMatch&&Object.values(report.apps).every(v=>v.rawDifferences===0&&v.traceMappingDifferences===0&&v.traceFileDifferences===0&&v.traceDirectoryDifferences===0&&v.buildIdEqual);
  report.releaseReady=false;
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2),{mode:0o600,flag:'wx'});
  console.log(JSON.stringify(report,null,2));process.exitCode=report.exactGatePass?0:2;
}
if(process.argv[1]&&path.resolve(process.argv[1])===script)main();
