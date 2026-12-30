import {analyzeFloor} from './floor.mjs';
const sheet=(w,h)=>{
  const c=document.createElement('canvas');c.width=Math.ceil(w);c.height=Math.ceil(h);
  const g=c.getContext('2d',{willReadFrequently:true});
  g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);
  return c;
};
const asset=path=>new URL(path,document.baseURI).href;
async function toCanvas(file,page) {
  if(/\.pdf$/i.test(file.name)){
    let task,pdf;
    try {
      const lib=await import(asset('./pdf/pdf.min.js'));
      lib.GlobalWorkerOptions.workerSrc=asset('./pdf/pdf.worker.min.js');
      task=lib.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,enableXfa:false,
        wasmUrl:asset('./pdf/wasm/'),standardFontDataUrl:asset('./pdf/standard_fonts/'),cMapUrl:asset('./pdf/cmaps/'),cMapPacked:true,maxImageSize:48000000});
      pdf=await task.promise;
      if(page>pdf.numPages)throw Error('这份 PDF 共 '+pdf.numPages+' 页，请重新选择页码。');
      const source=await pdf.getPage(page), natural=source.getViewport({scale:1});
      const viewport=source.getViewport({scale:2400/Math.max(natural.width,natural.height)});
      const dest=sheet(viewport.width,viewport.height);
      await source.render({canvasContext:dest.getContext('2d'),viewport,background:'white'}).promise;
      return dest;
    }catch(e){
      if(e.message?.startsWith('这份 PDF'))throw e;
      throw Error('PDF 无法读取，请检查密码和页码，或把户型平面图这一页另存为 PNG。');
    }finally{await task?.destroy().catch(()=>{});}
  }
  const img=new Image(),url=URL.createObjectURL(file);
  try{
    img.src=url;await img.decode();
    const w=img.naturalWidth,h=img.naturalHeight;
    if(!w||!h||w*h>48e6)throw Error();
    const ratio=Math.min(1,2400/Math.max(w,h)),dest=sheet(w*ratio,h*ratio);
    dest.getContext('2d').drawImage(img,0,0,dest.width,dest.height);return dest;
  }catch{throw Error('请检查户型图格式，选择 4800 万像素以内的 JPG、PNG 或 WebP。');}
  finally{URL.revokeObjectURL(url);}
}
// Find isolated digit groups, excluding thin dimension lines and non-central notes.
function digitGroups(canvas,axis) {
  const {width:w,height:h}=canvas;
  if(w<8||h<8)return [];
  const span=axis?h:w;
  const pixels=canvas.getContext('2d').getImageData(0,0,w,h).data;
  const ink=new Uint8Array(w*h),stack=new Int32Array(w*h);
  for(let i=0;i<ink.length;i++)ink[i]=(pixels[4*i]+2*pixels[4*i+1]+pixels[4*i+2])<700;
  const digits=[];
  for(let i=0;i<ink.length;i++){
    if(!ink[i])continue;
    let x=w,y=h,r=0,b=0,n=0,area=0;
    stack[n++]=i;ink[i]=0;
    while(n){
      const idx=stack[--n],l=idx%w,t=idx/w|0;
      x=Math.min(l,x);y=Math.min(t,y);r=Math.max(l+1,r);b=Math.max(t+1,b);area++;
      for(let yy=Math.max(0,t-1);yy<=Math.min(t+1,h-1);yy++){
        for(let xx=Math.max(0,l-1);xx<=Math.min(l+1,w-1);xx++){
          const j=yy*w+xx;
          if(ink[j]){ink[j]=0;stack[n++]=j;}
        }
      }
    }
    const a=r-x,d=b-y;
    if(area>6&&d>=6&&d<span*.14&&a>=d*.09&&a<=d*1.3)digits.push({x,y,r,b,h:d});
    if(digits.length>220)return [];
  }
  digits.sort((a,b)=>a.x-b.x);
  const result=new Map();
  for(const d of digits){
    let items=[];
    const row=digits.filter(c=>Math.abs(d.y+d.b-c.y-c.b)<d.h*.65&&c.h>d.h*.64&&c.h<1.55*d.h);
    for(const next of [...row,{x:w+h}]){
      if(items.length&&next.x-items[items.length-1].r>d.h*.68){
        if(items.length===4||items.length===5){
          const l=items[0].x,t=Math.min(...items.map(a=>a.y)),r=Math.max(...items.map(a=>a.r)),b=Math.max(...items.map(a=>a.b));
          const offset=Math.abs((axis?t+b:l+r)/span-1);
          if(offset<.31){
            const k=48/(b-t), crop=sheet((r-l)*k+32,80);
            crop.getContext('2d').drawImage(canvas,l,t,r-l,b-t,16,16,(r-l)*k,48);
            result.set(l+'-'+t,{offset,crop});
          }
        }
        items=[];
      }
      items.push(next);
    }
  }
  return Array.from(result.values());
}
function margins(image,{x,y,w,h}) {
  const groups=[[],[]];
  for(const [a,b,c,d,side] of [[x,0,w,y,0],[x,y+h,w,image.height-y-h,0],[0,y,x,h,1],[x+w,y,image.width-x-w,h,1]]){
    if(Math.min(c,d)<8)continue;
    const band=sheet(c,d);
    band.getContext('2d').drawImage(image,a,b,c,d,0,0,c,d);
    groups[side].push(...digitGroups(band,side));
    if(side){
      for(const angle of [1,-1]){
        const flat=sheet(d,c),ctx=flat.getContext('2d');
        ctx.translate(d/2,c/2);ctx.rotate(angle*Math.PI/2);ctx.drawImage(band,-c/2,-d/2);
        groups[side].push(...digitGroups(flat,0));
      }
    }
  }
  return groups.map(g=>g.sort((a,b)=>a.offset-b.offset).slice(0,4));
}
const types=new Map(Object.entries({
  living:'客厅',livingroom:'客厅',study:'书房',office:'书房',dining:'餐厅',diningroom:'餐厅',kitchen:'厨房',bedroom:'卧室',masterbedroom:'主卧',bathroom:'卫生间',wc:'卫生间',balcony:'阳台',hallway:'过道',storage:'储物间'
}));
for(const s of '客厅 起居室 卧室 主卧 次卧 客卧 父母房 儿童房 老人房 书房 餐厅 厨房 卫生间 主卫 客卫 次卫 洗手间 阳台 储物间 洗衣房 衣帽间 玄关 走廊 过道 客餐厅'.split(' '))types.set(s,s);
function mapLabels(tsv,rooms){
  const lines=new Map(),matches=rooms.map(()=>new Set());
  for(const row of tsv.split('\n')){
    const cols=row.split('\t');
    if(cols[0]!=='5'||cols.length<12||Number(cols[10])<32)continue;
    const midX=+cols[6]+cols[8]/2,midY=+cols[7]+cols[9]/2;
    const i=rooms.findIndex(([l,t,r,b])=>l<midX&&midX<r&&t<midY&&midY<b);
    if(i===-1)continue;
    const key=i+'-'+cols.slice(1,5).join('-');
    lines.set(key,(lines.get(key)||'')+cols[11].trim().toLowerCase());
  }
  for(const [key,value] of lines)if(types.has(value))matches[parseInt(key)].add(types.get(value));
  return matches.map(set=>set.size===1?[...set][0]:'');
}
async function identify(image,{x,y,w,h},rooms,worker){
  if(!rooms){
    const groups=margins(image,{x,y,w,h}),values={};
    if(!groups.some(g=>g.length))return values;
    const reader=await worker();
    await reader.setParameters({user_defined_dpi:'300',tessedit_pageseg_mode:'7',tessedit_char_whitelist:'0123456789'});
    for(const [i,candidates] of groups.entries())for(const {crop} of candidates){
      const {data}=await reader.recognize(crop);
      const number=Number(data.text.trim());
      if(Number.isInteger(number)&&number>=1800&&number<=30000){values[i?'height':'width']=number;break;}
    }
    return values;
  }
  const mask=sheet(w,h),g=mask.getContext('2d');
  let any=false;
  for(const [l,t,r,b] of rooms){
    const dx=Math.max(2,Math.round((r-l)*.08)),dy=Math.max(2,Math.round((b-t)*.08));
    const a=r-l-dx*2,d=b-t-dy*2;
    if(a<8||d<8)continue;
    const region=image.getContext('2d').getImageData(x+l+dx,y+t+dy,a,d),p=region.data;
    let low=255,high=0;
    for(let i=0;i<p.length;i+=4){const m=(p[i]+p[i+1]*2+p[i+2])>>2;low=Math.min(m,low);high=Math.max(m,high);p[i]=m;}
    if(high-low<28)continue;
    any=true;
    for(let i=0;i<p.length;i+=4)p[i]=p[i+1]=p[i+2]=(p[i]-low)*255/(high-low);
    g.putImageData(region,l+dx,t+dy);
  }
  if(!any)return {labels:[]};
  const reader=await worker();
  await reader.setParameters({user_defined_dpi:'300',tessedit_pageseg_mode:'11',tessedit_char_whitelist:''});
  const read=async()=>mapLabels((await reader.recognize(mask,{}, {tsv:true})).data.tsv||'',rooms);
  const labels=await read();
  if(labels.some(v=>!v)){
    await reader.reinitialize('chi_sim',1);
    await reader.setParameters({user_defined_dpi:'300',tessedit_pageseg_mode:'11',tessedit_char_whitelist:''});
    const zh=await read();
    for(let i=0;i<labels.length;i++)if(!labels[i]&&zh[i])labels[i]=zh[i];
  }
  return {labels};
}
export async function readDrawing(file,opts,control){
  const canvas=await toCanvas(file,opts.page||1);
  let instance,reader,stopped=false,timer,skip;
  const skipped=new Promise(resolve=>{skip=()=>{stopped=true;resolve(null);}});
  async function worker(){
    if(stopped)throw Error('skip');
    if(!reader)reader=(async()=>{
      const ocrLib=await import('tesseract.js');const {createWorker}=ocrLib.default||ocrLib;
      if(stopped)throw Error('skip');
      instance=await createWorker('eng',1,{
        workerPath:asset('./ocr/worker.js'),corePath:asset('./ocr/core.js'),
        langPath:asset('./ocr'),workerBlobURL:false,cacheMethod:'none',errorHandler:()=>{}
      });
      if(stopped){instance.terminate();throw Error('skip');}
      return instance;
    })();
    return reader;
  }
  const ocr=async (image,bounds,rooms)=>{
    if(stopped||opts.quick)return null;
    control(rooms?'读取房间用途':'读取外墙尺寸',skip);
    if(!timer)timer=setTimeout(skip,38000);
    return Promise.race([identify(image,bounds,rooms,worker),skipped]);
  };
  try{
    const floor=await analyzeFloor(canvas,{width:opts.width,height:opts.height,ocr});
    if(stopped)floor.warnings.push('已跳过部分文字识别，请核对尺寸和房间名称。');
    return floor;
  }catch(e){
    if(file.name.toLowerCase().endsWith('.pdf'))throw Error('第 '+opts.page+' 页。'+e.message+' 请选户型平面图页，避开柜体立面或吊顶图。');
    throw e;
  }finally{
    stopped=true;clearTimeout(timer);instance?.terminate();canvas.width=canvas.height=1;
  }
}
