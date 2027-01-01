const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, requireModule = () => { throw Error('unexpected import'); }) {
  const context = {exports: {}, require: requireModule};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}
  }).outputText, context);
  return context.exports;
}

test('all disabled legacy pages invoke the fail-closed guard before any page work', () => {
  const {releaseRouteDecision} = load('features/safety/release-boundary.ts');
  function walk(dir) {
    return fs.readdirSync(dir, {withFileTypes:true}).flatMap(e =>
      e.isDirectory() ? walk(path.join(dir,e.name)) : [path.join(dir,e.name)]);
  }
  let closed=0;
  for (const file of walk('app').filter(f=>path.basename(f)==='page.tsx')) {
    const route='/' + path.relative('app',path.dirname(file)).split(path.sep).join('/');
    if (route==='/' || releaseRouteDecision(route,'GET',true)==='allow') continue;
    const text=fs.readFileSync(file,'utf8'),source=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
    const page=source.statements.find(s=>ts.isFunctionDeclaration(s)&&s.modifiers?.some(m=>m.kind===ts.SyntaxKind.DefaultKeyword));
    assert.equal(page?.body?.statements[0]?.getText(source),'requireLegacyPage();',file);
    const guardImport=source.statements.find(s=>ts.isImportDeclaration(s)&&s.moduleSpecifier.text.endsWith('/lib/data/legacy-page'));
    assert.ok(guardImport,file); closed++;
  }
  assert.ok(closed>=20,'Legacy route inventory must not vanish silently');
});

test('legacy page guard rejects without a data client or runtime override', () => {
  const {legacyFeatureAvailable} = load('features/safety/release-boundary.ts');
  const denied = Error('not found');
  const guard = load('lib/data/legacy-page.ts', id => {
    if (id==='server-only') return {};
    if (id==='next/navigation') return {notFound(){throw denied;}};
    if (id==='../../features/safety/release-boundary') return {legacyFeatureAvailable};
    throw Error('unexpected I/O import: '+id);
  });
  assert.throws(()=>guard.requireLegacyPage(), err=>err===denied);
  assert.equal(legacyFeatureAvailable(),false);
});
