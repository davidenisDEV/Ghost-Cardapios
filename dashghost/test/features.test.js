import test from 'node:test';
import assert from 'node:assert/strict';
import {parseImages,imageById,imagePath,MAX_IMAGE_BYTES} from '../lib/attachments.js';
import {accessRow,sheetsConfigured} from '../lib/sheets.js';
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+y6l0AAAAASUVORK5CYII=';
test('validated raster images use independent identifiers and metadata',()=>{
 const [a,b]=parseImages([{name:'print.png',data:'data:image/png;base64,'+png},{name:'print.png',data:'data:image/png;base64,'+png}]);
 assert.notEqual(a.meta.id,b.meta.id);assert.equal(a.meta.type,'image/png');assert.equal(a.meta.size,a.bytes.length);
 assert.equal(imagePath(a.meta.id),'dashghost/images/'+a.meta.id);
 assert.equal(imageById({tickets:[{attachments:[a.meta]}]},a.meta.id),a.meta);
 assert.equal(imageById({tickets:[]},a.meta.id),null);
});
test('attachments reject forged content, SVG, count and excessive bytes',()=>{
 assert.throws(()=>parseImages([{data:'data:image/png;base64,SGVsbG8='}]));
 assert.throws(()=>parseImages([{data:'data:image/svg+xml;base64,PHN2Zz4='}]));
 assert.throws(()=>parseImages(Array(4).fill({data:'data:image/png;base64,'+png})));
 assert.throws(()=>parseImages([{data:'data:image/png;base64,'+Buffer.alloc(MAX_IMAGE_BYTES+1).toString('base64')}]));
 assert.deepEqual(parseImages(undefined),[]);
});
test('access rows use Fortaleza date/time even crossing midnight and do not include access codes',()=>{
 const r={id:'abc',at:'2026-12-16T01:02:03.000Z',name:'=FORMULA()',role:'member',code:'secret'};
 assert.deepEqual(accessRow(r),['15/12/2026','22:02:03','=FORMULA()','Colaborador','abc']);
 assert.equal(sheetsConfigured({}),false);
 assert.equal(sheetsConfigured({GHOST_GOOGLE_SERVICE_ACCOUNT_JSON:'invalid'}),false);
});
