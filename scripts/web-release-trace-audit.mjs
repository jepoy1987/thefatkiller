// Read-only local Next file-trace + archived advisory review. No registry call.
// Usage: node scripts/web-release-trace-audit.mjs /private/local/audit-1.json [audit-2.json]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'apps/web/package.json'));
const semver = require('next/dist/compiled/semver');
const archives = process.argv.slice(2);
if (!archives.length) throw new Error('Provide local archived pnpm advisory JSON; no network lookup is performed.');
const advisories = new Map();
for (const filename of archives) {
  const archive = JSON.parse(fs.readFileSync(path.resolve(filename), 'utf8'));
  if (!archive.advisories || typeof archive.advisories !== 'object') throw new Error('Expected archived pnpm audit JSON');
  for (const [id, advisory] of Object.entries(archive.advisories)) {
    if (typeof advisory.module_name === 'string' && typeof advisory.vulnerable_versions === 'string') advisories.set(id, advisory);
  }
}
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const filename = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(filename) : entry.isFile() ? [filename] : [];
  });
}
const report = { archivedRecords: advisories.size, apps: {} };
for (const app of ['web', 'website']) {
  const build = path.join(root, 'apps', app, '.next');
  if (!fs.existsSync(path.join(build, 'BUILD_ID'))) throw new Error('Run production build first: ' + app);
  const traces = walk(build).filter(filename => filename.endsWith('.nft.json'));
  const files = new Set(), missing = new Set(), external = new Set(), packages = new Map();
  for (const filename of traces) {
    const trace = JSON.parse(fs.readFileSync(filename, 'utf8'));
    for (const entry of trace.files) {
      const target = path.resolve(path.dirname(filename), entry);
      if (!fs.existsSync(target)) { missing.add(target); continue; }
      const real = fs.realpathSync(target); files.add(real);
      if (!real.startsWith(root + path.sep)) { external.add(real); continue; }
      const parts = real.split(path.sep);
      const i = parts.lastIndexOf('node_modules');
      if (i < 0 || !parts[i + 1] || parts[i + 1] === '.pnpm') continue;
      const end = i + (parts[i + 1].startsWith('@') ? 3 : 2);
      const manifest = parts.slice(0, end).join(path.sep) + '/package.json';
      if (!fs.existsSync(manifest)) continue;
      const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      if (pkg.name && pkg.version) packages.set(pkg.name + '@' + pkg.version, pkg);
    }
  }
  const findings = new Map();
  for (const pkg of packages.values()) for (const [id, advisory] of advisories) {
    if (pkg.name === advisory.module_name && semver.valid(pkg.version) &&
        semver.satisfies(pkg.version, advisory.vulnerable_versions, { includePrerelease: true })) {
      findings.set(id, { package: pkg.name, version: pkg.version, severity: advisory.severity });
    }
  }
  // Trace coverage is the named external files; this is not a complete deployed SBOM.
  const mobile = [...packages.keys()].filter(name => /^(?:expo(?:[-@/]|$)|@expo\/|react-native(?:[-@/]|$)|@react-native\/|metro(?:[-@/]|$))/.test(name));
  const result = {
    traceFiles: traces.length, uniqueTracedFiles: files.size, missingFiles: missing.size,
    filesOutsideCheckout: external.size, namedPackages: [...packages.keys()].sort(),
    matchingArchivedAdvisories: [...findings.values()], mobileToolchainPackages: mobile,
  };
  report.apps[app] = result;
  if (!traces.length || missing.size || external.size || findings.size || mobile.length) process.exitCode = 1;
}
console.log(JSON.stringify(report, null, 2));
