import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const root=process.env.GHOST_TEST_ROOT||new URL('..',import.meta.url).pathname;
const folder=pathToFileURL(path.join(root,'fotos/') );
const {safeName,uniqueFilename,nativeFormat,archiveFolder}=await import(new URL('names.mjs',folder));
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==','base64');
const jpeg=Buffer.from([255,216,255,217]);
function crc(b){let c=0xffffffff;for(const v of b){c^=v;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}
function block(type,flags,body){const h=Buffer.alloc(5);h.writeUInt8(type);h.writeUInt16LE(flags,1);h.writeUInt16LE(body.length+7,3);const tail=Buffer.concat([h,body]);const prefix=Buffer.alloc(2);prefix.writeUInt16LE(crc(tail)&65535);return Buffer.concat([prefix,tail]);}
function rar(rows){return Buffer.concat([Buffer.from([82,97,114,33,26,7,0]),block(0x73,0,Buffer.alloc(6)),...rows.flatMap(([name,data])=>{
 const n=Buffer.from(name),b=Buffer.alloc(25);b.writeUInt32LE(data.length,0);b.writeUInt32LE(data.length,4);b[8]=3;b.writeUInt32LE(crc(data),9);b[17]=20;b[18]=0x30;b.writeUInt16LE(n.length,19);b.writeUInt32LE(32,21);return[block(0x74,0x8000,Buffer.concat([b,n])),data];
}),block(0x7b,0,Buffer.alloc(0))]);}
test('safe flat filenames, Windows reserved names and case-insensitive collisions',()=>{
 const used=new Set();assert.equal(uniqueFilename('../../foto.png','png',used),'foto.png');assert.equal(uniqueFilename('other/FOTO.PNG','png',used),'FOTO (2).png');assert.equal(safeName('CON'),'_CON');assert.equal(safeName('../a:b'),'.._a_b');assert.equal(archiveFolder('cardapio.rar'),'cardapio - Fotos');
});
test('detect originals from signature, not extension',()=>{assert.equal(nativeFormat(png),'png');assert.equal(nativeFormat(jpeg),'jpeg');assert.equal(nativeFormat(Buffer.from('not a photo')),null);});
test('real WASM RAR extracts photo bytes, reports unsupported images and ignores other files',async()=>{
 globalThis.self=globalThis;const messages=[];
 const oldFetch=globalThis.fetch;globalThis.fetch=async url=>({ok:true,arrayBuffer:async()=>{const b=await fs.readFile(url);return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);}});
 globalThis.postMessage=m=>messages.push(m);
 try{
 await import(new URL('rar-worker.mjs',folder));
 const data=rar([['sub/foto.png',png],['other/foto.png',png],['foto.jpg',jpeg],['phone.heic',Buffer.from('heic')],['notes.txt',Buffer.from('notes')]]);
 await self.onmessage({data:{type:'start',file:new File([data],'test.rar')}});
 assert.equal(messages[0].type,'list');assert.equal(messages[0].eligible,3);assert.equal(messages[0].skipped,1);assert.equal(messages[0].unsupported.length,1);
 for(let i=0;i<4;i++)await self.onmessage({data:{type:'next'}});
 assert.deepEqual(Buffer.from(messages[1].bytes),png);assert.deepEqual(Buffer.from(messages[2].bytes),png);assert.deepEqual(Buffer.from(messages[3].bytes),jpeg);assert.equal(messages[4].type,'end');
 await self.onmessage({data:{type:'start',file:new File(['not a rar'],'bad.rar')}});assert.equal(messages.at(-1).type,'error');
 }finally{globalThis.fetch=oldFetch;}
});
