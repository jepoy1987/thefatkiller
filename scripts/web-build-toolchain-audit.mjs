// Offline archived-advisory gate. Only run after a frozen filtered web install.
// Exit 0 = no archived matches in scoped web/root tooling, 2 = residual matches,
// 1 = invalid evidence or build boundary. Never queries the registry.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'apps/web/package.json'));
const yaml = createRequire(require.resolve('eslint/package.json'))('js-yaml');
const semver = require('next/dist/compiled/semver');
const read = file => fs.readFileSync(file);
const sha = data => createHash('sha256').update(data).digest('hex');
const raw = read(path.join(root, 'pnpm-lock.yaml'));
const lock = yaml.load(raw.toString('utf8'));
if (String(lock.lockfileVersion) !== '9.0') throw new Error('Expected pnpm v9 lockfile');
const archives = process.argv.slice(2);
if (!archives.length) throw new Error('Supply private local advisory JSON archives');
const records = new Map(), archiveHashes = [];
for (const archive of archives) {
  const bytes = read(archive);
  const { advisories } = JSON.parse(bytes.toString('utf8'));
  if (!advisories || typeof advisories !== 'object' || !Object.keys(advisories).length) throw new Error('Missing archived advisory records');
  archiveHashes.push(sha(bytes));
  for (const [id, record] of Object.entries(advisories)) {
    if (!record.module_name || !semver.validRange(record.vulnerable_versions) ||
        !['critical','high','moderate','low','info'].includes(record.severity)) throw new Error('Invalid advisory record: ' + id);
    const prior = records.get(id);
    const entry = { package: record.module_name, range: record.vulnerable_versions, severity: record.severity, advisory: record.github_advisory_id ?? id };
    if (prior && JSON.stringify(prior) !== JSON.stringify(entry)) throw new Error('Conflicting advisory record: ' + id);
    records.set(id, entry);
  }
}
const scopes = [
  ['memberRuntime','apps/web',false], ['marketingRuntime','apps/website',false],
  ['memberTooling','apps/web',true], ['marketingTooling','apps/website',true],
  ['rootTooling','.',true], ['mobileTooling','apps/mobile',true],
];
function identity(key) {
  const head = key.split('(')[0], split = head.lastIndexOf('@');
  const name = head.slice(0, split), version = head.slice(split + 1);
  if (!name || !semver.valid(version)) throw new Error('Invalid locked package: ' + key);
  return { name, version, id: name + '@' + version };
}
function closure(importer, includeDev, includeOptional = true) {
  const pending = [{ id: importer, local: true }], nodes = new Set(), locals = new Set();
  while (pending.length) {
    const { id, local } = pending.pop();
    const set = local ? locals : nodes;
    if (set.has(id)) continue;
    set.add(id);
    const entry = (local ? lock.importers : lock.snapshots)[id];
    if (!entry) throw new Error('Missing lock entry: ' + id);
    const edges = { ...entry.dependencies, ...(includeOptional ? entry.optionalDependencies : {}), ...(local && includeDev ? entry.devDependencies : {}) };
    for (const [name, value] of Object.entries(edges)) {
      const version = typeof value === 'string' ? value : value.version;
      if (typeof version !== 'string') throw new Error('Invalid dependency edge');
      if (version.startsWith('link:')) {
        if (!local) throw new Error('Unexpected linked external dependency');
        pending.push({ id: path.posix.normalize(path.posix.join(id, version.slice(5))), local: true });
      } else {
        const key = version.startsWith('npm:') ? version.slice(4) : version.split('(')[0].includes('@') ? version : name + '@' + version;
        pending.push({ id: key, local: false });
      }
    }
  }
  return nodes;
}
function matches(nodes) {
  const found = new Map();
  for (const key of nodes) {
    const pkg = identity(key);
    for (const [id, entry] of records) {
      if (entry.package === pkg.name && semver.satisfies(pkg.version, entry.range, { includePrerelease: true })) {
        const item = found.get(id) ?? { id, ...entry, versions: [] };
        if (!item.versions.includes(pkg.version)) item.versions.push(pkg.version);
        found.set(id, item);
      }
    }
  }
  return [...found.values()].sort((a,b) => a.id.localeCompare(b.id)).map(item => ({ ...item, versions: item.versions.sort() }));
}
const graph = Object.fromEntries(scopes.map(([label, importer, dev]) => [label, closure(importer, dev)]));
const report = { lockSha256: sha(raw), archiveSha256: archiveHashes.sort(), archivedRecords: records.size,
  evidence: 'archived records only; not current vulnerability clearance', scopes: {} };
for (const [label, nodes] of Object.entries(graph)) report.scopes[label] = { snapshots: nodes.size, matches: matches(nodes) };
report.wholeLockMatches = matches(Object.keys(lock.snapshots)).length;

// Inspect the actual virtual store (package-local physical directories, not
// dependency symlinks). Optional cross-platform packages may be absent.
const virtual = path.join(root, 'node_modules/.pnpm');
const metadata = yaml.load(read(path.join(root,'node_modules/.modules.yaml')).toString('utf8'));
const expectedManager = JSON.parse(read(path.join(root,'package.json'))).packageManager;
if (metadata.packageManager !== expectedManager || metadata.nodeLinker !== 'isolated') throw new Error('Unexpected local pnpm installer or linker');
const expected = new Set([...graph.memberTooling,...graph.marketingTooling,...graph.rootTooling].map(key => identity(key).id));
const required = new Set([...closure('apps/web',true,false),...closure('apps/website',true,false),...closure('.',true,false)].map(key => identity(key).id));
const installed = new Set();
function physicalPackages(dir) {
  for (const entry of fs.readdirSync(dir,{ withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const target = path.join(dir,entry.name);
    if (entry.name.startsWith('@')) { physicalPackages(target); continue; }
    const manifest = path.join(target,'package.json');
    if (!fs.existsSync(manifest)) continue;
    const { name, version } = JSON.parse(read(manifest));
    if (!name || !semver.valid(version) || !fs.realpathSync(manifest).startsWith(root + path.sep)) throw new Error('Invalid installed package manifest');
    installed.add(name + '@' + version);
  }
}
for (const entry of fs.readdirSync(virtual,{ withFileTypes: true })) {
  const nested = path.join(virtual,entry.name,'node_modules');
  if (entry.isDirectory() && fs.existsSync(nested)) physicalPackages(nested);
}
const unexpected = [...installed].filter(id => !expected.has(id)).sort();
const missingRequired = [...required].filter(id => !installed.has(id)).sort();
const mobile = [...installed].filter(id => /^(?:expo(?:[-@/]|$)|@expo\/|react-native(?:[-@/]|$)|@react-native\/|metro(?:[-@/]|$))/.test(id)).sort();
const mobileImporterInstalled = fs.existsSync(path.join(root,'apps/mobile/node_modules'));
report.install = { packageManager: metadata.packageManager, distinctInstalledPackages: installed.size,
  unexpectedlyInstalled: unexpected, missingRequired, mobileToolchain: mobile, mobileImporterInstalled, installedMatches: matches(installed) };
const boundaryPass = installed.size > 0 && !unexpected.length && !missingRequired.length && !mobile.length && !mobileImporterInstalled;
const webFindings = ['memberRuntime','marketingRuntime','memberTooling','marketingTooling','rootTooling'].flatMap(label => report.scopes[label].matches);
report.boundaryPass = boundaryPass;
report.archivedWebGatePass = boundaryPass && !webFindings.length;
console.log(JSON.stringify(report,null,2));
process.exitCode = !boundaryPass ? 1 : webFindings.length ? 2 : 0;
