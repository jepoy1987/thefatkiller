// Offline local trust baseline. Aggregate hashes only; no dependency graph upload.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {canonicalJSON} from './web-release-provenance.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export function fileHash(file){
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{
    if(!fs.fstatSync(fd).isFile())throw Error('Expected regular toolchain input');
    const h=createHash('sha256'),buf=Buffer.allocUnsafe(1024*1024);
    for(let n;(n=fs.readSync(fd,buf,0,buf.length,null));)h.update(buf.subarray(0,n));
    return h.digest('hex');
  }finally{fs.closeSync(fd);}
}
const within=(root,p)=>p===root||p.startsWith(root+path.sep);
export function installedTree(checkout,generatedRoot=fs.realpathSync(checkout)){
  const root=fs.realpathSync(checkout),base=path.join(root,'node_modules/.pnpm');
  if(fs.realpathSync(base)!==base)throw Error('Linked virtual store');
  const h=createHash('sha256'),portable=createHash('sha256');let files=0,links=0,dirs=0,bytes=0,portableBytes=0,wrappers=0;
  const add=(raw,normalized=raw)=>{h.update(canonicalJSON(raw)+'\n');portable.update(canonicalJSON(normalized)+'\n');};
  function walk(dir){
    for(const name of fs.readdirSync(dir).sort()){
      const p=path.join(dir,name),rel=path.relative(base,p),st=fs.lstatSync(p);
      if(st.isSymbolicLink()){
        const target=fs.readlinkSync(p);
        if(path.isAbsolute(target)||!within(root,fs.realpathSync(p)))throw Error('Unsafe virtual-store link');
        add([rel,'link',target]);links++;
      }else if(st.isDirectory()){
        add([rel,'dir']);dirs++;walk(p);
      }else if(st.isFile()){
        const raw=[rel,'file',st.mode&0o777,st.size,fileHash(p)];
        let normalized=raw;
        // pnpm-generated bin launchers embed the absolute installation path.
        // Compare every other byte and mode; keep a separate raw tree digest.
        if(rel.split(path.sep).includes('.bin')){
          const data=fs.readFileSync(p),text=data.toString('utf8');
          if(!Buffer.from(text).equals(data)||!text.startsWith('#!'))throw Error('Unexpected generated bin launcher');
          const clean=Buffer.from(text.split(generatedRoot+path.sep).join('<CHECKOUT>/'));
          normalized=[rel,'file',st.mode&0o777,clean.length,sha(clean)];wrappers++;
        }
        add(raw,normalized);files++;bytes+=st.size;portableBytes+=normalized[3];
      }else throw Error('Unexpected virtual-store entry');
    }
  }
  walk(base);
  if(!files||!links)throw Error('Incomplete virtual store');
  return {sha256:h.digest('hex'),bytes,portable:{sha256:portable.digest('hex'),files,links,dirs,bytes:portableBytes,wrappers}};
}
export function actualToolchain(pnpm){
  const cli=fs.realpathSync(pnpm),core=fs.realpathSync(path.resolve(path.dirname(cli),'../dist/pnpm.cjs'));
  return {node:process.version,platform:process.platform,arch:process.arch,
    nodeExecutableSha256:fileHash(fs.realpathSync(process.execPath)),pnpmEntrypointSha256:fileHash(cli),pnpmCoreSha256:fileHash(core)};
}
export function verifyToolchain(pnpm,pin){
  const actual=actualToolchain(pnpm);
  if(canonicalJSON(actual)!==canonicalJSON(pin))throw Error('Toolchain differs from pinned local baseline');
  return actual;
}
export function verifyInstalled(checkout,pin){
  const actual=installedTree(checkout);
  if(canonicalJSON(actual.portable)!==canonicalJSON(pin))throw Error('Installed virtual store differs from pinned local baseline');
  return actual;
}
export function sha256(data){return sha(data);}
