import { archiveFolder, safeName, uniqueFilename, nativeFormat, extension } from './names.mjs';
const $=id=>document.getElementById(id);
let source=null, parent=null, worker=null, running=false, cancelled=false, job=0, pendingId=null, lastId=null, settings={}, processing=false;
let counts={}, total=0, processed=0, used=new Set(), target=null, outputPath='';
const MB=1024*1024, PIXELS=60_000_000;
const controls=['file','folder','chooseFolder','resetFolder','format','quality','auto','password','start'];
function log(message,type='') {const li=document.createElement('li');li.textContent=message;li.className=type;$('log').append(li);}
function status(message){$('status').textContent=message;}
function updateCounts(){for(const k of Object.keys(counts)) $(k).textContent=String(counts[k]);$('progress').value=processed;$('progress').max=Math.max(1,total);}
function setBusy(value){running=value;for(const id of controls) $(id).disabled=value;$('start').disabled=value||!source;$('cancel').hidden=!value;$('dropzone').setAttribute('aria-disabled',String(value));}
function fmtSize(size){return size<MB?(size/1024).toFixed(1)+' KB':(size/MB).toFixed(1)+' MB';}
function refreshFormat(){ $('qualityField').hidden=$('format').value!=='jpeg';$('qualityValue').textContent=$('quality').value+'%';}
function savePrefs(){chrome.storage.local.set({ghostPhotosPrefs:{format:$('format').value,quality:Number($('quality').value),auto:$('auto').checked}}).catch(()=>{});}
function theme(t){document.body.dataset.theme=t;$('theme').textContent=t==='dark'?'☀':'☾';}
async function init(){
 $('version').textContent=chrome.runtime.getManifest().version;
 const {theme:themeSetting,ghostTheme,ghostPhotosPrefs={}}=await chrome.storage.local.get(['theme','ghostTheme','ghostPhotosPrefs']);
 theme((themeSetting||ghostTheme)==='light'?'light':'dark');
 $('format').value=ghostPhotosPrefs.format==='png'?'png':'jpeg';
 $('quality').value=ghostPhotosPrefs.quality||92;$('auto').checked=ghostPhotosPrefs.auto!==false;refreshFormat();
}
$('theme').onclick=()=>{const t=document.body.dataset.theme==='dark'?'light':'dark';theme(t);chrome.storage.local.set({theme:t,ghostTheme:t});};
for(const id of ['format','quality','auto']) $(id).onchange=()=>{refreshFormat();savePrefs();};
$('quality').oninput=refreshFormat;
function setSource(file){
 if(running||!file)return;
 if(!/\.rar$/i.test(file.name)){source=null;$('selected').hidden=true;$('start').disabled=true;status('Selecione um arquivo com extensão .rar.');return;}
 if(file.size>200*MB){source=null;$('selected').hidden=true;$('start').disabled=true;status('Este RAR excede 200 MB.');return;}
 source=file;$('selected').hidden=false;$('fileName').textContent=file.name;$('fileSize').textContent=fmtSize(file.size);
 if(!$('folder').value.trim()||$('folder').dataset.auto==='true'){$('folder').value=archiveFolder(file.name);$('folder').dataset.auto='true';}
 $('start').disabled=false;status('Pronto para organizar '+file.name+'.');
 if($('auto').checked) start();
}
$('folder').oninput=()=>{$('folder').dataset.auto='false';};
$('file').onchange=()=>{setSource($('file').files[0]);$('file').value='';};
for(const name of ['dragenter','dragover'])$('dropzone').addEventListener(name,event=>{event.preventDefault();if(!running)$('dropzone').classList.add('drag');});
for(const name of ['dragleave','drop'])$('dropzone').addEventListener(name,event=>{event.preventDefault();$('dropzone').classList.remove('drag');if(name==='drop'&&!running){if(event.dataTransfer.files.length!==1){status('Solte somente um arquivo RAR por vez.');return;}setSource(event.dataTransfer.files[0]);}});
document.addEventListener('dragover',e=>e.preventDefault());document.addEventListener('drop',e=>e.preventDefault());
$('chooseFolder').onclick=async()=>{
 if(typeof window.showDirectoryPicker!=='function'){status('O seletor de pastas não está disponível. Use Downloads.');return;}
 try{parent=await window.showDirectoryPicker({mode:'readwrite',id:'ghost-fotos'});$('destinationName').textContent=parent.name;$('destinationHint').textContent='Será criada uma nova subpasta neste local.';$('resetFolder').hidden=false;}
 catch(e){if(e.name!=='AbortError') status('Não foi possível acessar a pasta. Use Downloads ou tente outro local.');}
};
$('resetFolder').onclick=()=>{parent=null;$('destinationName').textContent='Downloads / Ghost-Fotos';$('destinationHint').textContent='Uma subpasta será criada automaticamente.';$('resetFolder').hidden=true;};
async function destination(){
 const base=safeName($('folder').value||archiveFolder(source.name));
 if(parent){
   // Never reuse an existing directory; old files must not be overwritten.
   let name=base,n=2;
   for(;;){
     try{await parent.getDirectoryHandle(name);name=base+' ('+n+++')';}
     catch(e){if(e.name==='NotFoundError')break;if(e.name==='TypeMismatchError'){name=base+' ('+n+++')';continue;}throw e;}
     if(n>10000)throw Error('Muitas pastas com este nome.');
   }
   target=await parent.getDirectoryHandle(name,{create:true});
   outputPath=parent.name+'/'+name;
 } else {
   // A job-specific suffix guarantees a separate Downloads directory across runs.
   target=null;const stamp=new Date().toISOString().replace(/[:.]/g,'-').replace('T','_').replace('Z','');
   outputPath='Ghost-Fotos/'+base+' - '+stamp+'-'+crypto.randomUUID().slice(0,6);
 }
 $('output').textContent='Destino: '+(target?'':'Downloads / ')+outputPath;
}
const mime={png:'image/png',jpeg:'image/jpeg',jpg:'image/jpeg',jfif:'image/jpeg',gif:'image/gif',avif:'image/avif',bmp:'image/bmp',webp:'image/webp',ico:'image/x-icon',tif:'image/tiff',tiff:'image/tiff'};
function dimensionsOK(w,h){if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<=0||h<=0||w*h>PIXELS||w>32767||h>32767)throw Error('Dimensões inválidas ou acima de 60 megapixels.');}
async function convert(bytes,name,format,quality){
 const input=new Uint8Array(bytes),original=nativeFormat(input);
 if(original){
   // No canvas, no recompression, no metadata removal for existing JPEG/PNG.
   return {blob:new Blob([bytes],{type:mime[original]}),ext:original,copied:true};
 }
 const ext=extension(name),canvas=document.createElement('canvas'),context=canvas.getContext('2d');
 let bitmap;
 try{
   if(ext==='tif'||ext==='tiff'){
     const ifds=globalThis.UTIF.decode(bytes),ifd=ifds[0];
     if(!ifd)throw Error('TIFF sem imagens.');
     const w=Number(ifd.t256?.[0]),h=Number(ifd.t257?.[0]);dimensionsOK(w,h);
     globalThis.UTIF.decodeImage(bytes,ifd);
     const rgba=globalThis.UTIF.toRGBA8(ifd);canvas.width=w;canvas.height=h;
     context.putImageData(new ImageData(new Uint8ClampedArray(rgba),w,h),0,0);
   }else{
     bitmap=await createImageBitmap(new Blob([bytes],{type:mime[ext]||''}));dimensionsOK(bitmap.width,bitmap.height);
     canvas.width=bitmap.width;canvas.height=bitmap.height;context.drawImage(bitmap,0,0);
   }
   if(format==='jpeg'){context.globalCompositeOperation='destination-over';context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);}
   const blob=await new Promise(resolve=>canvas.toBlob(resolve,mime[format],quality/100));
   if(!blob||blob.type!==mime[format])throw Error('O navegador não conseguiu gerar a imagem.');
   return {blob,ext:format,copied:false};
 }finally{bitmap?.close();canvas.width=0;canvas.height=0;}
}
async function waitDownload(id){
 return new Promise((resolve,reject)=>{
   let done=false;
   function finish(error){if(done)return;done=true;clearTimeout(timeout);chrome.downloads.onChanged.removeListener(onChange);error?reject(error):resolve();}
   function onChange(delta){if(delta.id!==id)return;if(delta.state?.current==='complete')finish();else if(delta.state?.current==='interrupted')finish(Error('Download interrompido: '+(delta.error?.current||'verifique o Chrome')));}
   const timeout=setTimeout(()=>{chrome.downloads.cancel(id).catch(()=>{});finish(Error('Tempo limite do download. Verifique as permissões do Chrome.'));},120000);
   chrome.downloads.onChanged.addListener(onChange);
   chrome.downloads.search({id}).then(([item])=>{if(item?.state==='complete')finish();else if(item?.state==='interrupted')finish(Error('Download interrompido.'));}).catch(finish);
 });
}
async function writeFile(name,blob){
 if(target){
   const handle=await target.getFileHandle(name,{create:true}),stream=await handle.createWritable();
   try{await stream.write(blob);await stream.close();}catch(e){await stream.abort().catch(()=>{});throw e;}
 }else{
   const url=URL.createObjectURL(blob);
   try{
     const id=await chrome.downloads.download({url,filename:outputPath+'/'+name,conflictAction:'uniquify',saveAs:false});
     pendingId=id;
     if(cancelled)await chrome.downloads.cancel(id).catch(()=>{});
     await waitDownload(id);lastId=id;
   }finally{pendingId=null;URL.revokeObjectURL(url);}
 }
}
function finish(message){
 worker?.terminate();worker=null;setBusy(false);status(message);$('openFolder').hidden=lastId===null;
 if(target&&counts.copied+counts.converted>0) $('output').textContent='Salvo em: '+outputPath+' (abra pelo Explorador de Arquivos).';
}
$('openFolder').onclick=()=>{if(lastId!==null)chrome.downloads.show(lastId);};
async function start(){
 if(running||!source)return;
 const current=++job;cancelled=false;lastId=null;target=null;pendingId=null;
 counts={copied:0,converted:0,failed:0,skipped:0};total=0;processed=0;used=new Set();updateCounts();
 $('log').replaceChildren();$('output').textContent='';$('openFolder').hidden=true;setBusy(true);
 settings={format:$('format').value,quality:Number($('quality').value)};
 status('Lendo o conteúdo do RAR…');
 try{
   worker=new Worker(new URL('./rar-worker.mjs',import.meta.url),{type:'module'});
   worker.onerror=event=>{if(current===job&&running){log(event.message||'Falha no extrator RAR.','error');finish('Falha no extrator. Confira o arquivo.');}};
   worker.onmessage=async({data})=>{
     if(current!==job||cancelled||!running)return;
     processing=true;
     try{
       if(data.type==='list'){
         counts.skipped=data.skipped;counts.failed=data.unsupported.length;total=data.eligible;
         for(const row of data.unsupported)log(row.name+' — '+row.reason,'error');
         updateCounts();
         if(!total){finish('Nenhuma imagem compatível encontrada.');return;}
         await destination();if(cancelled||current!==job)return;
         status('Organizando '+total+' imagens…');worker.postMessage({type:'next'});
       }else if(data.type==='file'){
         try{
           const result=await convert(data.bytes,data.name,settings.format,settings.quality);
           if(cancelled||current!==job)return;
           const name=uniqueFilename(data.name,result.ext,used);
           await writeFile(name,result.blob);
           if(cancelled||current!==job)return;
           counts[result.copied?'copied':'converted']++;log((result.copied?'Copiada: ':'Convertida: ')+data.name+' → '+name,'ok');
         }catch(e){if(!cancelled){counts.failed++;log(data.name+' — '+(e.name==='InvalidStateError'?'Não foi possível decodificar a imagem.':e.message||'Falha ao processar a imagem.'),'error');}}
         if(cancelled||current!==job)return;
         processed++;updateCounts();status('Processando '+processed+' de '+total+' imagens…');worker.postMessage({type:'next'});
       }else if(data.type==='end'){
         const saved=counts.copied+counts.converted;finish(saved+' imagem(ns) salva(s).'+(counts.failed?' '+counts.failed+' não processada(s); confira os detalhes.':' Tudo pronto!'));
       }else if(data.type==='error'){
         log((data.file?data.file+' — ':'')+data.message,'error');
         const remaining=Math.max(0,total-processed);counts.failed+=remaining;updateCounts();finish('Extração interrompida. '+data.message);
       }
     }catch(e){log(e.message||'Falha ao preparar a pasta.','error');finish('Não foi possível preparar a pasta de destino.');}
     finally{processing=false;}
   };
   worker.postMessage({type:'start',file:source,password:$('password').value});
 }catch(e){log(e.message,'error');finish('Não foi possível iniciar o extrator.');}
}
$('start').onclick=start;
$('cancel').onclick=async()=>{
 cancelled=true;worker?.terminate();worker=null;$('cancel').disabled=true;status('Cancelando…');
 if(pendingId!==null)await chrome.downloads.cancel(pendingId).catch(()=>{});
 // Wait for any in-flight write to settle before a new job can start.
 while(processing)await new Promise(r=>setTimeout(r,50));
 ++job;$('cancel').disabled=false;finish('Processamento cancelado. Os arquivos já salvos permanecem no destino.');
};
init().catch(()=>{theme('dark');refreshFormat();});
