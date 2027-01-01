import { type NextRequest } from 'next/server';
import { createClient } from '../../../../lib/supabase/server';
import { localSafetyFoundationEnabled } from '../../../../features/safety/foundation';
import { scopedExport } from '../../../../features/safety/member-account';

export const dynamic='force-dynamic';
export const runtime='nodejs';
const headers={'Cache-Control':'private, no-store, max-age=0','Vary':'Cookie','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin'};
const unavailable=(code:number)=>new Response(code===413?'This local export is too large. Return to Privacy and data to record a full data access review.':'Tracking export unavailable. Return to Privacy and data and try again.',{status:code,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
export async function POST(request:NextRequest) {
  if(!localSafetyFoundationEnabled(process.env))return unavailable(404);
  const expectedOrigin=request.nextUrl.origin;
  if(request.headers.get('origin')!==expectedOrigin)return unavailable(403);
  try{
    const client=await createClient();
    const {data,error}=await client.auth.getUser();
    if(error||!data.user)return unavailable(401);
    const result=await client.rpc('tfk_member_tracking_export');
    if(result.error)return unavailable(result.error.code==='54000'?413:403);
    const body=scopedExport(result.data,data.user.id);
    if(!body)return unavailable(503);
    const json=JSON.stringify(body);
    if(new TextEncoder().encode(json).byteLength>4*1024*1024)return unavailable(413);
    return new Response(json,{headers:{...headers,'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="tfk-tracking-data.json"'}});
  }catch{return unavailable(503);}
}
