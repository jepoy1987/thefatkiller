// Exact local web artifact evidence. No registry, network, deployment or
// credentials; hashes only. A caller-pinned public key is required to verify.
// CLI: node scripts/web-release-provenance.mjs verify CHECKOUT PNPM ENVELOPE PUBLIC_KEY SHA256_FINGERPRINT
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash,createPublicKey,sign,verify} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const SOURCE_ROOTS=['package.json','pnpm-lock.yaml','pnpm-workspace.yaml','tsconfig.base.json','turbo.json','vercel.json','apps/web','apps/website','apps/mobile/package.json','packages'];
const excluded=new Set(['node_modules','.next','.git','.turbo','.expo','dist','out','coverage','.vercel']);
const modulePath=fileURLToPath(import.meta.url);
const digest=data=>createHash('sha256').update(data).digest('hex');
const read=file=>fs.readFileSync(file);
const sorted=values=>[...values].sort();
const inside=(root,p)=>p===root||p.startsWith(root+path.sep);
const relative=(root,p)=>{if(!inside(root,p)||p===root)throw new Error('Path outside evidence root');return path.relative(root,p).split(path.sep).join('/');};
export function canonicalJSON(value) {
  if (value===null||typeof value==='boolean'||typeof value==='string') return JSON.stringify(value);
  if(typeof value==='number'){if(!Number.isFinite(value))throw new Error('Nonfinite canonical value');return JSON.stringify(value);}
  if(Array.isArray(value))return '['+value.map(canonicalJSON).join(',')+']';
  if(value&&Object.getPrototypeOf(value)===Object.prototype)return '{'+sorted(Object.keys(value)).map(key=>JSON.stringify(key)+':'+canonicalJSON(value[key])).join(',')+'}';
  throw new Error('Unsupported canonical value');
}
function fileHash(file) {
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW),buf=Buffer.allocUnsafe(1024*1024),h=createHash('sha256');
  try{let n;while((n=fs.readSync(fd,buf,0,buf.length,null))>0)h.update(buf.subarray(0,n));return h.digest('hex');}
  finally{fs.closeSync(fd);}
}
function localRead(root,file) {
  if(!inside(root,file)||!fs.lstatSync(file).isFile()||fs.realpathSync(file)!==file)throw new Error('Unsafe evidence read');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{return fs.readFileSync(fd);}finally{fs.closeSync(fd);}
}
function fileRecord(root,file) {
  const st=fs.lstatSync(file);
  if(!st.isFile()||fs.realpathSync(file)!==file)throw new Error('Nonregular or linked evidence file: '+relative(root,file));
  return {path:relative(root,file),bytes:st.size,mode:st.mode&0o777,sha256:fileHash(file)};
}
function walk(root,dir,skip=()=>false) {
  const stat=fs.lstatSync(dir);
  if(!stat.isDirectory()||fs.realpathSync(dir)!==dir)throw new Error('Nonregular evidence directory: '+relative(root,dir));
  return sorted(fs.readdirSync(dir)).flatMap(name=>{
    const file=path.join(dir,name);
    if(skip(file,name))return [];
    const kind=fs.lstatSync(file);
    if(kind.isSymbolicLink())throw new Error('Unexpected symlink: '+relative(root,file));
    if(kind.isDirectory())return walk(root,file,skip);
    if(!kind.isFile())throw new Error('Unexpected nonregular file: '+relative(root,file));
    return [file];
  });
}
export function sourceInventory(checkout) {
  const root=fs.realpathSync(checkout);
  for(const name of fs.readdirSync(root))if((name.startsWith('.env')&&!['.env.example','.env.local.example'].includes(name))||name==='.npmrc')throw new Error('Unexpected dotenv/npm config');
  const skip=(_file,name)=>{
    if(excluded.has(name)||name.endsWith('.tsbuildinfo')||name.endsWith('.log'))return true;
    if(name.startsWith('.env')||name==='.npmrc')throw new Error('Unexpected dotenv/npm config');
    return false;
  };
  const files=SOURCE_ROOTS.flatMap(p=>{
    const file=path.join(root,p),st=fs.lstatSync(file);
    return st.isDirectory()?walk(root,file,skip):[file];
  }).sort();
  const records=files.map(file=>fileRecord(root,file));
  return {files:records,sha256:digest(canonicalJSON(records)),lockSha256:fileHash(path.join(root,'pnpm-lock.yaml'))};
}
function installedInventory(root){
  const metadata=localRead(root,path.join(root,'node_modules/.modules.yaml')).toString('utf8');
  const manager=JSON.parse(localRead(root,path.join(root,'package.json'))).packageManager;
  if(manager!=='pnpm@9.15.0'||!metadata.includes('\npackageManager: '+manager+'\n')||!metadata.includes('\nnodeLinker: isolated\n'))throw new Error('Unexpected installed toolchain');
  if(fs.existsSync(path.join(root,'apps/mobile/node_modules')))throw new Error('Mobile importer installed');
  const base=path.join(root,'node_modules/.pnpm');
  if(fs.realpathSync(base)!==base)throw new Error('Linked virtual store');
  const dirs=fs.readdirSync(base,{withFileTypes:true}).filter(x=>x.isDirectory()&&x.name!=='node_modules').map(x=>x.name).sort();
  const isMobile=name=>/^(?:expo(?:[-@+]|$)|@expo\+|react-native(?:[-@+]|$)|@react-native\+|metro(?:[-@+]|$))/.test(name);
  if(!dirs.length||dirs.some(isMobile))throw new Error('Mobile or empty filtered virtual store');
  const manifests=[];
  for(const folder of dirs){
    const nested=path.join(base,folder,'node_modules');
    if(!fs.existsSync(nested)||fs.realpathSync(nested)!==nested)throw new Error('Incomplete or linked virtual store');
    function visit(dir,scoped=false){
      for(const e of fs.readdirSync(dir,{withFileTypes:true})){
        if(!e.isDirectory()||e.name.startsWith('.'))continue;
        const child=path.join(dir,e.name);
        if(!scoped&&e.name.startsWith('@')){visit(child,true);continue;}
        const p=path.join(child,'package.json');
        if(fs.existsSync(p)){
          const pkg=JSON.parse(localRead(root,p));
          if(typeof pkg.name!=='string'||typeof pkg.version!=='string')throw new Error('Invalid installed package identity');
          manifests.push({...fileRecord(root,p),name:pkg.name,version:pkg.version});
        }
      }
    }
    visit(nested);
  }
  if(!manifests.length)throw new Error('Empty package manifest inventory');
  manifests.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  return {manager,folders:dirs,manifests,sha256:digest(canonicalJSON({dirs,manifests}))};
}
function artifactEvidence(root){
  const apps={};
  const cached=new Map(),directoryCache=new Map();
  function record(file){if(!cached.has(file))cached.set(file,fileRecord(root,file));return cached.get(file);}
  for(const app of ['web','website']){
    const appDir=path.join(root,'apps',app),base=path.join(appDir,'.next');
    const buildId=localRead(root,path.join(base,'BUILD_ID')).toString('utf8').trim();
    if(!/^[A-Za-z0-9_-]{10,128}$/.test(buildId))throw new Error('Invalid build ID');
    // Skip only known non-release local build cache/diagnostics/timing trace.
    const files=walk(root,base,file=>['cache','diagnostics','trace'].includes(path.relative(base,file)));
    const publicFiles=walk(root,path.join(appDir,'public'));
    if(!files.some(f=>f.startsWith(path.join(base,'static')+path.sep)))throw new Error('Missing static output');
    const selected=new Set(files);
    const required=JSON.parse(localRead(root,path.join(base,'required-server-files.json')));
    if(!Array.isArray(required.files)||!required.files.length)throw new Error('Missing required-server-files list');
    for(const rel of required.files){
      if(typeof rel!=='string'||path.isAbsolute(rel))throw new Error('Invalid required-server-files path');
      const file=path.resolve(appDir,rel);
      if(!selected.has(file))throw new Error('Missing or excluded required-server-file');
    }
    const traces=[],targets=new Set(),directories=new Map();
    for(const traceFile of files.filter(f=>f.endsWith('.nft.json'))){
      const trace=JSON.parse(localRead(root,traceFile));
      if(!Array.isArray(trace.files)||!trace.files.length)throw new Error('Invalid empty NFT trace');
      const mappings=[];
      for(const ref of trace.files){
        if(typeof ref!=='string'||path.isAbsolute(ref)||ref.includes('\0'))throw new Error('Invalid NFT reference');
        const target=path.resolve(path.dirname(traceFile),ref);
        if(!inside(root,target))throw new Error('NFT reference escapes checkout');
        const real=fs.realpathSync(target);
        if(!inside(root,real))throw new Error('NFT target outside checkout');
        const rel=relative(root,real),kind=fs.statSync(real);
        if(/(?:^|\/)apps\/mobile(?:\/|$)/.test(rel))throw new Error('Mobile NFT target');
        if(kind.isFile()){
          targets.add(real);mappings.push([ref,rel,'file']);
        }else if(kind.isDirectory()){
          // NFT can name a complete package directory. Bind its regular files
          // recursively rather than just hashing the directory name.
          if(!directoryCache.has(real))directoryCache.set(real,walk(root,real).sort());
          const members=directoryCache.get(real);
          for(const member of members)targets.add(member);
          directories.set(rel,{path:rel,mode:kind.mode&0o777,files:members.length,sha256:digest(canonicalJSON(members.map(record)))});
          mappings.push([ref,rel,'directory']);
        }else throw new Error('Nonregular NFT target');
      }
      // Keep the exact raw trace order/hash too; mapping digest binds symlink
      // resolution to its destination, not just an unordered target set.
      traces.push({path:relative(root,traceFile),references:mappings.length,mappingSha256:digest(canonicalJSON(mappings))});
    }
    if(!traces.length)throw new Error('Missing NFT traces');
    const artifacts=[...files,...publicFiles].sort().map(record);
    const traceTargets=sorted(targets).map(record);
    const traceDirectories=sorted(directories.keys()).map(key=>directories.get(key));
    apps[app]={buildId,artifacts,traces,traceTargets,traceDirectories,artifactSha256:digest(canonicalJSON(artifacts)),traceSha256:digest(canonicalJSON({traces,traceTargets,traceDirectories}))};
  }
  return apps;
}
function toolchain(pnpm){
  const cli=fs.realpathSync(pnpm),core=fs.realpathSync(path.resolve(path.dirname(cli),'../dist/pnpm.cjs'));
  if(process.versions.node!=='24.24.0')throw new Error('Expected verified Node 24.24.0');
  const runner=path.join(path.dirname(modulePath),'web-build-reproducibility.mjs');
  return {node:process.version,platform:process.platform,arch:process.arch,nodeExecutableSha256:fileHash(fs.realpathSync(process.execPath)),
    pnpm:'9.15.0',pnpmEntrypointSha256:fileHash(cli),pnpmCoreSha256:fileHash(core),
    runnerSha256:fileHash(runner),verifierSha256:fileHash(modulePath)};
}
export function createEvidence(checkout,pnpm){
  const root=fs.realpathSync(checkout);
  return {schema:1,scope:'local-synthetic-web-only-not-release-authority',
    buildContract:{install:['--filter','@tfk/web...','--filter','@tfk/website...','--frozen-lockfile','--offline','--ignore-scripts','--verify-store-integrity'],build:'pnpm run build (both web apps)',network:'no registry or hosted target in rehearsal',credential:'ephemeral synthetic key not recorded'},
    source:sourceInventory(root),installed:installedInventory(root),toolchain:toolchain(pnpm),apps:artifactEvidence(root)};
}
export function keyFingerprint(key){const publicKey=key.type==='public'?key:createPublicKey(key);if(publicKey.asymmetricKeyType!=='ed25519')throw new Error('Expected Ed25519 public key');return digest(publicKey.export({format:'der',type:'spki'}));}
export function signEvidence(evidence,privateKey){
  if(privateKey.asymmetricKeyType!=='ed25519'||privateKey.type!=='private')throw new Error('Expected Ed25519 private key');
  const bytes=Buffer.from(canonicalJSON(evidence));
  return {schema:1,algorithm:'Ed25519',keyFingerprint:keyFingerprint(privateKey),statementSha256:digest(bytes),statement:evidence,signature:sign(null,bytes,privateKey).toString('base64')};
}
export function verifyEvidence(checkout,pnpm,envelope,publicKey,expectedFingerprint){
  if(publicKey.type!=='public'||publicKey.asymmetricKeyType!=='ed25519')throw new Error('Expected explicit Ed25519 public key');
  if(typeof expectedFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(expectedFingerprint))throw new Error('Expected independently pinned key fingerprint');
  if(keyFingerprint(publicKey)!==expectedFingerprint||envelope.keyFingerprint!==expectedFingerprint)throw new Error('Signing key not pinned');
  if(envelope.schema!==1||envelope.algorithm!=='Ed25519'||envelope.statement?.scope!=='local-synthetic-web-only-not-release-authority')throw new Error('Unexpected envelope scope');
  if(canonicalJSON(Object.keys(envelope).sort())!==canonicalJSON(['algorithm','keyFingerprint','schema','signature','statement','statementSha256'].sort()))throw new Error('Unexpected envelope fields');
  const bytes=Buffer.from(canonicalJSON(envelope.statement));
  if(digest(bytes)!==envelope.statementSha256)throw new Error('Statement digest mismatch');
  const signature=Buffer.from(envelope.signature,'base64');
  if(signature.length!==64||signature.toString('base64')!==envelope.signature||!verify(null,bytes,publicKey,signature))throw new Error('Signature verification failed');
  // Never trust paths from the envelope; rebuild the full inventory locally,
  // including newly added, removed, modified or repointed traced files.
  const actual=createEvidence(checkout,pnpm);
  if(canonicalJSON(actual)!==canonicalJSON(envelope.statement))throw new Error('Source, toolchain or exact artifacts differ from signed evidence');
  return {verified:true,statementSha256:envelope.statementSha256,keyFingerprint:expectedFingerprint,apps:Object.fromEntries(Object.entries(actual.apps).map(([name,value])=>[name,{artifacts:value.artifacts.length,traces:value.traces.length,traceTargets:value.traceTargets.length,traceDirectories:value.traceDirectories.length}]))};
}
if(process.argv[1]&&path.resolve(process.argv[1])===modulePath){
  const [mode,checkout,pnpm,envelope,publicKey,fingerprint]=process.argv.slice(2);
  if(mode!=='verify'||![checkout,pnpm,envelope,publicKey].every(x=>typeof x==='string'&&path.isAbsolute(x)))throw new Error('Usage: verify ABS_CHECKOUT ABS_PNPM ABS_ENVELOPE ABS_PUBKEY PINNED_SHA256');
  const key=createPublicKey(read(publicKey));
  console.log(JSON.stringify(verifyEvidence(checkout,pnpm,JSON.parse(read(envelope)),key,fingerprint),null,2));
}
