import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { prepareFoodPhoto, MAX_PHOTO_BYTES } from '../server/food-photo/image.ts';
import { isSafeFoodPhotoResult } from '../server/food-photo/safety.ts';
import { photoTotals, resizePortion, confidenceText } from '../features/food-photo/domain.ts';

const fixture = () => sharp({create:{width:2000,height:1000,channels:3,background:'red'}});
test('Pinned image library version',()=>assert.equal(sharp.versions.sharp,'0.35.6'));
test('Image decode strips synthetic EXIF metadata and bounds dimensions',async()=>{
 const original=await fixture().withMetadata({exif:{IFD0:{Artist:'SYNTHETIC QA ONLY'}}}).jpeg().toBuffer();
 const before=await sharp(original).metadata();
 assert.ok(before.exif);
 const normalized=await prepareFoodPhoto(original,'image/jpeg');
 const after=await sharp(normalized).metadata();
 assert.equal(after.width,1600);assert.equal(after.height,800);assert.equal(after.format,'jpeg');
 assert.equal(after.exif,undefined);assert.equal(after.xmp,undefined);
});
test('Allowed JPEG, PNG and WebP become bounded JPEG',async()=>{
 for(const [format,mime] of [['jpeg','image/jpeg'],['png','image/png'],['webp','image/webp']]){
  const input=await fixture().toFormat(format).toBuffer();
  const output=await prepareFoodPhoto(input,mime);
  const m=await sharp(output).metadata();assert.equal(m.format,'jpeg');assert.ok(output.length<=MAX_PHOTO_BYTES);
 }
});
test('Invalid MIME, spoofed format, oversized, empty and malformed bytes rejected',async()=>{
 const valid=await fixture().jpeg().toBuffer();
 for (const [bytes,mime] of [[valid,'text/plain'],[valid,'image/png'],[new Uint8Array(MAX_PHOTO_BYTES+1),'image/jpeg'],[new Uint8Array(),'image/jpeg'],[new Uint8Array([1]),'image/jpeg']]) await assert.rejects(prepareFoodPhoto(bytes,mime));
});
test('Too-small images rejected',async()=>{
 const bytes=await sharp({create:{width:10,height:10,channels:3,background:'red'}}).jpeg().toBuffer();
 await assert.rejects(prepareFoodPhoto(bytes,'image/jpeg'));
});
test('Neutral meal label and uncertainty accepted, health treatment language rejected',()=>{
 assert.ok(isSafeFoodPhotoResult({items:[{name:'Rice'}],uncertainties:['Portion is approximate.']}));
 assert.equal(isSafeFoodPhotoResult({items:[{name:'Rice'}],uncertainties:['Medication treatment']}),false);
});
test('Neutral portion review arithmetic and confidence labels',()=>{
 const item={name:'Fixture',estimated_portion:{amount:100,unit:'g'},estimated_calories:100,protein_g:10,carbs_g:10,fat_g:2,confidence:0.8};
 assert.equal(resizePortion(item,200).estimated_calories,200);
 assert.deepEqual(photoTotals([item,item]),{calories:200,protein_g:20,carbs_g:20,fat_g:4});
 assert.match(confidenceText(0.2),/Low confidence/);
});
