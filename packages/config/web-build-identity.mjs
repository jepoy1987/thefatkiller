// Opt-in synthetic local build experiment only; hosted/default builds unchanged.
export function localBuildDeterminism(app,env=process.env){
  if(!['web','website'].includes(app))throw Error('Unknown web build target');
  const mode=env.TFK_LOCAL_BUILD_DETERMINISM, digest=env.TFK_LOCAL_BUILD_INPUT_SHA256;
  if(mode===undefined&&digest===undefined)return {};
  if(mode!=='1'||!/^[a-f0-9]{64}$/.test(digest??'')||
     env.NEXT_PUBLIC_SUPABASE_URL!=='http://127.0.0.1:54321'||
     env.NEXT_PUBLIC_SUPABASE_ANON_KEY!=='local-placeholder'||
     env.NEXT_PUBLIC_APP_URL!=='http://127.0.0.1:3001'||
     env.NEXT_PUBLIC_SITE_URL!=='http://127.0.0.1:3001'||
     env.VERCEL!==undefined||env.VERCEL_ENV!==undefined||env.GITHUB_ACTIONS!==undefined)
    throw Error('Local determinism requires explicit synthetic loopback-only inputs');
  return {
    generateBuildId:async()=>`tfk-local-${app}-${digest}`,
    experimental:{cpus:1,webpackBuildWorker:true},
    // Avoid build-order-dependent collision resolution in small numeric ID
    // spaces. Treat even a rare collision as an error in this local experiment.
    webpack(config,{webpack}){
      config.optimization.moduleIds=false;
      config.plugins.push(new webpack.ids.DeterministicModuleIdsPlugin({
        maxLength:9,fixedLength:true,failOnConflict:true,
      }));
      return config;
    },
  };
}
