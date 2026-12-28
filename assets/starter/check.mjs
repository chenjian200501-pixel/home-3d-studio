import fs from 'node:fs';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const ok=(condition,issue)=>assert(condition,issue);
const list=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
const name=s=>typeof s==='string'&&s.trim().length>0;
const id=s=>typeof s==='string'&&/^[a-z][a-z0-9_-]*$/i.test(s)&&!(s in Object.prototype);
function ids(rows,group){
  ok(Array.isArray(rows),group+' 需要数组');
  const keys=new Set();
  for(const r of rows){
    ok(id(r.id)&&!keys.has(r.id),group+' 编号错误或重复 '+r.id); keys.add(r.id);
    if(group!=='parts')ok(name(r.name),group+' 名称缺失 '+r.id);
  }
  return keys;
}
// OBB footprint in drafting coordinates. Touching is not penetration.
function pose(o,a,t){
  let [x,y,z]=o.at, angle=0;
  if(a?.type==='hinge'){
    const [u,v]=a.pivot; angle=t*a.degrees*Math.PI/180;
    const c=Math.cos(angle),s=Math.sin(angle);
    [x,y]=[u+(x-u)*c-(y-v)*s,v+(x-u)*s+(y-v)*c];
  }else if(a?.type==='slide'){[x,y,z]=o.at.map((n,i)=>n+t*a.delta[i]);}
  const c=Math.cos(angle),s=Math.sin(angle);
  return {x,y,z,axes:[[c,s],[-s,c]],half:o.size.map(n=>n/2)};
}
function overlap(a,b){
  if(Math.abs(a.z-b.z)>=a.half[2]+b.half[2]-1e-6)return false;
  const radius=(o,x,y)=>o.axes.reduce((d,[u,v],i)=>d+o.half[i]*Math.abs(x*u+y*v),0);
  return [...a.axes,...b.axes].every(([x,y])=>Math.abs((a.x-b.x)*x+(a.y-b.y)*y)<radius(a,x,y)+radius(b,x,y)-1e-6);
}
export function validate(p){
  ok(p.version===1&&name(p.title)&&name(p.caption),'version=1，需要标题和副标题');
  const room=ids(p.rooms,'rooms'),parts=ids(p.parts,'parts'),actions=ids(p.actions,'actions'),lights=ids(p.circuits,'circuits');
  ids([...p.outlets,...p.stations],'points');ok(parts.size&&room.size,'需要房间和构件');
  for(const r of p.rooms)ok(list(r.bounds,4)&&r.bounds[0]<r.bounds[2]&&r.bounds[1]<r.bounds[3],r.id+' 边界');
  for(const o of p.parts){
    ok(list(o.at,3)&&list(o.size,3)&&Math.min(...o.size)>0,o.id+' 尺寸');
    ok(Object.hasOwn(p.palette,o.mat)&&/^#[\da-f]{6}$/i.test(p.palette[o.mat]),o.id+' 材质');
    ok([undefined,'both','design','existing'].includes(o.phase)&&[undefined,'box','ball','cylinder'].includes(o.shape),o.id+' 阶段或形状');
    ok(o.action===undefined||actions.has(o.action),o.id+' 动作引用');
    if(o.round!==undefined)ok(Number.isFinite(o.round)&&o.round>=0&&o.round<=Math.min(...o.size)/2,o.id+' 圆角半径');
  }
  for(const c of p.circuits)ok(Number.isFinite(c.kelvin)&&c.kelvin>=1000&&c.kelvin<=10000&&c.fixtures.length&&c.fixtures.every(f=>list(f,4)&&f[3]>0),c.id+' 色温或灯位');
  const wired=new Set();
  for(const s of p.stations){
    ok(s.keys.length>0&&new Set(s.keys).size===s.keys.length&&s.keys.every(k=>lights.has(k)),s.id+' 灯组引用有误');
    s.keys.forEach(k=>wired.add(k));
  }
  for(const k of lights)ok(wired.has(k),k+' 未关联控制点');
  for(const o of p.outlets)ok(Number.isInteger(o.count)&&o.count>0,o.id+' 插座数量');
  for(const q of [...p.stations,...p.outlets])ok(list(q.at,3)&&q.at[2]>=0&&['N','E','S','W'].includes(q.face),q.id+' 点位');
  for(const [scene,groups] of Object.entries(p.presets))for(const [k,v] of Object.entries(groups))ok(lights.has(k)&&Number.isFinite(v)&&v>=0&&v<=100,scene+' 灯组或百分比');
  let pairs=0;
  for(const a of p.actions){
    const moving=p.parts.filter(o=>o.action===a.id);ok(moving.length&&!parts.has(a.id),a.id+' 无构件或与构件重名');
    if(a.type==='curtain'){ok(list(a.pivot,2)&&Number.isFinite(a.scale)&&a.scale>0,a.id+' 帘布');continue;}
    ok(a.type==='slide'?list(a.delta,3)&&Math.hypot(...a.delta)>0:a.type==='hinge'&&list(a.pivot,2)&&Number.isFinite(a.degrees)&&a.degrees!==0,a.id+' 动作参数');
    const obstacles=new Set();
    for(const k of a.against||[]){
      const matches=p.parts.filter(o=>o.id===k||o.action===k);
      ok(matches.length&&matches.every(o=>o.action!==a.id),a.id+' 障碍物引用有误 '+k);
      matches.forEach(o=>obstacles.add(o));
    }
    if(!obstacles.size)console.warn(a.id+' 未指定检查对象');
    const n=Math.ceil(a.type==='slide'?Math.hypot(...a.delta)/5:Math.abs(a.degrees));
    for(const o of moving)for(const b of obstacles){
      if((b.phase||'both')!=='both'&&(o.phase||'both')!=='both'&&o.phase!==b.phase)continue;
      pairs++;
      for(let i=0;i<=n;i++)ok(!overlap(pose(o,a,i/n),pose(b,null,0)),a.id+' / '+o.id+' 与 '+b.id+' 在行程 '+(100*i/n).toFixed(1)+'% 发生包围盒重叠');
    }
  }
  return {rooms:room.size,parts:parts.size,circuits:lights.size,points:p.stations.length+p.outlets.length,keys:p.stations.reduce((n,q)=>n+q.keys.length,0),sampledPairs:pairs};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) console.log(validate(JSON.parse(fs.readFileSync('plan.json'))));
