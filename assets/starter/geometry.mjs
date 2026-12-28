import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
const xyz=([x,y,z])=>[x/1000,z/1000,y/1000];

export function makeHome(p){
  const root=new T.Group(),materials=new Map(),groups=new Map(),parts=[],lamps=[];
  root.name='Home';
  const create=(color,shape,at,size,name,parent=root,round=0)=>{
    const [x,y,z]=xyz(size);
    const geo=shape==='ball'?new T.SphereGeometry(.5,24,16).scale(x,y,z):
      shape==='cylinder'?new T.CylinderGeometry(.5,.5,1,36).scale(x,y,z):
      round?new RoundedBoxGeometry(x,y,z,2,round/1000):new T.BoxGeometry(x,y,z);
    if(!materials.has(color))materials.set(color,new T.MeshStandardMaterial({color,roughness:.82}));
    const m=new T.Mesh(geo,materials.get(color));m.name=name;m.position.set(...xyz(at));m.castShadow=m.receiveShadow=true;
    parent.add(m);return m;
  };
  for(const a of p.actions){
    const pivot=new T.Group(),frame=new T.Group();
    pivot.name=a.name;pivot.userData.action=a.id;
    if(a.pivot){pivot.position.set(...xyz([...a.pivot,0]));frame.position.copy(pivot.position).negate();}
    pivot.add(frame);root.add(pivot);groups.set(a.id,{a,pivot,frame});
  }
  for(const o of p.parts){
    const mesh=create(p.palette[o.mat],o.shape,o.at,o.size,o.id,groups.get(o.action)?.frame,o.round);
    mesh.userData={id:o.id,phase:o.phase||'both',action:o.action||''};
    parts.push([mesh,o]);
  }
  const hardware=[];
  for(const q of [...p.stations,...p.outlets]){
    const vertical=q.face==='E'||q.face==='W';
    const n=q.keys?1:q.count;
    const w=86*n,dim=(l,d,h)=>vertical?[d,l,h]:[l,d,h];
    const panel=create('#fdf9ef','box',q.at,dim(w,16,86),q.id,root,4);
    panel.userData={...q};hardware.push(panel);
    const count=q.keys?.length||n,dir=['S','E'].includes(q.face)?1:-1;
    for(let j=0;j<count;j++){
      // Left to right as a person facing the panel sees it. +Y in the plan is south.
      const k=(j+.5-count/2)*w/count*(['E','N'].includes(q.face)?-1:1);
      const at=q.at.map((v,i)=>v+(i===2?0:i===(vertical?1:0)?k:dir*9));
      const key=create(q.keys?'#c4b397':'#635345','box',at,dim(q.keys?w/count-4:30,4,q.keys?50:19),q.id+'-'+j);
      key.userData={station:q.id,key:q.keys?.[j]||''};hardware.push(key);
    }
  }
  for(const c of p.circuits)for(const [x,y,z,r] of c.fixtures){
    const col=c.kelvin<=3000?'#ffbd77':c.kelvin<=3800?'#ffdfae':'#fff1dc';
    const disk=create('#ece7db','cylinder',[x,y,z],[r*2,r*2,26],c.id);
    disk.material=disk.material.clone();disk.material.emissive.set(col);disk.castShadow=false;
    const light=new T.PointLight(col,0,z<500?1.65:5,2);
    light.position.set(...xyz([x,y,z-55]));
    lamps.push({disk,light,c,z});disk.userData.circuit=c.id;
  }
  function pose(id,t){
    const {a,pivot}=groups.get(id);
    if(a.type==='hinge')pivot.rotation.y=-a.degrees*t*Math.PI/180;
    if(a.type==='slide')pivot.position.set(...xyz(a.delta)).multiplyScalar(t);
    if(a.type==='curtain')pivot.scale.x=1+t*(a.scale-1);
  }
  function refresh({phase='design',section=false,roof=false,ceilingLights=true,levels={}}={}){
    for(const [mesh,o] of parts)mesh.visible=(!o.phase||o.phase==='both'||o.phase===phase)&&(!o.cut||!section)&&(!o.roof||roof);
    for(const o of hardware)o.visible=phase==='design';
    for(const {disk,light,c,z} of lamps){
      const f=phase==='existing'?0:(levels[c.id]||0)/100;
      disk.visible=phase==='design'&&(ceilingLights||z<1800);
      disk.material.emissiveIntensity=f*1.45;
      light.intensity=f*(z<500?.5:z<1800?1.1:5.7);
    }
  }
  return {root,groups,lamps,pose,refresh};
}
