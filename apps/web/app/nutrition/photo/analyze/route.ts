import { legacyFeatureAvailable } from '../../../../features/safety/release-boundary';
import { NextResponse,type NextRequest } from 'next/server';
import { hasFeature } from '@tfk/access';
import { z } from 'zod';
import { createClient } from '../../../../lib/data/client';
import { getCurrentEntitlements } from '../../../../lib/data/entitlements';
import { analyzeFoodPhoto,foodPhotoMode } from '../../../../server/food-photo/service';
import { MAX_PHOTO_BYTES,prepareFoodPhoto } from '../../../../server/food-photo/image';
import { stagingPhotoRequestAllowed } from '../../../../server/food-photo/staging';
import { readPhotoRequestBody } from '../../../../server/food-photo/request-body';
export const runtime='nodejs';
export const maxDuration=60;
export async function POST(request:NextRequest){
 if(!legacyFeatureAvailable())return NextResponse.json({error:'Feature unavailable.'},{status:403,headers:{'Cache-Control':'no-store'}});
 // Next's local bind address can differ from Host. Keep exact protocol + host
 // validation; accepting only a matching hostname would permit cross-scheme origins.
 const expectedOrigin=`${request.nextUrl.protocol}//${request.headers.get('host')}`;
 if(request.headers.get('origin')!==expectedOrigin)return NextResponse.json({error:'Invalid request origin.'},{status:403});
 const client=(await createClient());const {data:{user}}=await client.auth.getUser();
 if(!user)return NextResponse.json({error:'Sign in to analyze a photo.'},{status:401});
 if(!hasFeature(await getCurrentEntitlements(client),'ai_food_photo'))return NextResponse.json({error:'Photo logging is not included in your current access. Manual logging is available.'},{status:403});
 if(foodPhotoMode(process.env,user.id)==='disabled')return NextResponse.json({error:'Photo analysis is not available yet. Please log manually.'},{status:409});
 let stage='multipart';
 try{
  const body=await readPhotoRequestBody(request,MAX_PHOTO_BYTES+65536);
  if(!body.ok)return NextResponse.json({error:body.error},{status:body.status,headers:{'Cache-Control':'no-store'}});
  const data=await new Response(body.bytes,{headers:{'Content-Type':request.headers.get('content-type')??''}}).formData();
  const id=z.guid().parse(data.get('analysis_id'));const retry=data.get('retry')==='true';
  if(!stagingPhotoRequestAllowed(process.env,user.id,id,retry))return NextResponse.json({error:'This isolated photo pilot is unavailable.'},{status:409,headers:{'Cache-Control':'no-store'}});
  const photo=data.get('photo');if(!(photo instanceof File))throw new Error('image');
  stage='image_validation';
  const image=await prepareFoodPhoto(new Uint8Array(await photo.arrayBuffer()),photo.type);
  stage='analysis_worker';
  const analysisId=await analyzeFoodPhoto(user.id,id,retry,image);
  return NextResponse.json({analysisId});
 }catch{console.warn('food_photo_request_failed',{stage});return NextResponse.json({error:'The photo could not be analyzed. Check the image and your daily allowance, then retry explicitly or log manually.'},{status:400});}
}

