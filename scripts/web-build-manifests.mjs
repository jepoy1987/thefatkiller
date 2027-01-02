// Local Next 15.5.31 build only. Order lookup maps at their emitters, before
// the first write. No patches to installed files, JSON globals or artifacts.
import {registerHooks} from 'node:module';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const plugins='webpack/plugins/';
const emitters=new Map([
  ['index.js',['7028cb5014eef6bc91d749816537a63ae62845178f94c86c17253138acbec8c5',[
    ['), appPathRoutes);','), tfkOrdered(appPathRoutes));'],
    ['await writeFunctionsConfigManifest(distDir, functionsConfigManifest);',
     'await writeFunctionsConfigManifest(distDir, {...functionsConfigManifest, functions:tfkOrdered(functionsConfigManifest.functions)});'],
    ['_constants1.PRERENDER_MANIFEST), manifest);',
     '_constants1.PRERENDER_MANIFEST), {...manifest, routes:tfkOrdered(manifest.routes)});'],
  ]]],
  [plugins+'pages-manifest-plugin.js',['9c4953694c990e6d2fd21ad8e8afff09e219506120eb045025062c503677a58d',[
    ['writeFile(manifestPath, JSON.stringify({','writeFile(manifestPath, JSON.stringify(tfkOrdered({'],
    ['...entries\n            }, null, 2));','...entries\n            }), null, 2));'],
  ]]],
  [plugins+'app-build-manifest-plugin.js',['64dc2d09de453ccfc15858f97fce6eff26e9f0bb2dda87ee61a5b0d6f4b28496',[
    ['JSON.stringify(manifest, null, 2)','JSON.stringify({...manifest,pages:tfkOrdered(manifest.pages)}, null, 2)'],
  ]]],
  [plugins+'flight-manifest-plugin.js',['0ba3db12307085b9eb3f942b2f5eadad9dca46fb98516d28cbfe2d561cf9240b',[
    ['JSON.stringify(mergedManifest)','JSON.stringify({...mergedManifest,clientModules:tfkOrdered(mergedManifest.clientModules)})'],
  ]]],
  [plugins+'flight-client-entry-plugin.js',['9f8094c953a18991e0dd4e5d9933af439dfdb61c84f4bbd364bb2f68ecac035b',[
    ['node: serverActions,','node: tfkOrdered(serverActions,tfkAction),'],
    ['edge: edgeServerActions,','edge: tfkOrdered(edgeServerActions,tfkAction),'],
  ]]],
]);

export function tfkOrdered(map,transform=v=>v){
  if(!map||typeof map!=='object'||Array.isArray(map))throw Error('Expected Next lookup map');
  return Object.fromEntries(Object.keys(map).sort().map(k=>[k,transform(map[k])]));
}
export function tfkAction(action){
  return {...action,workers:tfkOrdered(action.workers),layer:tfkOrdered(action.layer)};
}
export function instrument(name,bytes){
  const [digest,edits]=emitters.get(name);
  if(createHash('sha256').update(bytes).digest('hex')!==digest)throw Error('Unreviewed Next emitter '+name);
  let source=bytes.toString('utf8');
  for(const [before,after] of edits){
    if(source.split(before).length!==2)throw Error('Ambiguous Next emitter '+name);
    source=source.replace(before,after);
  }
  return source+'\n'+tfkOrdered.toString()+'\n'+tfkAction.toString()+'\n';
}
if(process.env.TFK_MANIFEST_EMITTER==='1'){
  const env=process.env;
  if(env.TFK_LOCAL_BUILD_DETERMINISM!=='1'||env.NEXT_PUBLIC_SUPABASE_URL!=='http://127.0.0.1:54321'||
     env.NEXT_PUBLIC_SUPABASE_ANON_KEY!=='local-placeholder'||env.VERCEL!==undefined||
     env.VERCEL_ENV!==undefined||env.GITHUB_ACTIONS!==undefined)throw Error('Synthetic local builds only');
  registerHooks({load(url,context,nextLoad){
    const result=nextLoad(url,context);
    if(!url.startsWith('file:')||!url.includes('/node_modules/next/dist/build/'))return result;
    const name=fileURLToPath(url).split('/node_modules/next/dist/build/').at(-1);
    if(!emitters.has(name))return result;
    return {...result,source:instrument(name,Buffer.from(result.source))};
  }});
}
