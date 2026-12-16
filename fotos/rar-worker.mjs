import { createExtractorFromData } from './vendor/unrar/index.esm.js';
import { extension, IMAGE_EXTENSIONS, OTHER_IMAGES } from './names.mjs';
let iterator=null;
const MB=1024*1024;
function errorMessage(error) {
  return ({
    ERAR_MISSING_PASSWORD:'RAR protegido. Informe a senha e tente novamente.',
    ERAR_BAD_PASSWORD:'Senha incorreta. Confira a senha do RAR.',
    ERAR_BAD_DATA:'O RAR contém dados danificados ou está incompleto.',
    ERAR_BAD_ARCHIVE:'Arquivo não reconhecido como RAR.',
    ERAR_UNKNOWN_FORMAT:'Formato RAR não reconhecido.'
  })[error.reason] || error.message || 'Falha na extração.';
}
self.onmessage=async ({data})=>{
  try {
    if(data.type==='start'){
      if(data.file.size>200*MB) throw Error('RAR acima de 200 MB. Divida o arquivo em arquivos menores antes de processar.');
      const buffer=await data.file.arrayBuffer();
      const magic=new Uint8Array(buffer,0,Math.min(8,buffer.byteLength));
      if(![82,97,114,33,26,7].every((v,i)=>magic[i]===v) || !((magic[6]===0)||(magic[6]===1&&magic[7]===0))) throw Error('Selecione um arquivo RAR válido.');
      const response=await fetch(new URL('./vendor/unrar/js/unrar.wasm',import.meta.url));
      if(!response.ok) throw Error('Não foi possível carregar o extrator local.');
      const extractor=await createExtractorFromData({data:buffer,password:data.password||'',wasmBinary:await response.arrayBuffer()});
      const {arcHeader,fileHeaders}=extractor.getFileList();
      if(arcHeader.flags.volume) throw Error('RAR dividido em volumes não é compatível. Peça um RAR único.');
      let totalSize=0, entries=0, skipped=0, eligible=0;
      const unsupported=[];
      for(const h of fileHeaders){
        if(++entries>3000) throw Error('O RAR excede o limite de 3.000 entradas.');
        if(h.flags.directory) continue;
        if(!Number.isSafeInteger(h.unpSize)||h.unpSize<0) throw Error('Tamanho inválido no RAR.');
        totalSize+=h.unpSize;
        if(totalSize>700*MB) throw Error('Conteúdo descompactado acima de 700 MB.');
        if(IMAGE_EXTENSIONS.has(extension(h.name))){
          if(h.unpSize>64*MB) unsupported.push({name:h.name,reason:'Imagem acima de 64 MB.'});
          else eligible++;
        } else if(OTHER_IMAGES.has(extension(h.name))) unsupported.push({name:h.name,reason:'Formato de imagem ainda não suportado.'});
        else skipped++;
      }
      iterator=extractor.extract({files:h=>!h.flags.directory&&h.unpSize<=64*MB&&IMAGE_EXTENSIONS.has(extension(h.name))}).files;
      self.postMessage({type:'list',eligible,skipped,unsupported});
    } else if(data.type==='next' && iterator){
      const next=iterator.next();
      if(next.done){ iterator=null;self.postMessage({type:'end'});return; }
      const {fileHeader,extraction}=next.value;
      if(!(extraction instanceof Uint8Array)) throw Error('Não foi possível extrair '+fileHeader.name);
      const bytes=extraction.byteOffset===0&&extraction.byteLength===extraction.buffer.byteLength?extraction.buffer:extraction.slice().buffer;
      self.postMessage({type:'file',name:fileHeader.name,bytes},[bytes]);
    }
  }catch(error){ self.postMessage({type:'error',message:errorMessage(error),file:error.file||''}); }
};
