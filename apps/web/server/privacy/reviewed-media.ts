import {createHash} from 'node:crypto';
import {caseUuid} from '../../features/safety/review-fulfillment';
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const limit=1048576;
// Bounded structural PNG validation and CRC. Pixel decoding/visual review
// happen in the trusted offline preparation workflow, not the web request.
function crc32(data:Uint8Array):number{
 let crc=0xffffffff;
 for(const b of data){crc^=b;for(let n=0;n<8;n++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
 return (crc^0xffffffff)>>>0;
}
export function pngContainer(bytes:Buffer):boolean{
 if(bytes.length<57||bytes.length>limit||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')return false;
 let pos=8,seenData=false,chunks=0;
 while(pos+12<=bytes.length){
  if(++chunks>256)return false;
  const length=bytes.readUInt32BE(pos),end=pos+12+length;
  if(end>bytes.length)return false;
  const type=bytes.toString('ascii',pos+4,pos+8);
  if(crc32(bytes.subarray(pos+4,end-4))!==bytes.readUInt32BE(end-4))return false;
  if(pos===8){
   if(type!=='IHDR'||length!==13)return false;
   const w=bytes.readUInt32BE(pos+8),h=bytes.readUInt32BE(pos+12);
   if(w<1||w>2048||h<1||h>2048||bytes[pos+16]!==8||![2,6].includes(bytes[pos+17])||bytes[pos+18]!==0||bytes[pos+19]!==0||bytes[pos+20]!==0)return false;
  }else if(type==='IDAT'&&length>0)seenData=true;
  else if(type==='IEND'&&length===0)return seenData&&end===bytes.length;
  else return false;
  pos=end;
 }
 return false;
}
export function parseReviewedMedia(v:unknown,actor:string,item:string):Buffer|null{
 if(!record(v)||!caseUuid(actor)||!caseUuid(item)||v.memberId!==actor||v.id!==item||v.mediaType!=='image/png'||typeof v.size!=='number'||!Number.isSafeInteger(v.size)||v.size<57||v.size>limit||typeof v.sha256!=='string'||! /^[a-f0-9]{64}$/.test(v.sha256)||typeof v.base64!=='string'||v.base64.length!==4*Math.ceil(v.size/3)||!/^[A-Za-z0-9+/]+={0,2}$/.test(v.base64))return null;
 const bytes=Buffer.from(v.base64,'base64');
 if(bytes.length!==v.size||bytes.toString('base64')!==v.base64||createHash('sha256').update(bytes).digest('hex')!==v.sha256||!pngContainer(bytes))return null;
 return bytes;
}
export async function parseMediaRequest(request:Request):Promise<string|null>{
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/x-www-form-urlencoded'||!request.body)return null;
 const reader=request.body.getReader();let length=0;const parts:Uint8Array[]=[];
 try{
  for(;;){const result=await reader.read();if(result.done)break;length+=result.value.byteLength;if(length>128){await reader.cancel();return null;}parts.push(result.value);}
  const body=Buffer.concat(parts).toString('utf8'),params=new URLSearchParams(body),item=params.get('itemId');
  return [...params.keys()].length===1&&caseUuid(item)?item:null;
 }catch{return null;}finally{reader.releaseLock();}
}
