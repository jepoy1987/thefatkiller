// Executed only within the isolated local rehearsal namespace.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';

const root='/release', member='http://127.0.0.1:3001', marketing='http://127.0.0.1:3000', stubOrigin='http://127.0.0.1:54321';
const results=[];
function pass(name){results.push(name);console.log('PASS '+name);}
function deny(name,op,codes=['EROFS','EACCES','EPERM']){assert.throws(op,e=>codes.includes(e.code));pass(name);}
const stat=fs.readFileSync('/proc/self/status','utf8');
assert.equal(process.getuid(),1000);assert.equal(process.getgid(),1000);pass('nonroot namespace uid/gid');
assert.match(stat,/^CapEff:\s+0+$/m);assert.match(stat,/^CapPrm:\s+0+$/m);assert.match(stat,/^CapBnd:\s+0+$/m);pass('no effective permitted bounding capabilities');
assert.match(stat,/^NoNewPrivs:\s+1$/m);pass('no new privileges');
const interfaces=fs.readFileSync('/proc/net/dev','utf8').split('\n').slice(2).filter(x=>x.includes(':')).map(x=>x.split(':')[0].trim());
assert.deepEqual(interfaces,['lo']);pass('loopback is sole interface');
assert(!fs.readFileSync('/proc/net/route','utf8').split('\n').slice(1).some(x=>x.trim()&&!x.startsWith('lo\t')));pass('no non-loopback IPv4 route');
assert(!fs.existsSync('/workspace')&&!fs.existsSync('/home')&&!fs.existsSync('/run')&&!fs.existsSync('/etc/resolv.conf'));pass('host workspace home run DNS config absent');
assert.deepEqual(Object.keys(process.env).filter(x=>/TOKEN|SECRET|KEY|PASSWORD|SUPABASE|VERCEL|STRIPE/i.test(x)),[]);pass('no inherited credential environment');
const mounts=new Map(fs.readFileSync('/proc/self/mountinfo','utf8').trim().split('\n').map(line=>{const fields=line.split(' ');return [fields[4],fields[5].split(',')];}));
for(const target of ['/','/release','/runtime/node','/harness/web-runtime-probe.mjs'])assert(mounts.get(target)?.includes('ro'),target);
pass('root release node and harness mounts are read-only');
const id=root+'/apps/web/.next/BUILD_ID';
const data=fs.readFileSync(id);
deny('existing build artifact overwrite denied',()=>fs.writeFileSync(id,data),['EROFS']);
deny('artifact removal denied',()=>fs.unlinkSync(id),['EROFS']);
deny('artifact rename denied',()=>fs.renameSync(id,id+'.rehearsal'),['EROFS']);
deny('artifact chmod denied',()=>fs.chmodSync(id,0o600),['EROFS']);
deny('new server file denied',()=>fs.writeFileSync(root+'/apps/web/.next/server/rehearsal.txt','synthetic'),['EROFS']);
deny('marketing artifact overwrite denied',()=>fs.writeFileSync(root+'/apps/website/.next/BUILD_ID','synthetic'),['EROFS']);
deny('source config write denied',()=>fs.writeFileSync(root+'/package.json','synthetic'),['EROFS']);
deny('dependency write denied',()=>fs.writeFileSync(root+'/node_modules/.modules.yaml','synthetic'),['EROFS']);
deny('outside release root write denied',()=>fs.writeFileSync('/rehearsal.txt','synthetic'));
const caches=['web','website'].flatMap(app=>['cache','server/route-cache'].map(p=>root+'/apps/'+app+'/.next/'+p));
for(const dir of caches){
  assert(mounts.get(dir)?.includes('rw'),dir);
  const name=dir+'/boundary-probe';fs.writeFileSync(name,'synthetic',{flag:'wx'});assert.equal(fs.readFileSync(name,'utf8'),'synthetic');fs.unlinkSync(name);pass('cache writable '+dir.slice(root.length));
}
const link=caches[1]+'/boundary-link';fs.symlinkSync(id,link);try{deny('cache symlink cannot write artifact',()=>fs.writeFileSync(link,'synthetic'),['EROFS']);}finally{fs.unlinkSync(link);}
deny('cache hardlink to signed file denied',()=>fs.linkSync(id,caches[1]+'/boundary-hardlink'),['EXDEV','EROFS','EPERM']);
assert.deepEqual(fs.readFileSync(id),data);pass('signed artifact unchanged after probes');
assert(mounts.get('/tmp')?.includes('rw'));
const tmp='/tmp/boundary-probe';fs.writeFileSync(tmp,'synthetic',{flag:'wx'});fs.unlinkSync(tmp);pass('private ephemeral temp writable');
// TEST-NET destination, never a real provider. Route absence checked first.
await new Promise((resolve,reject)=>{
  const s=net.createConnection({host:'192.0.2.1',port:9});
  s.setTimeout(1500);
  s.once('connect',()=>{s.destroy();reject(Error('Nonloopback unexpectedly connected'));});
  s.once('timeout',()=>{s.destroy();reject(Error('No explicit network denial'));});
  s.once('error',e=>{s.destroy();try{assert(['ENETUNREACH','EHOSTUNREACH','EACCES','EPERM'].includes(e.code));pass('nonloopback connection denied by network namespace');resolve();}catch(err){reject(err);}});
});
console.log(JSON.stringify({boundaryAssertions:results.length,passed:results.length}));

