// Offline two-build rehearsal, with independent filtered installs and a single
// ephemeral local-only Next action key. No registry calls or hosted targets.
// Usage: node scripts/web-build-reproducibility.mjs /absolute/pnpm.cjs /absolute/store /new/local/output [--canonical-path]
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {SOURCE_ROOTS,canonicalJSON,createEvidence,signEvidence,verifyEvidence,keyFingerprint} from './web-release-provenance.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = data => createHash('sha256').update(data).digest('hex');
const read = file => fs.readFileSync(file);
const excludes = new Set(['node_modules','.next','.git','.turbo','.expo','dist','out','coverage','.vercel']);
const roots = SOURCE_ROOTS;
const [pnpm, store, output, mode] = process.argv.slice(2);
if (mode !== undefined && mode !== '--canonical-path') throw new Error('Unknown reproducibility mode');
const canonical = mode === '--canonical-path';
if (![pnpm,store,output].every(p => typeof p === 'string' && path.isAbsolute(p))) throw new Error('Expected absolute pnpm, cached store and new output paths');
if (process.versions.node !== '24.24.0') throw new Error('Rehearsal requires the recorded Node 24.24.0 toolchain');
if (!fs.statSync(pnpm).isFile() || !fs.statSync(store).isDirectory()) throw new Error('Missing local tools/store');
const out = path.join(fs.realpathSync(path.dirname(output)),path.basename(output));
if (out === repo || out.startsWith(repo + path.sep)) throw new Error('Output must be outside the source checkout');
fs.mkdirSync(out,{mode:0o700}); // Refuse existing directory; never remove caller files.
const home = path.join(out,'home'); fs.mkdirSync(home,{mode:0o700});
// Local rehearsal-only signing identity. Private key is never persisted.
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const fingerprint=keyFingerprint(publicKey);
fs.writeFileSync(path.join(out,'rehearsal-public.pem'),publicKey.export({type:'spki',format:'pem'}),{mode:0o600,flag:'wx'});
const env = { HOME: home, PATH: process.env.PATH, CI: '1', TZ: 'UTC', LANG: 'C',
  NEXT_TELEMETRY_DISABLED: '1', COREPACK_ENABLE_NETWORK: '0',
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'local-placeholder',
  NEXT_PUBLIC_APP_URL: 'http://127.0.0.1:3001', NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3001',
  NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: randomBytes(32).toString('base64') };
