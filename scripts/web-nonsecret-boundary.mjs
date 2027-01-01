// Local retained-artifact comparison. Does not rewrite, sign, execute or deploy
// artifacts. Structural equivalence never replaces the exact release gate.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {canonicalJSON} from './web-release-provenance.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
const eq=(a,b)=>canonicalJSON(a)===canonicalJSON(b);
const hex=/^[a-f0-9]{64}$/;
const apps=['web','website'];
const limits={bytes:16*1024*1024,nodes:1000000,depth:128};
const previewKeys=['previewModeId','previewModeSigningKey','previewModeEncryptionKey'];
const jsonPaths=new Set([
  'app-build-manifest.json','app-path-routes-manifest.json','server/app-paths-manifest.json',
  'server/functions-config-manifest.json','server/server-reference-manifest.json',
]);
const previewFile='prerender-manifest.json';
const fail=()=>{throw Error('Unsupported or ambiguous manifest');};

// Parse JSON without evaluating JS, dropping duplicate keys, rounding numbers,
// or folding string escapes. Only object member order/JSON whitespace can be
// canonicalized; literal token spelling and array order remain significant.
export function strictParse(text){
  if(typeof text!=='string'||Buffer.byteLength(text)>limits.bytes)fail();
  let i=0,n=0;
  const space=()=>{while(i<text.length&&/[ \t\r\n]/.test(text[i]))i++;};
  function string(){
    const start=i++;
    while(i<text.length){
      const c=text[i++];
      if(c==='"'){
        const raw=text.slice(start,i);
        let decoded;try{decoded=JSON.parse(raw);}catch{fail();}
        return {type:'string',raw,value:decoded};
      }
      if(c==='\\'){if(i>=text.length)fail();i++;}
      else if(c.charCodeAt(0)<32)fail();
    }
    fail();
  }
  function value(depth){
    if(++n>limits.nodes||depth>limits.depth)fail();
    space();const c=text[i];
    if(c==='"')return string();
    if(c==='{'){
      i++;space();const entries=new Map();
      if(text[i]==='}'){i++;return {type:'object',entries};}
      for(;;){
        space();if(text[i]!=='"')fail();
        const key=string();
        if(entries.has(key.value))fail();
        space();if(text[i++]!==':')fail();
        entries.set(key.value,{key,node:value(depth+1)});
        space();const sep=text[i++];if(sep==='}')break;if(sep!==',')fail();
      }
      return {type:'object',entries};
    }
    if(c==='['){
      i++;space();const elements=[];
      if(text[i]===']'){i++;return {type:'array',elements};}
      for(;;){
        elements.push(value(depth+1));space();const sep=text[i++];if(sep===']')break;if(sep!==',')fail();
      }
      return {type:'array',elements};
    }
    const match=text.slice(i).match(/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/);
    if(!match)fail();
    i+=match[0].length;return {type:'literal',raw:match[0]};
  }
  const result=value(0);space();if(i!==text.length)fail();return result;
}
export function canonicalTokens(node){
  if(node.type==='object')return '{'+[...node.entries.keys()].sort().map(k=>{const {key,node:value}=node.entries.get(k);return key.raw+':'+canonicalTokens(value);}).join(',')+'}';
  if(node.type==='array')return '['+node.elements.map(canonicalTokens).join(',')+']';
  return node.raw;
}
function object(text){const p=strictParse(text);if(p.type!=='object')fail();return p;}
function decode(bytes){
  if(bytes.length>limits.bytes)fail();
  const text=bytes.toString('utf8');if(!Buffer.from(text).equals(bytes))fail();return text;
}
function previewManifest(text){
  const root=object(text),entry=root.entries.get('preview');
  if(!entry||entry.key.raw!=='"preview"'||entry.node.type!=='object'||entry.node.entries.size!==3)fail();
  const values=previewKeys.map((k,i)=>{
    const field=entry.node.entries.get(k),count=i===0?32:64;
    if(!field||field.key.raw!==JSON.stringify(k)||field.node.type!=='string'||!new RegExp('^[a-f0-9]{'+count+'}$').test(field.node.value)||field.node.raw!==JSON.stringify(field.node.value))fail();
    // Check shape and reject obvious constant placeholders, not entropy proof.
    if(new Set(field.node.value).size<2)fail();
    return field.node.value;
  });
  const nonPreview=new Map(root.entries);nonPreview.delete('preview');
  return {values,other:canonicalTokens({type:'object',entries:nonPreview})};
}
function clientWrapper(text){
  const m=text.match(/^globalThis\.__RSC_MANIFEST=\(globalThis\.__RSC_MANIFEST\|\|\{\}\);globalThis\.__RSC_MANIFEST\[("(?:[^"\\]|\\.)*")\]=(\{[\s\S]*\})(;?)$/);
  if(!m)fail();
  const key=strictParse(m[1]);if(key.type!=='string'||key.raw!==JSON.stringify(key.value))fail();
  return [key.raw,canonicalTokens(object(m[2])),m[3]];
}
function serverWrapper(text){
  const m=text.match(/^self\.__RSC_SERVER_MANIFEST=("(?:[^"\\]|\\.)*")(;?)$/s);
  if(!m)fail();
  const outer=strictParse(m[1]);if(outer.type!=='string'||outer.raw!==JSON.stringify(outer.value))fail();
  return [canonicalTokens(object(outer.value)),m[2]];
}
export function compareArtifact(rel,a,b){
  // No normalization of public files, source maps, NFT, arbitrary JSON/JS,
  // HTML, BUILD_ID, unknown paths, or credentials outside exact preview field.
  if(rel===previewFile){
    const x=previewManifest(decode(a)),y=previewManifest(decode(b));
    return {category:x.other===y.other&&x.values.every((v,i)=>v!==y.values[i])?'preview-fields-fresh-only':'blocked',previewTokens:[...x.values,...y.values].map(v=>sha(v))};
  }
  if(a.equals(b))return {category:'exact'};
  try{
    if(jsonPaths.has(rel)&&canonicalTokens(object(decode(a)))===canonicalTokens(object(decode(b))))return {category:'manifest-object-order'};
    if(/^server\/app\/.+_client-reference-manifest\.js$/.test(rel)&&eq(clientWrapper(decode(a)),clientWrapper(decode(b))))return {category:'client-reference-object-order'};
    if(rel==='server/server-reference-manifest.js'&&eq(serverWrapper(decode(a)),serverWrapper(decode(b))))return {category:'server-reference-object-order'};
  }catch{}
  return {category:'blocked'};
}
function safePath(p){
  return typeof p==='string'&&p.length>0&&!p.startsWith('/')&&!p.includes('\\')&&!p.includes('\0')&&p.split('/').every(x=>x!==''&&x!=='.'&&x!=='..');
}
function localFile(p){
  if(!path.isAbsolute(p)||fs.realpathSync(p)!==p||!fs.lstatSync(p).isFile())throw Error('Expected canonical local regular file');
  const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{const s=fs.fstatSync(fd);if(!s.isFile()||s.nlink!==1||s.size>limits.bytes)throw Error('Local input file outside limit or shared inode');const bytes=fs.readFileSync(fd);return {bytes,mode:s.mode&0o777};}
  finally{fs.closeSync(fd);}
}
function pinnedFile(p,pin){
  if(typeof pin!=='string'||!hex.test(pin))throw Error('Require independent input digest');
  const {bytes}=localFile(p);if(sha(bytes)!==pin)throw Error('Input evidence digest mismatch');
  const text=decode(bytes);object(text);return JSON.parse(text);
}
function index(list,check){
  if(!Array.isArray(list)||!list.length)throw Error('Missing evidence records');
  const result=new Map();
  for(const r of list){if(!r||!safePath(r.path)||result.has(r.path)||!check(r))throw Error('Invalid evidence record');result.set(r.path,r);}
  return result;
}
const fileRecord=r=>eq(Object.keys(r).sort(),['bytes','mode','path','sha256'])&&Number.isSafeInteger(r.bytes)&&r.bytes>=0&&Number.isInteger(r.mode)&&r.mode>=0&&r.mode<=0o777&&hex.test(r.sha256);
const traceRecord=r=>eq(Object.keys(r).sort(),['mappingSha256','path','references'])&&Number.isSafeInteger(r.references)&&r.references>0&&hex.test(r.mappingSha256);
const directoryRecord=r=>eq(Object.keys(r).sort(),['files','mode','path','sha256'])&&Number.isSafeInteger(r.files)&&r.files>=0&&Number.isInteger(r.mode)&&r.mode>=0&&r.mode<=0o777&&hex.test(r.sha256);
function snapshot(run,label,evidence){
  const root=path.join(run,label+'-artifacts');
  if(fs.realpathSync(root)!==root||!fs.lstatSync(root).isDirectory())throw Error('Linked artifact snapshot');
  if(evidence.schema!==1||evidence.scope!=='local-synthetic-web-only-not-release-authority'||!eq(Object.keys(evidence.apps??{}).sort(),apps))throw Error('Unexpected build evidence');
  const expected=new Map(),parents=new Set(),perApp={};
  for(const app of apps){
    const x=evidence.apps[app],files=index(x.artifacts,fileRecord),traces=index(x.traces,traceRecord),targets=index(x.traceTargets,fileRecord),directories=index(x.traceDirectories,directoryRecord);
    for(const [rel,r] of files){
      if(!rel.startsWith('apps/'+app+'/.next/')&&!rel.startsWith('apps/'+app+'/public/'))throw Error('Unexpected artifact root');
      if(expected.has(rel))throw Error('Duplicate artifact path');
      expected.set(rel,r);
      let p=path.posix.dirname(rel);while(p!=='.'){parents.add(p);p=path.posix.dirname(p);}
    }
    if(x.artifactSha256!==sha(canonicalJSON(x.artifacts))||x.traceSha256!==sha(canonicalJSON({traces:x.traces,traceTargets:x.traceTargets,traceDirectories:x.traceDirectories})))throw Error('Evidence aggregate mismatch');
    for(const t of traces.keys())if(!files.has(t)||!t.endsWith('.nft.json'))throw Error('Trace does not correspond to an exact artifact');
    // A retained artifact that is also a traced runtime dependency must bind
    // the identical path, mode, length and exact bytes in the same snapshot.
    for(const [p,t] of targets)if(files.has(p)&&!eq(files.get(p),t))throw Error('Trace/retained raw binding mismatch');
    perApp[app]={files,traces,targets,directories,buildId:x.buildId};
  }
  const raw=new Map();
  function walk(dir){
    for(const name of fs.readdirSync(dir).sort()){
      const p=path.join(dir,name),rel=path.relative(root,p),s=fs.lstatSync(p);
      if(s.isDirectory()){if(!parents.has(rel)||fs.realpathSync(p)!==p)throw Error('Unexpected snapshot directory');walk(p);}
      else if(s.isFile()){
        const e=expected.get(rel);
        if(!e)throw Error('Unexpected snapshot file');
        const local=localFile(p);
        if(e.mode!==local.mode||e.bytes!==local.bytes.length||e.sha256!==sha(local.bytes))throw Error('Raw retained artifact mismatch');
        raw.set(rel,local.bytes);
      }else throw Error('Linked or nonregular snapshot entry');
    }
  }
  walk(root);if(raw.size!==expected.size)throw Error('Missing retained artifact');
  for(const app of apps){
    const id=raw.get('apps/'+app+'/.next/BUILD_ID');
    if(!id||decode(id).trim()!==perApp[app].buildId)throw Error('Retained BUILD_ID mismatch');
    for(const [p,t] of perApp[app].targets)if(expected.has(p)&&!eq(expected.get(p),t))throw Error('Cross-app trace/retained raw binding mismatch');
  }
  return {raw,perApp};
}
const differing=(a,b)=>[...new Set([...a.keys(),...b.keys()])].filter(k=>!a.has(k)||!b.has(k)||!eq(a.get(k),b.get(k)));
function readLocalPin(){return decode(localFile(path.join(here,'web-release-toolchain-pin.json')).bytes);}
export function reconcile(run,pins){
  if(!path.isAbsolute(run)||fs.realpathSync(run)!==run||!fs.lstatSync(run).isDirectory())throw Error('Expected canonical retained run directory');
  const a=pinnedFile(path.join(run,'a-evidence.json'),pins.a),b=pinnedFile(path.join(run,'b-evidence.json'),pins.b),report=pinnedFile(path.join(run,'report.json'),pins.report);
  if(report.scope!=='local-only-strict-byte-gate'||report.independentInstalls!==2||report.toolchainVerified!==true||report.exactInstalledMatch!==true||!hex.test(report.inputSha256)||report.runnerSha256!==sha(localFile(path.join(here,'web-independent-build.mjs')).bytes)||report.pinSha256!==sha(localFile(path.join(here,'web-release-toolchain-pin.json')).bytes))throw Error('Unexpected independent build report');
  if(!eq(a.source,b.source)||!eq(a.installed,b.installed)||!eq(a.toolchain,b.toolchain)||!eq(a.buildContract,b.buildContract)||a.source.files.length!==report.sourceFiles)throw Error('Build input evidence differs');
  const toolchainPin=JSON.parse(readLocalPin());
  if(a.source.lockSha256!==toolchainPin.lockSha256||a.source.sha256!==sha(canonicalJSON(a.source.files))||
     a.installed.manager!=='pnpm@9.15.0'||a.installed.sha256!==sha(canonicalJSON({dirs:a.installed.folders,manifests:a.installed.manifests}))||
     !Object.entries(toolchainPin.toolchain).every(([k,v])=>a.toolchain[k]===v)||
     !eq(report.virtualStore?.portable,toolchainPin.installedTree)||!hex.test(report.virtualStore?.sha256??'')||
     !Number.isSafeInteger(report.virtualStore?.bytes)||report.virtualStore.bytes<=0)throw Error('Reviewed toolchain pin or input aggregate mismatch');
  const input=sha(canonicalJSON({source:a.source.sha256,toolchain:toolchainPin.toolchain,pinSha256:report.pinSha256,runnerSha256:report.runnerSha256,environment:'local-loopback-utc-c-cpus1'}));
  if(input!==report.inputSha256)throw Error('Independent build identity digest mismatch');
  const x=snapshot(run,'a',a),y=snapshot(run,'b',b),summary={},allPreview=[],blocked=[];
  for(const app of apps){
    const aa=x.perApp[app],bb=y.perApp[app],prefix='apps/'+app+'/.next/';
    if(aa.buildId!==bb.buildId||aa.buildId!==`tfk-local-${app}-${report.inputSha256}`)throw Error('Unexpected build ID');
    const diff=differing(aa.files,bb.files),traceDiff=differing(aa.targets,bb.targets),mapDiff=differing(aa.traces,bb.traces),dirDiff=differing(aa.directories,bb.directories),accepted=new Set(),counts={};
    const previewPath=prefix+previewFile;
    if(!aa.files.has(previewPath)||!bb.files.has(previewPath))throw Error('Missing preview manifest');
    // Preview shape/freshness must be checked even when exact bytes match.
    for(const p of new Set([...diff,previewPath])){
      let result={category:'blocked'};
      if(aa.files.has(p)&&bb.files.has(p)&&aa.files.get(p).mode===bb.files.get(p).mode&&p.startsWith(prefix)){
        try{result=compareArtifact(p.slice(prefix.length),x.raw.get(p),y.raw.get(p));}catch{}
      }
      if(result.previewTokens)allPreview.push(...result.previewTokens);
      if(result.category==='blocked'||result.category==='exact'){blocked.push('artifact');}
      else accepted.add(p);
      counts[result.category]=(counts[result.category]??0)+1;
    }
    // Traced file differences are allowed only when they are already verified
    // exact retained records, at the exact path, and passed structural policy.
    const unaccountedTraces=traceDiff.filter(p=>!accepted.has(p)||!aa.files.has(p)||!bb.files.has(p)||!eq(aa.targets.get(p),aa.files.get(p))||!eq(bb.targets.get(p),bb.files.get(p)));
    if(unaccountedTraces.length||mapDiff.length||dirDiff.length)blocked.push('trace');
    const r=report.apps?.[app];
    if(!r||r.artifactsA!==aa.files.size||r.artifactsB!==bb.files.size||r.rawDifferences!==diff.length||r.traceMappingDifferences!==mapDiff.length||r.traceFileDifferences!==traceDiff.length||r.traceDirectoryDifferences!==dirDiff.length||r.buildIdEqual!==true)throw Error('Independent report metrics do not match retained evidence');
    summary[app]={rawArtifactsA:aa.files.size,rawArtifactsB:bb.files.size,rawDifferences:diff.length,categories:counts,traceFileDifferences:traceDiff.length,unaccountedTraceDifferences:unaccountedTraces.length,traceMappingDifferences:mapDiff.length,traceDirectoryDifferences:dirDiff.length};
  }
  // Check global distinctness across the three values in each of four manifests.
  // Neither values nor per-field hashes are returned or persisted.
  const previewFresh=allPreview.length===12&&new Set(allPreview).size===12;
  if(!previewFresh)blocked.push('preview-freshness');
  const strictByteGatePass=Object.values(summary).every(s=>!s.rawDifferences&&!s.traceFileDifferences&&!s.traceMappingDifferences&&!s.traceDirectoryDifferences);
  if(report.exactGatePass!==strictByteGatePass)throw Error('Prior strict gate result mismatch');
  const structuralComparisonPass=blocked.length===0;
  return {scope:'local-retained-comparison-not-release-authority',inputEvidencePinsVerified:true,rawSnapshotFilesVerified:Object.values(summary).reduce((n,s)=>n+s.rawArtifactsA+s.rawArtifactsB,0),apps:summary,previewShapeAndDistinctnessPass:previewFresh,structuralComparisonPass,strictByteGatePass,releaseReady:false,releaseBlockers:[...(!structuralComparisonPass?['unexpected-structural-difference']:[]),...(!strictByteGatePass?['independent-exact-byte-mismatch']:[]),'selected-artifact-full-provenance-and-release-signing-not-established-by-this-comparison','production-equivalent-runtime-and-release-authorization-not-established'],unexpectedBlockerCount:blocked.length};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [run,a,b,report]=process.argv.slice(2);
 try{const result=reconcile(run,{a,b,report});console.log(JSON.stringify(result,null,2));process.exitCode=result.structuralComparisonPass?(result.strictByteGatePass?0:2):3;}
 catch{console.error('Retained comparison failed closed; inspect trusted inputs locally.');process.exitCode=1;}
}
