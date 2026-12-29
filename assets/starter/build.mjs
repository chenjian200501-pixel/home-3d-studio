import fs from 'node:fs';
import { build } from 'esbuild';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { makeHome } from './geometry.mjs';
import { validate } from './check.mjs';
const read=f=>fs.readFileSync(f,'utf8');
const job=process.argv[2];
if(job!==undefined&&!/^[0-9a-f]{24}$/.test(job))throw Error('Invalid job ID');
const base=job?'private/jobs/'+job+'/':'';
const p=JSON.parse(read(base+'plan.json'));
const report=validate(p);
const out=base+'build';
fs.mkdirSync(out,{recursive:true});
if(fs.lstatSync(out).isSymbolicLink())throw Error('build 不能是符号链接');
const write=(f,data)=>{
  const dest=out+'/'+f;
  if(fs.lstatSync(dest,{throwIfNoEntry:false})?.isSymbolicLink())throw Error('输出目标为符号链接');
  fs.writeFileSync(dest,data);
};
const code=(await build({entryPoints:['viewer.mjs'],write:false,bundle:true,platform:'browser',format:'iife',target:'es2020',minify:true,legalComments:'inline'})).outputFiles[0].text;
const html=read('template.html')
  .replace('<!--license-->',()=>'<!-- '+read('node_modules/three/LICENSE')+' -->')
  .replace('/*plan*/',()=>JSON.stringify(p).replaceAll('<','\\u003c'))
  .replace('/*viewer*/',()=>code.replace(/<\/script/gi,'<\\/script'));
const lines=[['类别','编号','名称','朝向','X/mm','Y/mm','高度/mm','容量或按键顺序','色温/K']];
for(const s of p.stations) lines.push(['面板',s.id,s.name,s.face,...s.at,s.keys.map(k=>p.circuits.find(c=>c.id===k).name).join('、'),'']);
for(const s of p.outlets) lines.push(['插座',s.id,s.name,s.face,...s.at,s.count,'']);
for(const c of p.circuits)c.fixtures.forEach((f,i)=>lines.push(['灯具',c.id+'-'+(i+1),c.name,'',...f.slice(0,3),c.id,c.kelvin]));
const escape=v=>'"'+String(v).replace(/^([\s]*[=+@-])/,"'$1").replaceAll('"','""')+'"';
const csv='\ufeff'+lines.map(r=>r.map(escape).join(',')).join('\r\n');
// Node has Blob, the exporter additionally uses the asynchronous FileReader callback.
globalThis.FileReader=class{async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend();}};
const home=makeHome(p);
home.refresh({levels:p.presets[Object.keys(p.presets)[0]]});
const buf=Buffer.from(await new GLTFExporter().parseAsync(home.root,{binary:true,onlyVisible:true}));
if(buf.toString('ascii',0,4)!=='glTF'||buf.readUInt32LE(8)!==buf.length)throw Error('GLB header');
const gltf=JSON.parse(buf.toString('utf8',20,20+buf.readUInt32LE(12)));
if(!gltf.meshes?.length)throw Error('GLB 无网格');
// Sort exported button centers along the viewer's right vector and compare to the schedule.
for(const s of p.stations){
  const [dx,dz]=({N:[-1,0],E:[0,-1],S:[1,0],W:[0,1]})[s.face];
  const position=n=>dx*(n.translation?.[0]??n.matrix?.[12]??0)+dz*(n.translation?.[2]??n.matrix?.[14]??0);
  const strip=gltf.nodes.filter(n=>n.extras?.station===s.id).sort((a,b)=>position(a)-position(b));
  if(strip.length!==s.keys.length||strip.some((n,i)=>n.extras.key!==s.keys[i]||(i&&position(n)<=position(strip[i-1]))))throw Error('GLB 按键顺序与面板不符 '+s.id);
}
write('model.glb',buf);write('points.csv',csv);write('index.html',html);
console.log('本地构建完成',report, {glbMeshes:gltf.meshes.length});
