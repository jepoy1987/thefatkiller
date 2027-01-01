// Synthetic gate tests; requires a disposable filtered local web install.
// No actual advisory retrieval, registry requests, or dependency mutations.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const script=fileURLToPath(new URL('./web-build-toolchain-audit.mjs',import.meta.url));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'tfk-archived-gate-'));
function write(name,record) {
  const file=path.join(temp,name+'.json');
  fs.writeFileSync(file,JSON.stringify(record),{mode:0o600,flag:'wx'});
  return file;
}
function run(...files) { return spawnSync(process.execPath,[script,...files],{encoding:'utf8',timeout:30000}); }
function advisory(module_name,vulnerable_versions='*',severity='high') {
  return {module_name,vulnerable_versions,severity,github_advisory_id:'fixture-only'};
}
try {
  const absent=write('absent',{advisories:{synthetic:advisory('tfk-fixture-not-real')}});
  const present=write('present',{advisories:{synthetic:advisory('parse5','*')}});
  const retired=write('retired',{advisories:{synthetic:advisory('parse5','>=7 <8.1.1')}});
  const malformed=write('malformed',{advisories:{synthetic:advisory('parse5','no-version-range')}});
  const empty=write('empty',{advisories:{}});
  const good=run(absent);assert.equal(good.status,0);assert.equal(JSON.parse(good.stdout).archivedWebGatePass,true);
  console.log('PASS no synthetic matching advisory');
  const fixed=run(retired);assert.equal(fixed.status,0);assert.equal(JSON.parse(fixed.stdout).archivedWebGatePass,true);console.log('PASS retired parser advisory no longer matches');
  const blocked=run(present);assert.equal(blocked.status,2);const report=JSON.parse(blocked.stdout);
  assert.equal(report.boundaryPass,true);assert.equal(report.archivedWebGatePass,false);
  assert.equal(report.scopes.memberRuntime.matches.length,0);assert.equal(report.scopes.memberTooling.matches.length,1);
  assert.equal(report.scopes.marketingTooling.matches.length,0);
  console.log('PASS test-only synthetic finding blocks release gate, without runtime misclassification');
  assert.equal(run().status,1);console.log('PASS missing archive fails closed');
  assert.equal(run(empty).status,1);console.log('PASS empty archive fails closed');
  assert.equal(run(malformed).status,1);console.log('PASS invalid advisory range fails closed');
  assert.equal(run(absent,present).status,1);console.log('PASS conflicting archived ID fails closed');
} finally {fs.rmSync(temp,{recursive:true,force:true});}