function run(cwd,args,label) {
  const fd = fs.openSync(path.join(out,label+'.log'),'wx',0o600);
  try {
    const r = spawnSync(process.execPath,[pnpm,...args],{cwd,env,stdio:['ignore',fd,fd],timeout:300000});
    if (r.error || r.status !== 0) throw new Error(label + ' failed; inspect private local log');
  } finally { fs.closeSync(fd); }
}
const version = spawnSync(process.execPath,[pnpm,'--version'],{env,encoding:'utf8',timeout:15000});
if (version.status !== 0 || 'pnpm@'+version.stdout.trim() !== JSON.parse(read(path.join(repo,'package.json'))).packageManager) throw new Error('Unexpected pnpm version');
function sourceFiles(base,relative) {
  const absolute=path.join(base,relative), info=fs.lstatSync(absolute);
  if (info.isSymbolicLink()) throw new Error('Unexpected input symlink: '+relative);
  if (info.isFile()) return [relative];
  if (!info.isDirectory()) throw new Error('Unexpected input type');
  return fs.readdirSync(absolute).sort().flatMap(name => {
    if (excludes.has(name) || name.endsWith('.tsbuildinfo') || name.endsWith('.log')) return [];
    if (name.startsWith('.env') || name === '.npmrc') throw new Error('Unexpected dotenv/npm config in build inputs');
    return sourceFiles(base,path.join(relative,name));
  });
}
for (const name of fs.readdirSync(repo)) if ((name.startsWith('.env') && !['.env.example','.env.local.example'].includes(name)) || name === '.npmrc') throw new Error('Unexpected root dotenv/npm config');
const files = roots.flatMap(root => sourceFiles(repo,root)).sort();
const sourceDigest = sha(JSON.stringify(files.map(file => [file,sha(read(path.join(repo,file)))])));
function copySource(destination) {
  for (const file of files) {
    const target=path.join(destination,file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(repo,file),target,fs.constants.COPYFILE_EXCL);
  }
}
function walk(base,relative='') {
  return fs.readdirSync(path.join(base,relative),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(e => {
    const name=path.join(relative,e.name);
    if (e.isSymbolicLink()) throw new Error('Unexpected build output symlink: '+name);
    if (e.isDirectory()) return walk(base,name);
    if (!e.isFile()) throw new Error('Unexpected build output type');
    return [name];
  });
}
function inventory(checkout) {
  const lock = sha(read(path.join(checkout,'pnpm-lock.yaml')));
  const virtual=path.join(checkout,'node_modules/.pnpm');
  const packages=fs.readdirSync(virtual,{withFileTypes:true}).filter(e=>e.isDirectory() && e.name !== 'node_modules').map(e=>e.name).sort();
  if (!packages.length || fs.existsSync(path.join(checkout,'apps/mobile/node_modules')) ||
      packages.some(name=>/^(?:expo(?:[-@+]|$)|@expo\+|react-native(?:[-@+]|$)|@react-native\+|metro(?:[-@+]|$))/.test(name))) throw new Error('Filtered build isolation failed');
  const inputs=sha(JSON.stringify(files.map(file=>[file,sha(read(path.join(checkout,file)))])));
  if (inputs !== sourceDigest) throw new Error('Source mutated by install or build');
  return {lock,packages,inputs};
}
const snapshots=[];
for (const name of ['a','b']) {
  const checkout=path.join(out,canonical?'work':name); fs.mkdirSync(checkout,{mode:0o700});
  copySource(checkout);
  run(checkout,['--filter','@tfk/web...','--filter','@tfk/website...','install','--frozen-lockfile','--offline','--ignore-scripts','--verify-store-integrity','--store-dir',store],name+'-install');
  const before=inventory(checkout);
  for (const app of ['website','web']) run(path.join(checkout,'apps',app),['run','build'],name+'-'+app);
  const after=inventory(checkout);
  if (JSON.stringify(before)!==JSON.stringify(after)) throw new Error('Install inventory changed during build');
  const apps={};
  for (const app of ['web','website']) {
    const base=path.join(checkout,'apps',app,'.next');
    const id=read(path.join(base,'BUILD_ID')).toString().trim();
    if (!/^[A-Za-z0-9_-]{10,128}$/.test(id)) throw new Error('Invalid Next build ID');
    const raw={}, normalized={}, semantic={};
    // Only ignore tool-local cache, diagnostic and timing trace files. Normalize
    // exact Next build ID and the exact checkout path in textual artifacts.
    // Never normalize arbitrary hashes, action IDs, keys or code changes.
    for (const rel of walk(base)) {
      if (rel==='trace'||/^(?:cache|diagnostics)\//.test(rel)) continue;
      const bytes=read(path.join(base,rel)); raw[rel]=sha(bytes);
      const normalizedPath=rel.split(id).join('<BUILD_ID>');
      const text=rel==='BUILD_ID'||/\.(?:js|json|html|txt|rsc|css|ts|map)$/.test(rel);
      const decoded=text?bytes.toString('utf8'):null;
      if(text&&!Buffer.from(decoded).equals(bytes))throw new Error('Invalid UTF-8 textual output: '+rel);
      const data=text?Buffer.from(decoded.split(id).join('<BUILD_ID>').split(checkout).join('<CHECKOUT>')):bytes;
      if (Object.hasOwn(normalized,normalizedPath)) throw new Error('Normalized output collision');
      normalized[normalizedPath]=sha(data);
      // Diagnostic only: compare semantic JSON object ordering; never discard
      // keys, reorder arrays, or mask generated credentials/action IDs.
      let semanticData=data;
      if(rel.endsWith('.json'))semanticData=Buffer.from(canonicalJSON(JSON.parse(data.toString('utf8'))));
      else if(rel==='server/server-reference-manifest.js'){
        const wrapper=data.toString('utf8').match(/^self\.__RSC_SERVER_MANIFEST=(.*?);?\s*$/s);
        if(!wrapper)throw new Error('Unexpected server-reference wrapper');
        semanticData=Buffer.from(canonicalJSON(JSON.parse(JSON.parse(wrapper[1]))));
      }
      semantic[normalizedPath]=sha(semanticData);
    }
    if (!Object.keys(raw).length || !Object.keys(raw).some(p=>p.startsWith('static/')) || !Object.keys(raw).some(p=>p.endsWith('.nft.json'))) throw new Error('Incomplete output');
    apps[app]={raw,normalized,semantic};
  }
  const evidence=createEvidence(checkout,pnpm);
  const envelope=signEvidence(evidence,privateKey);
  const verified=verifyEvidence(checkout,pnpm,envelope,publicKey,fingerprint);
  fs.writeFileSync(path.join(out,name+'-provenance.json'),JSON.stringify(envelope,null,2),{mode:0o600,flag:'wx'});
  snapshots.push({inventory:after,apps,provenance:verified});
  fs.writeFileSync(path.join(out,name+'-fingerprints.json'),JSON.stringify(snapshots.at(-1),null,2),{mode:0o600,flag:'wx'});
  if(canonical) fs.renameSync(checkout,path.join(out,name));
  console.log('Completed independent filtered build '+name);
}
function difference(a,b) {return [...new Set([...Object.keys(a),...Object.keys(b)])].sort().filter(key=>a[key]!==b[key]);}
const [a,b]=snapshots;
const report={node:process.version,pnpm:version.stdout.trim(),mode:canonical?'canonical-path':'independent-paths',sourceDigest,inventoryEqual:JSON.stringify(a.inventory)===JSON.stringify(b.inventory),provenance:{keyFingerprint:fingerprint,verifiedA:a.provenance,verifiedB:b.provenance},apps:{}};
for(const app of ['web','website']) {
  const first=a.apps[app],second=b.apps[app];
  const raw=difference(first.raw,second.raw), normalized=difference(first.normalized,second.normalized), semantic=difference(first.semantic,second.semantic);
  report.apps[app]={filesA:Object.keys(first.raw).length,filesB:Object.keys(second.raw).length,rawDifferences:raw.length,
    normalizedDifferences:normalized.length,normalizedDifferencePaths:normalized,semanticDifferences:semantic.length,semanticDifferencePaths:semantic,semanticArtifactMatch:!semantic.length,exactArtifactMatch:!raw.length,normalizedArtifactMatch:!normalized.length};
}
report.normalizedGatePass=report.inventoryEqual&&Object.values(report.apps).every(app=>app.normalizedArtifactMatch);
report.semanticDiagnosticPass=report.inventoryEqual&&Object.values(report.apps).every(app=>app.semanticArtifactMatch);
report.exactGatePass=report.inventoryEqual&&Object.values(report.apps).every(app=>app.exactArtifactMatch);
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2),{mode:0o600,flag:'wx'});
console.log(JSON.stringify(report,null,2));
// Exit 0 only for the normalized artifact comparison; exact remains separate.
process.exitCode=report.normalizedGatePass?0:2;
