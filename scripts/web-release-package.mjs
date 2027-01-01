// Local rehearsal only. Package identity is separate from build provenance.
// No network, dependency installation, deployment, or production signing.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash,createPublicKey,generateKeyPairSync,sign,verify} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {canonicalJSON,keyFingerprint,verifyEvidence} from './web-release-provenance.mjs';

const script=fileURLToPath(import.meta.url);
const helper=path.join(path.dirname(script),'web-release-package.py');
const hex=/^[a-f0-9]{64}$/;
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const key=p=>createPublicKey(fs.readFileSync(p));
const sha256=b=>createHash('sha256').update(b).digest('hex');
function archiveHash(file){
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{
    const stat=fs.fstatSync(fd);
    if(!stat.isFile()||stat.nlink!==1)throw Error('Archive must be a regular unlinked file');
    const h=createHash('sha256'),buf=Buffer.allocUnsafe(1024*1024);
    for(let n;(n=fs.readSync(fd,buf,0,buf.length,null));)h.update(buf.subarray(0,n));
    return {bytes:stat.size,sha256:h.digest('hex')};
  }finally{fs.closeSync(fd);}
}
function python(command,a,b){
  const r=spawnSync('python3',[helper,command,a,b],{encoding:'utf8',env:{PATH:process.env.PATH,PYTHONDONTWRITEBYTECODE:'1'},maxBuffer:1024*1024});
  if(r.status!==0)throw Error('Archive '+command+' failed: '+(r.stderr||r.error||'no status'));
  return JSON.parse(r.stdout);
}
function privateDir(p){
  const s=fs.lstatSync(p);
  if(!s.isDirectory()||fs.realpathSync(p)!==p||(s.mode&0o077)!==0||s.uid!==process.getuid())throw Error('Expected private local directory');
}
function apart(a,b){
  if(a===b||a.startsWith(b+path.sep)||b.startsWith(a+path.sep))throw Error('Package and runtime locations must be separate');
}
export function signedManifest(statement,privateKey){
  if(privateKey.type!=='private'||privateKey.asymmetricKeyType!=='ed25519')throw Error('Expected Ed25519 private key');
  const bytes=Buffer.from(canonicalJSON(statement));
  return {statement,keyFingerprint:keyFingerprint(privateKey),signature:sign(null,bytes,privateKey).toString('base64')};
}
export function checkManifest(envelope,publicKey,pin,provenanceSha){
  if(publicKey.type!=='public'||!hex.test(pin)||keyFingerprint(publicKey)!==pin||envelope.keyFingerprint!==pin)throw Error('Package signing key not pinned');
  const s=envelope.statement;
  if(!s||s.schema!==1||s.scope!=='local-synthetic-web-package-not-release-authority'||s.provenanceSha!==provenanceSha||!hex.test(s.provenanceSha)||!hex.test(s.archive?.sha256)||!Number.isSafeInteger(s.archive?.bytes)||s.archive.bytes<=0||s.helperSha!==sha256(fs.readFileSync(helper))||s.packagerSha!==sha256(fs.readFileSync(script)))throw Error('Invalid package statement or provenance binding');
  const sig=Buffer.from(envelope.signature,'base64');
  if(sig.length!==64||sig.toString('base64')!==envelope.signature||!verify(null,Buffer.from(canonicalJSON(s)),publicKey,sig))throw Error('Invalid package signature');
  return s;
}
function evidence(root,pnpm,proof,pub,pin){
  return verifyEvidence(root,pnpm,json(proof),key(pub),pin);
}
function verifyPackage(dir,pin,proof){
  privateDir(dir);
  const archive=path.join(dir,'release.tar.gz'), s=checkManifest(json(path.join(dir,'manifest.json')),key(path.join(dir,'public.pem')),pin,json(proof).statementSha256);
  if(canonicalJSON(archiveHash(archive))!==canonicalJSON(s.archive))throw Error('Package bytes differ from signed manifest');
  return {archive,statement:s};
}
function unchanged(dir,pin,proof,s){
  const result=verifyPackage(dir,pin,proof);
  if(canonicalJSON(result.statement)!==canonicalJSON(s))throw Error('Package changed during operation');
}
function main(){
  const [mode,...args]=process.argv.slice(2);
  if(mode==='seal'){
    const [root,pnpm,proof,pub,buildPin,dir]=args;
    if(args.length!==6||![root,pnpm,proof,pub,dir].every(path.isAbsolute))throw Error('seal ROOT PNPM BUILD_PROOF BUILD_PUB BUILD_PIN NEW_PRIVATE_PACKAGE_DIR');
    const source=fs.realpathSync(root);apart(source,dir);
    const result=evidence(source,pnpm,proof,pub,buildPin);
    privateDir(path.dirname(dir));fs.mkdirSync(dir,{mode:0o700});
    try{
      const archive=path.join(dir,'release.tar.gz'),entries=python('pack',source,archive);
      // Source still matches the original independently pinned build proof.
      evidence(source,pnpm,proof,pub,buildPin);
      const {privateKey,publicKey}=generateKeyPairSync('ed25519');
      const statement={schema:1,scope:'local-synthetic-web-package-not-release-authority',provenanceSha:result.statementSha256,archive:archiveHash(archive),helperSha:sha256(fs.readFileSync(helper)),packagerSha:sha256(fs.readFileSync(script))};
      fs.writeFileSync(path.join(dir,'manifest.json'),canonicalJSON(signedManifest(statement,privateKey)),{mode:0o400,flag:'wx'});
      fs.writeFileSync(path.join(dir,'public.pem'),publicKey.export({type:'spki',format:'pem'}),{mode:0o400,flag:'wx'});
      const pin=keyFingerprint(publicKey);
      verifyPackage(dir,pin,proof);
      console.log(JSON.stringify({sealed:true,entries,archiveBytes:statement.archive.bytes,archiveSha256:statement.archive.sha256,packagePin:pin,buildProvenanceSha:statement.provenanceSha}));
    }catch(error){fs.rmSync(dir,{recursive:true,force:true});throw error;}
  }else if(mode==='verify'||mode==='restore'||mode==='audit'){
    const [dir,pin,proof,pnpm,pub,buildPin,dest]=args;
    if(args.length!==(mode==='verify'?3:7)||![dir,proof,...(mode==='verify'?[]:[pnpm,pub,dest])].every(path.isAbsolute))throw Error('verify DIR PACKAGE_PIN BUILD_PROOF | restore/audit DIR PACKAGE_PIN BUILD_PROOF PNPM BUILD_PUB BUILD_PIN RUNTIME');
    const {archive,statement}=verifyPackage(dir,pin,proof);
    if(mode==='verify')return console.log(JSON.stringify({verified:true,archiveSha256:statement.archive.sha256}));
    privateDir(path.dirname(dest));apart(dir,dest);
    if(mode==='restore'){
      let created=false;
      try{
        const entries=python('restore',archive,dest);created=true;
        const result=evidence(dest,pnpm,proof,pub,buildPin);
        const audit=python('audit',archive,dest);
        if(audit.runtimeFiles!==0)throw Error('Unexpected restored runtime state');
        unchanged(dir,pin,proof,statement);
        console.log(JSON.stringify({restored:true,entries,buildVerified:result.verified,...audit}));
      }catch(error){if(created)fs.rmSync(dest,{recursive:true,force:true});throw error;}
    }else{
      // Runtime additions are audited against signed complete archive bytes;
      // this never replaces strict build provenance or blesses modified bytes.
      privateDir(dest);
      const audit=python('audit',archive,dest);
      unchanged(dir,pin,proof,statement);
      console.log(JSON.stringify({sealedVerified:true,...audit}));
    }
  }else throw Error('Expected seal, verify, restore or audit');
}
if(process.argv[1]&&path.resolve(process.argv[1])===script)main();
