import { scheduledPhotoRetention } from './runner.ts';
const names=['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','DENO_DEPLOYMENT_ID',
 'TFK_STAGING_SCHEDULED_PHOTO_ENABLED','TFK_STAGING_SCHEDULED_PHOTO_USER_ID',
 'TFK_STAGING_SCHEDULED_PHOTO_FIXTURE_ID','TFK_STAGING_SCHEDULED_PHOTO_HMAC_KEY',
 'TFK_STAGING_SCHEDULED_PHOTO_UNTIL'];
Deno.serve(req=>scheduledPhotoRetention(req,Object.fromEntries(names.map(n=>[n,Deno.env.get(n)])),fetch,Date.now,
  counts=>console.info(JSON.stringify({event:'tfk_staging_scheduled_photo_retention',...counts}))));
