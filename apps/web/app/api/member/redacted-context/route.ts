import {type NextRequest} from 'next/server';
import {createClient} from '../../../../lib/supabase/server';
import {localSafetyFoundationEnabled} from '../../../../features/safety/foundation';
import {parseRedactedContext} from '../../../../features/safety/media-privacy';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const headers={'Cache-Control':'private, no-store, max-age=0','Vary':'Cookie','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin'};
const unavailable=(status:number)=>new Response(status===413?'Redacted privacy context is too large for local delivery.':'Redacted privacy context unavailable. Sign in again or request a new review if authorization expired.',{status,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
export async function POST(request:NextRequest){
 if(!localSafetyFoundationEnabled(process.env))return unavailable(404);
 if(request.headers.get('origin')!==request.nextUrl.origin)return unavailable(403);
 try{
  const client=await createClient();
  const {data,error}=await client.auth.getUser();
  if(error||!data.user)return unavailable(401);
  const result=await client.rpc('tfk_member_redacted_privacy_context');
  if(result.error)return unavailable(result.error.code==='54000'?413:403);
  const payload=parseRedactedContext(result.data,data.user.id);
  if(!payload)return unavailable(503);
  const json=JSON.stringify(payload);
  if(new TextEncoder().encode(json).byteLength>4*1024*1024)return unavailable(413);
  return new Response(json,{headers:{...headers,'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="tfk-redacted-privacy-context.json"'}});
 }catch{return unavailable(503);}
}
