import {randomUUID} from 'node:crypto';
import {InputError} from './domain.js';
export const MAX_IMAGES=3,MAX_IMAGE_BYTES=700_000,MAX_CREATE_BYTES=3_000_000;
export const imageId=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
export const imagePath=id=>'dashghost/images/'+id;
export function parseImages(values){
 if(values===undefined)return [];
 if(!Array.isArray(values)||values.length>MAX_IMAGES)throw new InputError('Envie no máximo 3 prints.');
 return values.map((v,i)=>{
  const m=typeof v?.data==='string'&&/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(v.data);
  if(!m||m[2].length>Math.ceil(MAX_IMAGE_BYTES/3)*4)throw new InputError('Imagem inválida ou maior que 700 KB.',413);
  const bytes=Buffer.from(m[2],'base64');
  if(!bytes.length||bytes.length>MAX_IMAGE_BYTES||bytes.toString('base64')!==m[2])throw new InputError('Imagem inválida ou maior que 700 KB.',413);
  const type=m[1];
  const valid=type==='image/jpeg'?bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217:type==='image/png'?bytes.length>=12&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes.length>=12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
  if(!valid)throw new InputError('O conteúdo do print não corresponde ao formato de imagem.');
  const fileName=String(v.name||'Print '+(i+1)).replace(/[\u0000-\u001f\u007f]/g,'').slice(0,100);
  return {meta:{id:randomUUID(),name:fileName||'Print '+(i+1),type,size:bytes.length},bytes};
 });
}
export function imageById(state,id){
 if(!imageId(id))return null;
 for(const t of state.tickets){const a=(t.attachments||[]).find(x=>x.id===id);if(a)return a;}
 return null;
}
