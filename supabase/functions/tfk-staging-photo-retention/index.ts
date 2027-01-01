import { stagingPhotoRetention } from './runner.ts';
const names = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'DENO_DEPLOYMENT_ID',
  'TFK_STAGING_PHOTO_RUNNER_ENABLED','TFK_STAGING_PHOTO_RUNNER_USER_ID',
  'TFK_STAGING_PHOTO_RUNNER_FIXTURE_ID','TFK_STAGING_PHOTO_RUNNER_SECRET'];
Deno.serve((request) => stagingPhotoRetention(request,
  Object.fromEntries(names.map(name => [name, Deno.env.get(name)])), fetch,
  outcome => console.info(JSON.stringify({ event: 'tfk_staging_manual_photo_retention', ...outcome }))));
