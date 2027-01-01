'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createRequire } = require('node:module');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

const from = (req, name) => createRequire(req.resolve(name));
const expo = from(require, 'expo/package.json');
const cli = from(expo, '@expo/cli/package.json');
const gateway = from(from(cli, 'internal-ip'), 'default-gateway');
const execaRequire = from(gateway, 'execa');
const cacache = from(cli, 'cacache');
const globRequire = from(cacache, 'glob');
const npaRequire = from(cli, 'npm-package-arg');
const makeDirRequire = from(
  from(from(from(from(require, 'react-native/package.json'), '@react-native/codegen/package.json'), 'jscodeshift'), '@babel/register'),
  'make-dir',
);

test('Metro follows pnpm package-local dependencies and app runtime modules are declared', () => {
  const config = require('../metro.config');
  assert.equal(config.resolver.disableHierarchicalLookup, false);
  assert.ok(config.watchFolders.length > 0);
  assert.ok(require.resolve('@babel/runtime/helpers/interopRequireDefault'));
  assert.ok(require.resolve('@expo/metro-runtime/package.json'));
  const manifest = require('../package.json');
  assert.equal(manifest.dependencies['@babel/runtime'], '7.29.7');
  assert.equal(manifest.dependencies['@expo/metro-runtime'], '~3.2.3');
  assert.equal(manifest.dependencies['expo-asset'], '~10.0.10');
  assert.ok(require.resolve('expo-asset/tools/hashAssetFiles'));
});

test('Expo gateway execa uses the patched cross-spawn and preserves literal arguments', async () => {
  assert.equal(execaRequire('cross-spawn/package.json').version, '7.1.1');
  const execa = gateway('execa');
  const literal = 'test argument; with spaces & brackets []';
  const command = [ '-e', 'process.stdout.write(process.argv[1])', literal ];
  assert.equal((await execa(process.execPath, command)).stdout, literal);
  assert.equal(execa.sync(process.execPath, command).stdout, literal);
});

test('Expo execa correctly reports exit status and a missing executable', async () => {
  const execa = gateway('execa');
  await assert.rejects(execa(process.execPath, ['-e', 'process.exit(7)']), error => error.code === 7);
  await assert.rejects(execa('tfk-nonexistent-toolchain-command-82741'), error => error.code === 'ENOENT');
});

test('Expo glob parent preserves normal path matching with the existing compatible minimatch', async () => {
  assert.match(globRequire.resolve('minimatch'), /minimatch@9\.0\.9/);
  const { glob, globSync, escape } = cacache('glob');
  const dir = mkdtempSync(join(tmpdir(), 'tfk-glob-'));
  try {
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'alpha.ts'), '');
    writeFileSync(join(dir, 'src', 'beta.js'), '');
    writeFileSync(join(dir, 'src', 'skip.ts'), '');
    writeFileSync(join(dir, 'src', '.hidden.ts'), '');
    const pattern = 'src/**/*.{ts,js}';
    const opts = { cwd: dir, ignore: 'src/skip.ts', nodir: true };
    assert.deepEqual(globSync(pattern, opts).sort(), ['src/alpha.ts', 'src/beta.js']);
    assert.deepEqual((await glob(pattern, opts)).sort(), ['src/alpha.ts', 'src/beta.js']);
    assert.equal(typeof escape('[literal]'), 'string');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Expo npm package argument parsing uses patched semver without changing normal classification', () => {
  assert.equal(npaRequire('semver/package.json').version, '6.3.2');
  const npa = cli('npm-package-arg');
  assert.equal(npa('example@1.2.3').type, 'version');
  assert.equal(npa('example@^1.2.3').type, 'range');
  assert.equal(npa('example@latest').type, 'tag');
});

test('React Native make-dir parent uses patched semver and creates nested directories', () => {
  assert.equal(makeDirRequire('semver/package.json').version, '6.3.2');
  const makeDir = makeDirRequire('make-dir');
  const dir = mkdtempSync(join(tmpdir(), 'tfk-make-dir-'));
  try {
    const nested = join(dir, 'one', 'two');
    assert.equal(makeDir.sync(nested), nested);
    assert.ok(existsSync(nested));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
