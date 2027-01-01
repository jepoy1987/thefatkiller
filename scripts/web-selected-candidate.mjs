// Synthetic selected-candidate rehearsal only. No release authority, hosted
// deployment, registry acquisition, secret output or application code changes.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomBytes,generateKeyPairSync,createPublicKey,sign,verify} from 'node:crypto';
import {canonicalJSON,sourceInventory,createEvidence,signEvidence,verifyEvidence,keyFingerprint} from './web-release-provenance.mjs';
import {fileHash,sha256,verifyToolchain,verifyInstalled,installedTree} from './web-release-toolchain.mjs';
import {strictParse,canonicalTokens} from './web-nonsecret-boundary.mjs';
const script=fileURLToPath(import.meta.url),here=path.dirname(script),repo=path.dirname(here);
const pinFile=path.join(here,'web-release-toolchain-pin.json');
const pin=JSON.parse(fs.readFileSync(pinFile,'utf8'));
const eq=(a,b)=>canonicalJSON(a)===canonicalJSON(b);
const hex=/^[a-f0-9]{64}$/;
const apps=['web','website'];
const previewNames=['previewModeId','previewModeSigningKey','previewModeEncryptionKey'];
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const pub=p=>createPublicKey(fs.readFileSync(p));
const privateDir=p=>{const s=fs.lstatSync(p);if(!s.isDirectory()||fs.realpathSync(p)!==p||s.uid!==process.getuid()||(s.mode&0o077)!==0)throw Error('Expected private canonical directory');};
const apart=(a,b)=>{if(a===b||a.startsWith(b+path.sep)||b.startsWith(a+path.sep))throw Error('Candidate paths overlap');};
function safeRead(root,rel){
 const p=path.join(root,rel),s=fs.lstatSync(p);
 if(!s.isFile()||fs.realpathSync(p)!==p||s.size>16*1024*1024)throw Error('Unsafe credential manifest');
 const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const bytes=fs.readFileSync(fd),text=bytes.toString('utf8');if(!Buffer.from(text).equals(bytes))throw Error('Invalid manifest text');return text;}finally{fs.closeSync(fd);}
}
function object(text){const parsed=strictParse(text);if(parsed.type!=='object')throw Error('Invalid credential manifest');return {parsed,data:JSON.parse(text)};}
export function checkCredentials(root,expected){
 const tokens=new Set(),summary={};
 for(const app of apps){
   const prefix='apps/'+app+'/.next/';
   const {parsed,data}=object(safeRead(root,prefix+'server/server-reference-manifest.json'));
   if(!eq(Object.keys(data).sort(),['edge','encryptionKey','node'])||!data.node||Array.isArray(data.node)||typeof data.node!=='object'||!data.edge||Array.isArray(data.edge)||typeof data.edge!=='object')throw Error('Unexpected action manifest shape');
   const k=data.encryptionKey;
   if(typeof k!=='string'||Buffer.from(k,'base64').length!==32||Buffer.from(k,'base64').toString('base64')!==k||new Set(Buffer.from(k,'base64')).size<2)throw Error('Invalid action key shape');
   if(expected&&(!Object.hasOwn(expected,app)||expected[app]!==k))throw Error('Action key differs from separately issued build input');
   const wrapper=safeRead(root,prefix+'server/server-reference-manifest.js').match(/^self\.__RSC_SERVER_MANIFEST=("(?:[^"\\]|\\.)*")(;?)$/s);
   if(!wrapper)throw Error('Unexpected action wrapper');
   const outer=strictParse(wrapper[1]);
   if(outer.type!=='string'||outer.raw!==JSON.stringify(outer.value))throw Error('Invalid action wrapper');
   const wrapped=object(outer.value);
   // Pinned Next intentionally emits this literal reference in the JS wrapper
   // instead of the raw server JSON key. Compare all other tokens exactly.
   if(wrapped.data.encryptionKey!=='process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY')throw Error('Unexpected action wrapper credential reference');
   const jsonMeta=new Map(parsed.entries),wrapperMeta=new Map(wrapped.parsed.entries);
   jsonMeta.delete('encryptionKey');wrapperMeta.delete('encryptionKey');
   if(canonicalTokens({type:'object',entries:jsonMeta})!==canonicalTokens({type:'object',entries:wrapperMeta}))throw Error('Action metadata differs');
   const {data:prerender}=object(safeRead(root,prefix+'prerender-manifest.json')),v=prerender.preview;
   if(!v||!eq(Object.keys(v).sort(),[...previewNames].sort()))throw Error('Unexpected preview shape');
   const values=[Buffer.from(k,'base64')];
   for(let i=0;i<previewNames.length;i++){
     const value=v[previewNames[i]],size=i===0?32:64;
     if(typeof value!=='string'||!new RegExp('^[a-f0-9]{'+size+'}$').test(value)||new Set(Buffer.from(value,'hex')).size<2)throw Error('Invalid preview credential shape');
     values.push(Buffer.from(value,'hex'));
   }
   for(const value of values){const token=sha256(value);if(tokens.has(token))throw Error('Credential reuse across manifest fields/apps');tokens.add(token);}
   summary[app]={actionKeyValid:true,previewFields:3,wrapperReferenceVerified:true};
 }
 if(tokens.size!==8)throw Error('Incomplete credential binding');
 return {apps:summary,distinctCredentialValues:tokens.size,expectedActionInputsChecked:!!expected};
}
function networkBoundary(parent){
 const interfaces=fs.readFileSync('/proc/net/dev','utf8').split('\n').slice(2).filter(x=>x.includes(':')).map(x=>x.split(':')[0].trim());
 if(!/^net:\[\d+\]$/.test(parent??'')||fs.readlinkSync('/proc/self/ns/net')===parent||!eq(interfaces,['lo'])||fs.readFileSync('/proc/net/route','utf8').split('\n').slice(1).some(x=>x.trim()&&!x.startsWith('lo\t')))throw Error('Require isolated loopback-only namespace');
}
function exactCandidateStatement(s){
 if(!s||s.schema!==1||s.scope!=='local-selected-synthetic-candidate-not-release-authority'||s.releaseReady!==false||
    ![s.inputSha256,s.runnerSha256,s.toolchainPinSha256,s.buildStatementSha256,s.buildPin,s.packagePin,s.packageManifestSha256,s.archiveSha256,s.nonsecretPolicySha256].every(v=>typeof v==='string'&&hex.test(v))||
    !s.installedTree||!hex.test(s.installedTree.sha256)||typeof s.originalInstallRoot!=='string'||!path.isAbsolute(s.originalInstallRoot)||
    s.credentialBinding?.distinctCredentialValues!==8||s.credentialBinding?.expectedActionInputsChecked!==true||!['web','website'].every(a=>s.credentialBinding.apps?.[a]?.actionKeyValid===true&&s.credentialBinding.apps[a].previewFields===3&&s.credentialBinding.apps[a].wrapperReferenceVerified===true)||
    !eq(s.releaseBlockers,['prior-independent-strict-byte-gate-unresolved','production-signing-and-runtime-trust-not-authorized','operational-and-commercial-release-approval-pending']))throw Error('Invalid selected-candidate statement');
 return s;
}
export function signSelection(s,privateKey){
 exactCandidateStatement(s);
 if(privateKey.type!=='private'||privateKey.asymmetricKeyType!=='ed25519')throw Error('Explicit Ed25519 key required');
 return {statement:s,keyFingerprint:keyFingerprint(privateKey),signature:sign(null,Buffer.from(canonicalJSON(s)),privateKey).toString('base64')};
}
export function verifySelection(envelope,publicKey,expectedPin){
 if(publicKey.type!=='public'||!hex.test(expectedPin)||keyFingerprint(publicKey)!==expectedPin||envelope.keyFingerprint!==expectedPin)throw Error('Selection key not pinned');
 const s=exactCandidateStatement(envelope.statement);
 const sig=Buffer.from(envelope.signature,'base64');
 if(sig.length!==64||sig.toString('base64')!==envelope.signature||!verify(null,Buffer.from(canonicalJSON(s)),publicKey,sig))throw Error('Selection signature rejected');
 return s;
}
function save(file,bytes){fs.writeFileSync(file,bytes,{mode:0o400,flag:'wx'});}
function callNode(args,env,cwd){
 const r=spawnSync(process.execPath,args,{env,cwd,encoding:'utf8',timeout:300000,maxBuffer:1024*1024});
 if(r.error||r.status!==0)throw Error('Candidate child verification or packaging failed');
 return JSON.parse(r.stdout);
}
function build(pnpm,store,out,parentNet){
 networkBoundary(parentNet);
 if(![pnpm,store,out].every(p=>typeof p==='string'&&path.isAbsolute(p)&&path.normalize(p)===p))throw Error('Absolute canonical paths required');
 privateDir(path.dirname(out));apart(repo,out);fs.mkdirSync(out,{mode:0o700});
 const root=path.join(out,'source'),home=path.join(out,'home'),tmp=path.join(out,'tmp');
 [root,home,tmp].forEach(p=>fs.mkdirSync(p,{mode:0o700}));
 const tools=verifyToolchain(pnpm,pin.toolchain),source=sourceInventory(repo),runnerSha256=fileHash(script),toolchainPinSha256=fileHash(pinFile);
 if(source.lockSha256!==pin.lockSha256)throw Error('Unapproved lock');
 const inputSha256=sha256(canonicalJSON({source:source.sha256,tools,runnerSha256,toolchainPinSha256,environment:'selected-fresh-per-app-local-synthetic'}));
 for(const f of source.files){const p=path.join(root,f.path);fs.mkdirSync(path.dirname(p),{recursive:true});fs.copyFileSync(path.join(repo,f.path),p,fs.constants.COPYFILE_EXCL);fs.chmodSync(p,f.mode);}
 if(!eq(sourceInventory(root),source))throw Error('Copied source changed');
 const env={PATH:path.dirname(fs.realpathSync(process.execPath))+':/usr/bin:/bin',HOME:home,TMPDIR:tmp,CI:'1',TZ:'UTC',LANG:'C',LC_ALL:'C',NEXT_TELEMETRY_DISABLED:'1',COREPACK_ENABLE_NETWORK:'0',NPM_CONFIG_OFFLINE:'true',NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:54321',NEXT_PUBLIC_SUPABASE_ANON_KEY:'local-placeholder',NEXT_PUBLIC_APP_URL:'http://127.0.0.1:3001',NEXT_PUBLIC_SITE_URL:'http://127.0.0.1:3001',TFK_LOCAL_BUILD_DETERMINISM:'1',TFK_LOCAL_BUILD_INPUT_SHA256:inputSha256};
 function run(cwd,args,label,extra={}){
   const fd=fs.openSync(path.join(out,label+'.log'),'wx',0o600);
   try{const r=spawnSync(process.execPath,[pnpm,...args],{cwd,env:{...env,...extra},stdio:['ignore',fd,fd],timeout:300000});if(r.error||r.status!==0)throw Error(label+' failed; private log retained');}finally{fs.closeSync(fd);}
 }
 run(root,['--version'],'version');if(fs.readFileSync(path.join(out,'version.log'),'utf8').trim()!=='9.15.0')throw Error('Unexpected pnpm version');
 run(root,['--filter','@tfk/web...','--filter','@tfk/website...','install','--frozen-lockfile','--offline','--ignore-scripts','--verify-store-integrity','--package-import-method=copy','--store-dir',store],'install');
 if(fs.existsSync(path.join(root,'apps/mobile/node_modules')))throw Error('Mobile importer installed');
 const installedBefore=verifyInstalled(root,pin.installedTree);
 // The install and packager never receive action keys. Each app build receives
 // only its own fresh ephemeral synthetic key.
 const expected={};for(const app of ['website','web']){expected[app]=randomBytes(32).toString('base64');run(path.join(root,'apps',app),['run','build'],app,{NEXT_SERVER_ACTIONS_ENCRYPTION_KEY:expected[app]});}
 const credentialBinding=checkCredentials(root,expected);
 if(!eq(sourceInventory(root),source)||!eq(verifyInstalled(root,pin.installedTree),installedBefore))throw Error('Source/installed bytes changed');
 verifyToolchain(pnpm,pin.toolchain);
 const evidence=createEvidence(root,pnpm);
 for(const app of apps)if(evidence.apps[app].buildId!==`tfk-local-${app}-${inputSha256}`)throw Error('Unexpected build identity');
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'),proof=signEvidence(evidence,privateKey),buildPin=keyFingerprint(publicKey);
 save(path.join(out,'build-proof.json'),JSON.stringify(proof));save(path.join(out,'build-public.pem'),publicKey.export({type:'spki',format:'pem'}));
 verifyEvidence(root,pnpm,proof,publicKey,buildPin);
 const seal=callNode([path.join(here,'web-release-package.mjs'),'seal',root,pnpm,path.join(out,'build-proof.json'),path.join(out,'build-public.pem'),buildPin,path.join(out,'sealed')],env,root);
 if(!seal.sealed||seal.buildProvenanceSha!==proof.statementSha256)throw Error('Package not bound to candidate proof');
 const statement={schema:1,scope:'local-selected-synthetic-candidate-not-release-authority',inputSha256,runnerSha256,toolchainPinSha256,nonsecretPolicySha256:fileHash(path.join(here,'web-nonsecret-boundary.mjs')),buildStatementSha256:proof.statementSha256,buildPin,packagePin:seal.packagePin,archiveSha256:seal.archiveSha256,packageManifestSha256:fileHash(path.join(out,'sealed/manifest.json')),installedTree:installedBefore,originalInstallRoot:root,credentialBinding,releaseReady:false,releaseBlockers:['prior-independent-strict-byte-gate-unresolved','production-signing-and-runtime-trust-not-authorized','operational-and-commercial-release-approval-pending']};
 const selection=generateKeyPairSync('ed25519'),selectionPin=keyFingerprint(selection.publicKey);
 save(path.join(out,'selection.json'),JSON.stringify(signSelection(statement,selection.privateKey)));save(path.join(out,'selection-public.pem'),selection.publicKey.export({type:'spki',format:'pem'}));
 const result={selected:true,selectionPin,buildPin,packagePin:seal.packagePin,archiveSha256:seal.archiveSha256,archiveBytes:seal.archiveBytes,entries:seal.entries,credentialBinding,releaseReady:false};
 save(path.join(out,'local-result.json'),JSON.stringify(result));console.log(JSON.stringify(result));
}
function verifyCandidate(out,root,pnpm,selectionPin){
 privateDir(out);privateDir(root);apart(root,path.join(out,'sealed'));
 const s=verifySelection(json(path.join(out,'selection.json')),pub(path.join(out,'selection-public.pem')),selectionPin);
 if(s.runnerSha256!==fileHash(script)||s.toolchainPinSha256!==fileHash(pinFile)||s.nonsecretPolicySha256!==fileHash(path.join(here,'web-nonsecret-boundary.mjs')))throw Error('Candidate policy changed');
 const tools=verifyToolchain(pnpm,pin.toolchain);
 const proof=json(path.join(out,'build-proof.json'));
 if(proof.statementSha256!==s.buildStatementSha256||fileHash(path.join(out,'sealed/manifest.json'))!==s.packageManifestSha256)throw Error('Selected proof/package binding differs');
 const result=verifyEvidence(root,pnpm,proof,pub(path.join(out,'build-public.pem')),s.buildPin);
 const candidateInput=sha256(canonicalJSON({source:proof.statement.source.sha256,tools,runnerSha256:s.runnerSha256,toolchainPinSha256:s.toolchainPinSha256,environment:'selected-fresh-per-app-local-synthetic'}));
 if(proof.statement.source.lockSha256!==pin.lockSha256||candidateInput!==s.inputSha256)throw Error('Selected source/toolchain identity mismatch');
 if(!eq(installedTree(root,s.originalInstallRoot),s.installedTree)||!eq(s.installedTree.portable,pin.installedTree))throw Error('Selected raw install differs');
 if(!eq(checkCredentials(root),{...s.credentialBinding,expectedActionInputsChecked:false}))throw Error('Selected credentials changed');
 for(const app of apps)if(proof.statement.apps[app].buildId!==`tfk-local-${app}-${s.inputSha256}`)throw Error('Selected build ID mismatch');
 const env={PATH:path.dirname(fs.realpathSync(process.execPath))+':/usr/bin:/bin',HOME:out,PYTHONDONTWRITEBYTECODE:'1'};
 const pkg=callNode([path.join(here,'web-release-package.mjs'),'verify',path.join(out,'sealed'),s.packagePin,path.join(out,'build-proof.json')],env,root);
 if(!pkg.verified||pkg.archiveSha256!==s.archiveSha256)throw Error('Selected archive differs');
 console.log(JSON.stringify({selectionVerified:true,buildVerified:result.verified,archiveVerified:true,credentialBindingVerified:true,releaseReady:false}));
}
function main(){
 const [mode,...args]=process.argv.slice(2);
 if(mode==='build'&&args.length===4)build(...args);
 else if(mode==='verify'&&args.length===4)verifyCandidate(...args);
 else throw Error('Usage: build PNPM STORE NEW_PRIVATE_OUT PARENT_NET | verify OUT ROOT PNPM SELECTION_PIN');
}
if(process.argv[1]&&path.resolve(process.argv[1])===script){try{main();}catch{console.error('Selected candidate operation failed closed; inspect private local logs.');process.exitCode=1;}}
