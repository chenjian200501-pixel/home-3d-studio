import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {makeHome} from './geometry.mjs';
const $=id=>document.getElementById(id),el=(parent,tag,text,cls='')=>{
  const b=document.createElement(tag);b.textContent=text;b.className=cls;parent.append(b);return b;
};
const button=(target,name,fn,state,cls)=>{
  const b=el(target,'button',name,cls);
  if(state!=null)b.setAttribute('aria-pressed',String(state));
  b.onclick=fn;return b;
};
const p=JSON.parse($('plan').textContent),board=$('info'),stage=$('stage'),view=$('view');
document.title=$('title').textContent=p.title;$('sub').textContent=p.caption;
const scene=new T.Scene(),home=makeHome(p);
scene.add(home.root);
const sky=new T.HemisphereLight(0xfff8ea,0xd1c2b6,1.75);
const sun=new T.DirectionalLight(0xfff1d7,2.1);
const renderer=new T.WebGLRenderer({canvas:view,antialias:true,alpha:true,preserveDrawingBuffer:false});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.shadowMap.enabled=true;
renderer.shadowMap.type=T.PCFSoftShadowMap;
const camera=new T.OrthographicCamera(-5,5,4,-4,.01,200), orbit=new OrbitControls(camera,view);
orbit.maxPolarAngle=Math.PI*.49;orbit.minZoom=.38;orbit.maxZoom=12;
const box=new T.Box3().setFromObject(home.root),center=box.getCenter(new T.Vector3()),extent=box.getSize(new T.Vector3());
const radius=Math.max(extent.x,extent.z,extent.y);
sun.position.copy(center).add(new T.Vector3(-2,9,4));sun.target.position.copy(center);sun.castShadow=true;
Object.assign(sun.shadow.camera,{left:-radius,right:radius,top:radius,bottom:-radius,near:.1,far:50});
sun.shadow.mapSize.set(1536,1536);sun.shadow.normalBias=.005;sun.shadow.bias=-.00016;
scene.add(sky,sun,sun.target);
for(const l of home.lamps)scene.add(l.light);
const tabs={home:'户型',moves:'开合',lights:'灯控',power:'点位'};
let tab=new URLSearchParams(location.search).get('view');if(!Object.hasOwn(tabs,tab))tab='home';
const presets=Object.keys(p.presets),levels={...p.presets[presets[0]]},progress={},targets={};
let phase='design',activeRoom='',focus='',preset=presets[0],map=tab==='power',top=false;
const reduced=matchMedia('(prefers-reduced-motion:reduce)');
let frame=0;
function draw(){if(!frame)frame=requestAnimationFrame(()=>{
  frame=0;let more=false;
  for(const a of p.actions){
    const now=progress[a.id]||0,dest=targets[a.id]||0;
    if(now===dest)continue;
    const v=reduced.matches||Math.abs(dest-now)<.003?dest:now+.19*(dest-now);
    progress[a.id]=v;home.pose(a.id,v);more=true;
  }
  if(!map)renderer.render(scene,camera);
  if(more)draw();
});}
orbit.addEventListener('change',draw);
function fit(id=activeRoom,up=top){
  top=up;activeRoom=id;
  const r=p.rooms.find(t=>t.id===id);
  let width=extent.x,depth=extent.z,target=center.clone();
  if(r){
    const [x,y,X,Y]=r.bounds;
    target.set((x+X)/2000,center.y,(y+Y)/2000);width=(X-x)/1000;depth=(Y-y)/1000;
  }
  const aspect=stage.clientWidth/Math.max(1,stage.clientHeight);
  const pad=stage.clientHeight<=445&&stage.clientWidth>stage.clientHeight?Math.max(1,stage.clientWidth/Math.max(1,stage.clientWidth-110)):1;
  const h=pad*(up?Math.max(width/aspect,depth)*1.2:Math.max((width*.96+depth*.35)/aspect,(depth*.94+width*.32)*.72+extent.y*.68)*1.17);
  Object.assign(camera,{left:-h*aspect/2,right:h*aspect/2,top:h/2,bottom:-h/2,zoom:1});
  camera.position.copy(target).add(up?new T.Vector3(0,13,.001):new T.Vector3(4,12,11));
  orbit.target.copy(target);camera.updateProjectionMatrix();orbit.update();draw();
}
new ResizeObserver(()=>{renderer.setSize(stage.clientWidth,stage.clientHeight,false);fit();}).observe(stage);
$('reset').onclick=()=>{fit('',false);sync();};
$('top').onclick=()=>{fit(activeRoom,!top);sync()};
for(const [key,k] of [['plus',1.3],['minus',1/1.3]])$(key).onclick=()=>{
  camera.zoom=T.MathUtils.clamp(camera.zoom*k,orbit.minZoom,orbit.maxZoom);camera.updateProjectionMatrix();draw();
};
const label=id=>p.circuits.find(c=>c.id===id).name;
function toggle(id){levels[id]=levels[id]?0:100;focus=id;preset='';sync();}
function svgMap(){
  const host=$('map');host.replaceChildren();
  const drawSVG=(parent,t,a,txt='')=>{
    const node=document.createElementNS('http://www.w3.org/2000/svg',t);
    for(const [k,v]of Object.entries(a))node.setAttribute(k,v);
    node.textContent=txt;parent.append(node);return node;
  };
  const [x,y,w,h]=[box.min.x*1000,box.min.z*1000,extent.x*1000,extent.z*1000],scale=Math.max(w,h)/7000;
  const svg=drawSVG(host,'svg',{viewBox:[x-280*scale,y-280*scale,w+560*scale,h+560*scale].join(' ')});
  const roomText=[];
  for(const r of p.rooms){
    const [A,B,C,D]=r.bounds;
    drawSVG(svg,'rect',{x:A,y:B,width:C-A,height:D-B,fill:'#fffcf2',stroke:'#446052','stroke-width':28*scale});
    const size=Math.min(230*scale,(C-A)*.8/r.name.length,(D-B)*.2);
    const label=drawSVG(svg,'text',{x:A+size*.75,y:D-size*1.1,'font-size':size,fill:'#777563'},r.name);
    roomText.push(label.getBBox());
  }
  for(const o of p.parts){
    if(o.phase==='existing'||o.roof||o.at[2]<35||o.size[2]<145)continue;
    const [a,b]=o.at,[u,v]=o.size;
    drawSVG(svg,'rect',{x:a-u/2,y:b-v/2,width:u,height:v,fill:p.palette[o.mat],opacity:.32,stroke:'#867562','stroke-width':7*scale});
  }
  // Keep real anchors for dimensions and wiring. Move crowded labels only.
  const occupied=[], leaders=drawSVG(svg,'g',{'pointer-events':'none'}), markers=drawSVG(svg,'g',{});
  function labelAt([a,b]){
    for(let ring=0;ring<=12;ring++){
      const steps=ring?12*ring:1, radius=ring*210*scale;
      for(let i=0;i<steps;i++){
        const angle=i*2*Math.PI/steps;
        const u=a+radius*Math.cos(angle),v=b+radius*Math.sin(angle);
        if(u<x-65*scale||u>x+w+65*scale||v<y-65*scale||v>y+h+65*scale)continue;
        if(occupied.some(([l,t])=>Math.hypot(u-l,v-t)<398*scale))continue;
        if(roomText.some(t=>Math.hypot(Math.max(0,t.x-u,u-t.x-t.width),
            Math.max(0,t.y-v,v-t.y-t.height))<196*scale))continue;
        return [u,v];
      }
    }
    return [a,b];
  }
  const dot=(at,name,fill,click,description)=>{
    const [u,v]=labelAt(at);
    occupied.push([u,v]);
    if(u!==at[0]||v!==at[1]){
      drawSVG(leaders,'line',{x1:at[0],y1:at[1],x2:u,y2:v,stroke:fill,'stroke-width':14*scale});
      drawSVG(leaders,'circle',{cx:at[0],cy:at[1],r:32*scale,fill});
    }
    const g=drawSVG(markers,'g',{transform:'translate('+u+' '+v+')',role:'button',tabindex:0,'aria-label':description});
    drawSVG(g,'title',{},description);
    g.onclick=click;g.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();click()}};
    drawSVG(g,'circle',{r:177*scale,fill,stroke:'#fff','stroke-width':21*scale});
    drawSVG(g,'text',{y:61*scale,fill:'white','font-size':Math.min(170,460/name.length)*scale,'text-anchor':'middle','font-weight':'bold'},name);
  };
  if(tab==='power'){
    for(const o of p.outlets)dot(o.at,o.id,focus===o.id?'#a65932':'#375850',()=>{focus=o.id;sync()},o.name);
  }else{
    for(const s of p.stations)for(const k of s.keys)if(!focus||k===focus)for(const f of p.circuits.find(c=>c.id===k).fixtures){
      drawSVG(svg,'line',{x1:s.at[0],y1:s.at[1],x2:f[0],y2:f[1],stroke:'#437260','stroke-width':20*scale,'stroke-dasharray':(55*scale)+' '+(38*scale)});
    }
    svg.append(leaders,markers);
    for(const c of p.circuits)for(const f of c.fixtures)dot(f,levels[c.id]?'亮':'关',levels[c.id]?'#bb702d':'#78827a',()=>toggle(c.id),c.name);
    for(const s of p.stations)dot(s.at,s.id,'#2a5349',()=>{const b=document.querySelector('[data-station="'+s.id+'"]');b?.scrollIntoView({block:'nearest'});b?.querySelector('button')?.focus()},s.name);
  }
}
function goto(key){
  tab=key;focus='';map=key==='power';phase='design';
  if(key==='home')fit('',false);
  sync();board.parentElement.scrollTop=0;
}
function sync(){
  const showLights=tab==='lights';
  const oldScroll=board.parentElement.scrollTop;
  $('tabs').replaceChildren();
  for(const [key,name] of Object.entries(tabs))button($('tabs'),name,()=>goto(key),tab===key).dataset.tab=key;
  $('notice').textContent=map?(showLights?'虚线表示联控 · 实线引出标记':'点编号看高度 · 实线指向点位'):(activeRoom?p.rooms.find(r=>r.id===activeRoom).name+' · ':'')+'拖动旋转 · 双指缩放';
  view.hidden=$('bar').hidden=map;$('map').hidden=!map;
  $('top').setAttribute('aria-pressed',top);
  home.refresh({phase,section:true,ceilingLights:showLights,levels:showLights?levels:{}});
  const bright=Object.values(levels).some(n=>n>45);
  sky.intensity=showLights?(bright?.62:.24):1.83;sun.intensity=showLights?.14:2.25;
  stage.style.background=showLights&&!map?'#343c3b':'';
  board.replaceChildren();
  const heading=t=>el(board,'h3',t),hint=t=>el(board,'p',t,'muted'),row=()=>el(board,'div','','set');
  el(board,'span',p.caption,'badge');
  el(board,'h2',({home:'空间与布局',moves:'逐件试开合',lights:'开关与灯组',power:'插座定位'})[tab]);
  if(tab==='home'){
    const line=row();
    for(const [id,name]of Object.entries({existing:'交付现状',design:'改造方案'}))button(line,name,()=>{phase=id;sync()},phase===id).dataset.phase=id;
    hint('视图剖去部分外墙和屋顶。选择房间放大，点「全屋」回到整体。');
    heading('房间净尺寸');
    for(const r of p.rooms){
      const [x,y,u,v]=r.bounds;
      const b=button(board,r.name,()=>{fit(r.id,false);sync()},r.id===activeRoom,'row');
      el(b,'span',(u-x)+' × '+(v-y));
    }
    heading('试用方案');
    button(board,'查看柜门、家具与窗帘',()=>goto('moves'),null,'row');
    button(board,'查看灯光与开关联控',()=>goto('lights'),null,'row');
  }else if(tab==='moves'){
    hint('点构件名称试开合或移动，再点一次复位。也可直接点模型中的活动部件。');
    for(const a of p.actions){
      const b=button(board,a.name,()=>{targets[a.id]=targets[a.id]?0:1;sync()},!!targets[a.id],'row');b.dataset.action=a.id;
      el(b,'span',a.type==='hinge'?Math.abs(a.degrees)+'°':a.type==='slide'?Math.round(Math.hypot(...a.delta))+' mm':targets[a.id]?'已合拢':'已拉开');
    }
    button(row(),'全部复位',()=>{for(const k in targets)targets[k]=0;sync()}).id='restore';
    hint('构件按标注的行程演示。多件同时打开的间隙需另行核对。');
  }else if(showLights){
    const a=row();
    for(const [value,title]of [[false,'看效果'],[true,'看联控']])button(a,title,()=>{map=value;sync()},map===value).dataset.map=value;
    const b=row();b.style.marginTop='10px';
    for(const s of presets)button(b,s,()=>{for(const c of p.circuits)levels[c.id]=p.presets[s][c.id]||0;preset=s;focus='';sync()},s===preset).dataset.scene=s;
    heading('灯组亮度');
    for(const c of p.circuits){
      const b=button(board,c.name,()=>toggle(c.id),!!levels[c.id],'row lamp');b.dataset.light=c.id;
      el(b,'span',c.kelvin+' K · '+(levels[c.id]||0)+'%');
      if(focus===c.id){
        const input=el(board,'input','');input.type='range';input.value=levels[c.id]||0;input.setAttribute('aria-label',c.name+'亮度');
        input.oninput=()=>{levels[c.id]=Number(input.value);b.lastChild.textContent=c.kelvin+' K · '+input.value+'%';home.refresh({section:true,levels});draw()};
        input.onchange=()=>{preset='';sync()};
      }
    }
    for(const s of p.stations){
      const d=el(board,'div','');d.dataset.station=s.id;
      el(d,'h3',s.id+'　'+s.name+' · '+s.at[2]+' mm');
      const keys=el(d,'div','','set');for(const k of s.keys)button(keys,label(k),()=>toggle(k),!!levels[k],'lamp').dataset.key=k;
    }
    hint('相同灯组可在不同位置开关。灯光和亮度仅作视觉示意。');
  }else{
    for(const o of p.outlets){
      const b=button(board,o.id+'　'+o.name,()=>{focus=o.id;sync()},o.id===focus,'row');
      el(b,'span',o.count+' 位 · '+o.at[2]+' mm');b.dataset.point=o.id;
      if(focus===o.id)hint('距参考原点向东 '+o.at[0]+'，向南 '+o.at[1]+'，面朝'+({E:'东',N:'北',W:'西',S:'南'})[o.face]+'。');
    }
    hint('高度从完成地面量至面板中心。平面图按家具归位、柜门关闭时绘制。');
  }
  if(map)svgMap();board.parentElement.scrollTop=oldScroll;draw();
}
let anchor;
view.addEventListener('pointerdown',e=>{anchor=[e.clientX,e.clientY]});
view.addEventListener('pointerup',e=>{
  if(!anchor||tab!=='moves'||Math.hypot(e.clientX-anchor[0],e.clientY-anchor[1])>5)return;
  const rect=view.getBoundingClientRect(),ray=new T.Raycaster();
  ray.setFromCamera({x:2*(e.clientX-rect.left)/rect.width-1,y:1-2*(e.clientY-rect.top)/rect.height},camera);
  const m=ray.intersectObject(home.root,true).find(o=>o.object.visible)?.object;
  const id=m?.userData.action;if(id){targets[id]=targets[id]?0:1;sync();}
});
fit();sync();document.body.dataset.ready='yes';