const clean={...process.env,NEXT_PUBLIC_SUPABASE_URL:stubOrigin,NEXT_PUBLIC_SUPABASE_ANON_KEY:'local-placeholder',NEXT_PUBLIC_APP_URL:member,NEXT_PUBLIC_SITE_URL:member};
let calls=0;
const stub=http.createServer((req,res)=>{calls++;res.writeHead(401,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({code:'local_denied',msg:'Synthetic only'}));});
const children=[];
const launch=(app,port)=>{
 const cwd=path.join(root,'apps',app), child=spawn(process.execPath,[path.join(cwd,'node_modules/next/dist/bin/next'),'start','--hostname','127.0.0.1','--port',String(port)],{cwd,env:clean,stdio:['ignore','inherit','inherit']});children.push(child);
};
const ready=async(u)=>{for(let i=0;i<100;i++){try{const r=await fetch(u,{redirect:'manual',signal:AbortSignal.timeout(1000)});if(r.status===200)return;}catch{}await new Promise(r=>setTimeout(r,250));}throw Error('local server failed readiness');};
const run=async(script,args)=>{const c=spawn(process.execPath,['/harness/'+script,...args],{env:clean,cwd:root,stdio:['ignore','inherit','inherit']});const code=await new Promise((resolve,reject)=>{c.once('error',reject);c.once('exit',resolve);});assert.equal(code,0);};
try{
 await new Promise((resolve,reject)=>{stub.once('error',reject);stub.listen(54321,'127.0.0.1',resolve);});
 launch('web',3001);launch('website',3000);
 await Promise.all([ready(member+'/login'),ready(marketing+'/')]);
 await run('web-release-smoke.mjs',[member,marketing]);await run('web-security-headers-smoke.mjs',[member,marketing,stubOrigin]);
 const {JSDOM}=createRequire(path.join(root,'apps/web/package.json'))('jsdom');
 const pages=[...['/','/about','/features','/pricing','/transformations','/blog','/help','/contact','/privacy','/terms'].map(route=>[marketing,route]),...['/login','/signup','/forgot-password','/auth/invite','/account-deletion-requested'].map(route=>[member,route])];
 for(const [origin,route] of pages){
  const r=await fetch(origin+route,{redirect:'manual',signal:AbortSignal.timeout(15000)});
  const dom=new JSDOM(await r.text(),{url:origin+route});const d=dom.window.document;
  const controls=[...d.querySelectorAll('input:not([type=hidden]),textarea,select')];
  const ids=[...d.querySelectorAll('[id]')].map(e=>e.id);
  assert(r.status===200&&!!d.documentElement.lang&&d.querySelectorAll('h1').length===1&&controls.every(e=>e.labels?.length||e.getAttribute('aria-label')||e.getAttribute('aria-labelledby'))&&new Set(ids).size===ids.length&&[...d.querySelectorAll('img')].every(e=>e.hasAttribute('alt')),route);
  dom.window.close();
 }
 console.log(JSON.stringify({ssrDomPassed:pages.length,syntheticStubCalls:calls}));
}finally{
 for(const c of children)c.kill('SIGTERM');
 stub.close();
}
