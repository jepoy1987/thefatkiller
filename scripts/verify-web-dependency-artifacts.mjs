// Pre-install verification of exact, locally obtained public registry tarballs.
// No fetch, extraction to disk, lifecycle execution, or dependency graph upload.
// Usage: node scripts/verify-web-dependency-artifacts.mjs /absolute/local/tarball-directory
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const [directory]=process.argv.slice(2);
if (!directory || !path.isAbsolute(directory) || !fs.statSync(directory).isDirectory()) throw new Error('Expected absolute local artifact directory');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'docs/qa/trusted-web-dependency-artifacts.json'),'utf8'));
assert.equal(manifest.schema,1);
assert.equal(manifest.registry,'https://registry.npmjs.org/');
assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root,'pnpm-lock.yaml'))).digest('hex'),manifest.lockSha256,'Artifact manifest does not correspond to this lock');
assert.ok(Array.isArray(manifest.artifacts) && manifest.artifacts.length);
const seen=new Set();
for (const artifact of manifest.artifacts) {
  const {name,version,integrity,registryTarball,filename,lifecycleHooks}=artifact;
  assert.match(name,/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/);
  assert.match(version,/^[0-9A-Za-z.+-]+$/);
  assert.equal(registryTarball,manifest.registry+name+'/-/'+name.split('/').at(-1)+'-'+version+'.tgz');
  assert.equal(filename,name.replace('/','__').replace('@','scope-')+'-'+version+'.tgz');
  assert.match(integrity,/^sha512-[A-Za-z0-9+/]+={0,2}$/);
  assert.ok(!seen.has(name+'@'+version),'Duplicate artifact');seen.add(name+'@'+version);
  const file=path.join(directory,filename);
  assert.ok(fs.lstatSync(file).isFile(),'Expected a regular file');
  const bytes=fs.readFileSync(file);
  assert.equal('sha512-'+createHash('sha512').update(bytes).digest('base64'),integrity,'Integrity mismatch: '+name);
  // Read only the package manifest, without unpacking or executing package code.
  const result=spawnSync('tar',['-xOzf',file,'package/package.json'],{encoding:'utf8',timeout:15000,maxBuffer:1024*1024});
  assert.equal(result.status,0,'Package manifest not readable: '+name);
  const pkg=JSON.parse(result.stdout);
  assert.equal(pkg.name,name);assert.equal(pkg.version,version);
  assert.deepEqual(['preinstall','install','postinstall'].filter(hook=>Object.hasOwn(pkg.scripts??{},hook)),lifecycleHooks);
}
console.log(JSON.stringify({verified:seen.size,lockSha256:manifest.lockSha256,networkRequests:0},null,2));
