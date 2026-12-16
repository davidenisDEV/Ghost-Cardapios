export const IMAGE_EXTENSIONS = new Set(['png','jpg','jpeg','jfif','webp','avif','gif','bmp','ico','tiff','tif']);
export const OTHER_IMAGES = new Set(['heic','heif','raw','cr2','cr3','nef','arw','dng','psd','svg','jxl']);
export const extension = name => name.split(/[\\/]/).pop().split('.').pop().toLowerCase();
export function safeName(name, fallback='Fotos') {
  let s=String(name).normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,'_').trim().replace(/[. ]+$/g,'').slice(0,105).replace(/[. ]+$/g,'');
  if (!s || s==='.' || s==='..') s=fallback;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)) s='_'+s;
  return s;
}
export function archiveFolder(name) { return safeName(name.replace(/\.rar$/i,''))+' - Fotos'; }
export function uniqueFilename(path, ext, used) {
  const basename=path.split(/[\\/]/).pop().replace(/\.[^.]+$/,'');
  let base=safeName(basename,'Foto'), name=base+'.'+ext, n=2;
  while(used.has(name.toLocaleLowerCase('pt-BR'))) name=base+' ('+n+++').'+ext;
  used.add(name.toLocaleLowerCase('pt-BR'));
  return name;
}
export function nativeFormat(bytes) {
  if (bytes.length>=8 && [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)) return 'png';
  if (bytes.length>=3 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return 'jpeg';
  return null;
}
