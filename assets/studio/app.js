'use strict';
const $ = id => document.getElementById(id);
const screens = ['intake','busy','result'];
let current, active=false;
function show(name) {
  for (const id of screens) $(id).hidden = id!==name;
  $('alert').hidden=true;
  window.scrollTo(0,0);
}
function warn(message) {
  $('alert').textContent=message;
  $('alert').hidden=false;
  window.scrollTo(0,0);
}
for (const drop of document.querySelectorAll('.drop')) {
  const input=drop.querySelector('input'), art=drop.querySelector('.art');
  const button=drop.querySelector('.choose'), hint=drop.querySelector('.note');
  const before=[art.firstElementChild,button.textContent,hint.textContent];
  const kind=input.name, limit={floor:60,video:600,reference:20}[kind];
  let blob;
  function update() {
    if(blob) URL.revokeObjectURL(blob);
    art.replaceChildren(before[0]);
    button.textContent=before[1];hint.textContent=before[2];
    drop.classList.remove('ready');
    const list=Array.from(input.files);
    if(!list.length) return;
    const allowed=input.accept.split(',');
    if(list.length>(input.multiple?8:1) || list.some(f=>!f.size || f.size>limit*1024*1024 || !allowed.some(ext=>f.name.toLowerCase().endsWith(ext)))) {
      input.value='';
      warn('请检查「'+drop.querySelector('strong').textContent+'」的数量、大小和格式。'+before[2]);
      return;
    }
    $('alert').hidden=true;
    drop.classList.add('ready');
    const file=list[0];
    if(kind==='floor'&&!file.name.toLowerCase().endsWith('.pdf')) $('upload').elements.page.value='1';
    if(file.name.toLowerCase().endsWith('.pdf')) {
      $('params').open=true;
      art.textContent='PDF';
    } else {
      const preview=document.createElement(kind==='video'?'video':'img');
      preview.onerror=()=>art.replaceChildren(before[0]);
      if(kind==='video'){preview.muted=true;preview.playsInline=true;preview.preload='metadata';}
      blob=URL.createObjectURL(file);preview.src=blob;
      art.replaceChildren(preview);
    }
    button.textContent=list.length===1 ? file.name : file.name+' 等 '+list.length+' 张';
    hint.textContent=(list.reduce((a,f)=>a+f.size,0)/1048576).toFixed(2)+' MB · 点击重新选择';
  }
  input.addEventListener('change',update);
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('over');};
  drop.ondragleave=()=>drop.classList.remove('over');
  drop.ondrop=e=>{
    e.preventDefault();drop.classList.remove('over');
    if(!e.dataTransfer.files.length)return;
    if(!input.multiple&&e.dataTransfer.files.length>1)return warn('此处只能放一个文件。');
    input.files=e.dataTransfer.files;update();
  };
}
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',e=>e.preventDefault());
$('upload').addEventListener('invalid',e=>{
  if(e.target.type==='file') warn('请先选好户型图、实拍视频和装修参考图。也可以点击「用虚构样例体验」。');
  else $('params').open=true;
},true);
const base=id=>'/job/'+id;
function render(id,info) {
  current=id;
  const {floor,video,style,counts,names}=info;
  const path=base(id)+'/';
  history.replaceState(null,'','/?job='+id);
  $('stats').textContent=names.length+' 个房间 · '+counts.parts+' 件构件 · '+counts.actions+' 项交互 · '+counts.circuits+' 组灯';
  const source={estimate:'长边暂按 10 米估算，请在下方填入实测尺寸',ocr:'图纸自动读数，请核对',mixed:'部分尺寸按比例推算，请核对',manual:'已用填写的总尺寸'}[floor.scale]||'请核对外墙尺寸';
  const labeled=(floor.labels||[]).filter(Boolean).length;
  const roles=labeled===names.length?'房名来自图纸识别，可在下方修改。':labeled?'图纸读出 '+labeled+' 处房名，其余按面积建议，请核对。':'房间用途按面积建议，可在下方调整。';
  $('verify').textContent=floor.width+' × '+floor.height+' mm · '+source+'。'+(info.custom?'已按填写的房间用途试排。':roles);
  $('verify').classList.toggle('ok',['manual','ocr'].includes(floor.scale));
  $('open').href=path+'index.html';
  $('viewer').src=$('open').href;
  for(const a of document.querySelectorAll('[data-file]'))a.href=path+a.dataset.file+'?save=1';
  for(const key of ['floor','video']){
    const link=$(key+'-img');
    link.href=path+key+'-preview.jpg';link.firstElementChild.src=link.href;
  }
  $('clip').textContent=Number(video.duration).toFixed(1)+' 秒视频 · 选出 '+video.frames.length+' 帧 · 画面'+(video.brightness<.4?'偏暗':video.brightness>.65?'偏亮':'亮度适中')+'。';
  $('palette').replaceChildren();
  for(const [key,name] of Object.entries({wall:'墙面',wood:'深木',oak:'浅木',fabric:'布艺',accent:'点缀'})){
    const swatch=document.createElement('i'), label=document.createElement('span');
    swatch.style.backgroundColor=style.palette[key];label.title=style.palette[key];label.append(swatch,name);$('palette').append(label);
  }
  $('colors').textContent=style.count+' 张参考图 · '+style.label+'。';
  $('warnings').replaceChildren();
  for (const message of [...floor.warnings,...video.warnings,...style.warnings]) {
    const item=document.createElement('li');item.textContent=message;$('warnings').append(item);
  }
  const fields=$('refine').elements;
  fields.width.value=floor.width;fields.height.value=floor.height;fields.ceiling.value=info.ceiling;
  fields.names.placeholder=names.join('，');
  fields.names.value=names.join('，');
  fields.names.dataset.suggested=info.custom?'':fields.names.value;
  show('result');
}
async function run(data,id) {
  if(active)return;
  active=true;
  show('busy');
  $('phase').textContent='读取资料';
  const bar=document.querySelector('progress');bar.value=1;
  try {
    if(data){
      const response=await fetch('/jobs',{method:'POST',body:data,headers:{'X-Studio':document.querySelector('meta[name=session]').content}});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw Error(result.error||'本机服务已重启或任务不可用，请刷新页面。');
      id=result.id;
    }
    for(;;){
      const response=await fetch(base(id));
      if(!response.ok)throw Error('未找到本机任务，请重新选择文件。');
      const status=await response.json();
      if(status.stage<0)throw Error(status.message+' 任务编号 '+id);
      $('phase').textContent=status.message;bar.value=1+status.stage;
      if(status.stage===6){render(id,status.result);break;}
      await new Promise(done=>setTimeout(done,550));
    }
  }catch(error){
    show(current?'result':'intake');
    warn(error instanceof TypeError?'无法连接本机工作室，请确认启动窗口仍在运行。':error.message);
  }finally{active=false;}
}
$('demo').onclick=()=>{const data=new FormData();data.set('sample','yes');run(data);};
$('upload').onsubmit=e=>{e.preventDefault();run(new FormData(e.target));};
$('review').onclick=()=>$('adjust').scrollIntoView({behavior:'smooth'});
$('refine').onsubmit=e=>{e.preventDefault();const data=new FormData(e.target);data.set('previous',current);if(data.get('names')===e.target.elements.names.dataset.suggested)data.delete('names');run(data);};
const job=new URLSearchParams(location.search).get('job');
if(job&&/^[0-9a-f]{24}$/.test(job))run(null,job);
