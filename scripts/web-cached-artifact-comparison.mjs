// Narrow offline comparison of two independently built output directories
// sharing the same byte-verified dependency cache. This is NOT the
// independent-install/selected-release gate; no credential normalization or
// release approval. Inputs and retained files must remain private/local.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {canonicalJSON} from './web-release-provenance.mjs';
import {fileHash} from './web-release-toolchain.mjs';
import {compareArtifact} from './web-nonsecret-boundary.mjs';
const eq=(a,b)=>canonicalJSON(a)===canonicalJSON(b);
function canonicalFile(p){
  if(!path.isAbsolute(p)||fs.realpathSync(p)!==p||!fs.lstatSync(p).isFile())throw Error('Canonical local regular evidence file required');
  return p;
}
function safeRoot(p){
  if(!path.isAbsolute(p)||fs.realpathSync(p)!==p||!fs.lstatSync(p).isDirectory())throw Error('Canonical local artifact directory required');
  return p;
}
function records(rows){
  if(!Array.isArray(rows)||!rows.length)throw Error('Missing artifact records');
  const result=new Map();
  for(const row of rows){
    if(typeof row.path!=='string'||path.isAbsolute(row.path)||row.path.split('/').some(x=>!x||x==='.'||x==='..')||row.path.includes('\\')||result.has(row.path))throw Error('Invalid record path');
    result.set(row.path,row);
  }
  return result;
}
function differences(a,b){
  const x=records(a),y=records(b);
  return [...new Set([...x.keys(),...y.keys()])].sort().filter(p=>!x.has(p)||!y.has(p)||!eq(x.get(p),y.get(p)));
}
function verify(root,rows){
  for(const row of records(rows).values()){
    const p=canonicalFile(path.join(root,row.path));
    if(!p.startsWith(root+path.sep)||fs.statSync(p).size!==row.bytes||(fs.statSync(p).mode&0o777)!==row.mode||fileHash(p)!==row.sha256)throw Error('Retained artifact differs from its evidence');
  }
}
function verifyInventory(root,evidence){
  const expected=new Set(['web','website'].flatMap(app=>evidence.apps[app].artifacts.map(r=>r.path)));
  function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())walk(p);else if(!e.isFile()||!expected.delete(path.relative(root,p).split(path.sep).join('/')))throw Error('Unexpected retained artifact');}}
  walk(root);if(expected.size)throw Error('Missing retained artifact');
}
export function compare(a,b,rootA,rootB){
  rootA=safeRoot(rootA);rootB=safeRoot(rootB);
  if(rootA===rootB||!eq(a.source,b.source)||!eq(a.toolchain,b.toolchain)||!eq(a.installed,b.installed))throw Error('Input, toolchain or installed inventory mismatch');
  verifyInventory(rootA,a);verifyInventory(rootB,b);
  const result={scope:'local-cache-backed-output-comparison-not-independent-install-or-release-authority',sourceEqual:true,installedEqual:true,apps:{},releaseReady:false};
  for(const app of ['web','website']){
    const x=a.apps[app],y=b.apps[app];verify(rootA,x.artifacts);verify(rootB,y.artifacts);
    const paths=differences(x.artifacts,y.artifacts),categories={};
    for(const p of paths){
      const aPath=path.join(rootA,p),bPath=path.join(rootB,p);
      let category='missing-or-extra';
      if(fs.existsSync(aPath)&&fs.existsSync(bPath)){
        const prefix='apps/'+app+'/.next/';
        category=p.startsWith(prefix)?compareArtifact(p.slice(prefix.length),fs.readFileSync(aPath),fs.readFileSync(bPath)).category:'blocked';
      }
      categories[category]=(categories[category]||0)+1;
    }
    result.apps[app]={artifactsA:x.artifacts.length,artifactsB:y.artifacts.length,byteDifferences:paths.length,categories,
      traceMappingDifferences:differences(x.traces,y.traces).length,traceFileDifferences:differences(x.traceTargets,y.traceTargets).length,
      traceDirectoryDifferences:differences(x.traceDirectories,y.traceDirectories).length,buildIdEqual:x.buildId===y.buildId};
  }
  result.exactCacheBackedByteGatePass=Object.values(result.apps).every(x=>x.byteDifferences===0&&x.traceMappingDifferences===0&&x.traceFileDifferences===0&&x.traceDirectoryDifferences===0&&x.buildIdEqual);
  return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [a,b,rootA,rootB]=process.argv.slice(2);
  try{
    const result=compare(JSON.parse(fs.readFileSync(canonicalFile(a),'utf8')),JSON.parse(fs.readFileSync(canonicalFile(b),'utf8')),rootA,rootB);
    console.log(JSON.stringify(result,null,2));process.exitCode=result.exactCacheBackedByteGatePass?0:2;
  }catch{console.error('Cache-backed artifact comparison failed closed.');process.exitCode=1;}
}
