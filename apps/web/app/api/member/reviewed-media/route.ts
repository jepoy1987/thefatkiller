import {type NextRequest} from 'next/server';
import {createClient} from '../../../../lib/supabase/server';
import {localSafetyFoundationEnabled} from '../../../../features/safety/foundation';
import {parseMediaRequest,parseReviewedMedia} from '../../../../server/privacy/reviewed-media';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const headers={'Cache-Control':'private, no-store, max-age=0','Vary':'Cookie','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox"};
const unavailable=(status:number)=>new Response('Reviewed media unavailable. Sign in again or request further review.',{status,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
export async function POST(request:NextRequest){
 if(!localSafetyFoundationEnabled(process.env))return unavailable(404);
 if(request.headers.get('origin')!==request.nextUrl.origin)return unavailable(403);
 try{
  const item=await parseMediaRequest(request);if(!item)return unavailable(400);
  const client=await createClient();
  const {data,error}=await client.auth.getUser();if(error||!data.user)return unavailable(401);
  const result=await client.rpc('tfk_member_reviewed_media',{p_item:item});
  if(result.error)return unavailable(403);
  const bytes=parseReviewedMedia(result.data,data.user.id,item);
  if(!bytes)return unavailable(503);
  return new Response(new Uint8Array(bytes),{headers:{...headers,'Content-Type':'image/png','Content-Disposition':'attachment; filename="tfk-reviewed-media.png"','Content-Length':String(bytes.length)}});
 }catch{return unavailable(503);}
}
