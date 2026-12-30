import QRCode from 'qrcode';
import fs from 'node:fs';
import { build } from 'esbuild';
import { zipSync, strToU8 } from 'fflate';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Build from the repository layout even when invoked from a different directory.
process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const root=path.resolve('..');
const studioURL=new URL(process.env.STUDIO_URL || 'https://home-3d-workshop.netlify.app/');
if(studioURL.protocol!=='https:' || studioURL.username || studioURL.password ||
   !studioURL.href.endsWith('/') || /[?#]/.test(studioURL.href)){
  throw Error('STUDIO_URL 需要填写以 / 结尾的公开 HTTPS 网址，不含密钥、查询参数或片段。');
}
const model=root+'/assets/starter/', read=f=>fs.readFileSync(f,'utf8');
const modules=path.resolve('node_modules');
const dest=path.resolve('dist');
const copy=(from,to)=>{fs.mkdirSync(path.dirname(dest+'/'+to),{recursive:true});fs.copyFileSync(from,dest+'/'+to);};
const write=(file,d)=>fs.writeFileSync(dest+'/'+file,d);
const clean=()=>{fs.rmSync(dest,{recursive:true,force:true});fs.mkdirSync(dest);fs.mkdirSync('compiled',{recursive:true});};
clean();
const qr={color:{dark:'#153A32FF',light:'#FFFFFFFF'},margin:5,errorCorrectionLevel:'Q',scale:24};
await QRCode.toFile(dest+'/studio-qr.png',studioURL.href,qr);
// Only public source files and the synthetic example are eligible for the site.
for(const name of ['floor.png','tour.mp4','warm.jpg'])copy(root+'/assets/examples/'+name,'demo/'+name);
for(const name of ['style.css','interior.webp'])copy('src/'+name,name);
// GitHub Pages ignores Netlify's _headers. Carry the supported CSP into the HTML as well.
const csp=read('src/_headers').match(/Content-Security-Policy: (.+)/)[1].replace(/frame-ancestors [^;]+; */,'');
write('index.html',read('src/index.html').replace('<meta charset="utf-8">',
  '<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="'+csp+'">'));
if(studioURL.hostname.endsWith('.github.io'))write('.nojekyll','');
else copy('src/_headers','_headers');
for(const file of ['pdf.min.mjs','pdf.worker.min.mjs'])copy('node_modules/pdfjs-dist/legacy/build/'+file,'pdf/'+file.replace('.mjs','.js'));
for(const d of ['standard_fonts','cmaps','wasm'])fs.cpSync('node_modules/pdfjs-dist/'+d,dest+'/pdf/'+d,{recursive:true});
for(const [from,to] of [['tesseract.js/dist/worker.min.js','worker.js'],['tesseract.js-core/tesseract-core-lstm.wasm.js','core.js']])copy('node_modules/'+from,'ocr/'+to);
for(const l of ['eng','chi_sim'])copy('node_modules/@tesseract.js-data/'+l+'/4.0.0_best_int/'+l+'.traineddata.gz','ocr/'+l+'.traineddata.gz');
const deps=['three/LICENSE','fflate/LICENSE','pdfjs-dist/LICENSE','tesseract.js/LICENSE.md','tesseract.js-core/LICENSE','tesseract.js/dist/worker.min.js.LICENSE.txt'];
write('licenses.txt',deps.map(name=>name+'\n'+read('node_modules/'+name)).join('\n\n')+'\nTesseract tessdata_fast eng, chi_sim — Apache License 2.0 (see above).\n');
const options={bundle:true,minify:true,platform:'browser',target:'es2020',nodePaths:[modules],legalComments:'inline',logLevel:'warning'};
const viewer=(await build({...options,entryPoints:[model+'viewer.mjs'],format:'iife',write:false})).outputFiles[0].text;
const frame=read(model+'template.html').replace('</style>', '@media(max-width:339px){header{padding:7px;gap:3px}h1{font-size:13px;white-space:nowrap}nav button{padding:4px 6px;white-space:nowrap;font-size:12px}}</style>');
write('viewer.txt',frame
  .replace('<!--license-->',()=>'<!-- '+read('node_modules/three/LICENSE')+' -->')
  .replace('/*viewer*/',()=>viewer.replace(/<\/script/gi,'<\\/script')));
const files={'home/private/':new Uint8Array(),'home/.gitignore':strToU8('node_modules/\nbuild/\npublish/\nprivate/\n.netlify/\n.env*\n*.log\n.DS_Store\n')};
for(const f of ['build.mjs','check.mjs','geometry.mjs','viewer.mjs','template.html','package.json','package-lock.json'])files['home/'+f]=fs.readFileSync(model+f);
files['home/template.html']=strToU8(frame);
for(const f of ['evidence.py','smoke.mjs','share.mjs','release.py'])files['home/tools/'+f]=fs.readFileSync(root+'/scripts/'+f);
write('starter.zip',zipSync(files,{mtime:new Date(2020,0,1)}));
fs.copyFileSync(model+'geometry.mjs','compiled/geometry.mjs');
const check=read(model+'check.mjs');
fs.writeFileSync('compiled/check.mjs','function assert(ok,msg){if(!ok)throw new Error(msg)}\n'+check.slice(check.indexOf('const ok='),check.lastIndexOf('if(process.argv')));
await build({...options,entryPoints:['src/app.mjs'],format:'esm',splitting:true,outdir:'dist',chunkNames:'lib/[name]-[hash]'});
console.log('Static app ready');
