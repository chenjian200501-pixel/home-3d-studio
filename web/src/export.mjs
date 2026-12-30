import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {makeHome} from '../compiled/geometry.mjs';
import {zipSync,unzipSync,strToU8} from 'fflate';
export async function glb(plan) {
  const home=makeHome(plan);
  home.refresh({levels:plan.presets[Object.keys(plan.presets)[0]]});
  try {
    const buffer=await new GLTFExporter().parseAsync(home.root,{binary:true,onlyVisible:true});
    if(new DataView(buffer).getUint32(0,true)!==0x46546c67||new DataView(buffer).getUint32(8,true)!==buffer.byteLength)throw Error('GLB 模型导出失败');
    return new Blob([buffer],{type:'model/gltf-binary'});
  } finally {
    home.root.traverse(o=>{o.geometry?.dispose();o.material?.dispose()});
  }
}
export async function project(files) {
  const response=await fetch('./starter.zip');
  if(!response.ok)throw Error('未能加载工程模板，请重试。');
  const bundle=unzipSync(new Uint8Array(await response.arrayBuffer()));
  for(const f of ['index.html','points.csv','model.glb','plan.json']){
    bundle[f==='plan.json'?'home/'+f:'home/build/'+f]=new Uint8Array(await files[f].arrayBuffer());
  }
  bundle['home/使用说明.txt']=strToU8('直接打开 build/index.html 即可离线查看。\n编辑 plan.json 后在 home 目录使用 Node.js 22 或更新版本运行 npm ci、npm run check、npm run build。\n工程包含户型信息，请妥善保管。\n');
  return new Blob([zipSync(bundle,{level:3})],{type:'application/zip'});
}
