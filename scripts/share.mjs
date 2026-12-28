#!/usr/bin/env node
// Run from the project root. Only publish/index.html belongs on a static host.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { randomBytes, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

const sourceFile='build/index.html', pageFile='publish/index.html';
const configFile='private/share.json', receiptFile='private/check.json', linksFile='private/links.txt';
const hash=data=>createHash('sha256').update(data).digest('hex');
function requireThat(ok,msg){ if(!ok) throw new Error(msg); }
function stat(p){return fs.lstatSync(p,{throwIfNoEntry:false});}
function regular(p,optional=false){
  const s=stat(p);
  if(optional&&!s)return;
  requireThat(s?.isFile()&&s.nlink===1,'文件缺失或为链接，请检查输入与输出文件。');
}
function read(p){regular(p); return fs.readFileSync(p);}
function readJson(p){const buf=read(p);try{return JSON.parse(buf);}catch{throw Error('文件格式有误，请检查 '+p);}}
function save(p,data){
  regular(p,true);
  const tmp=path.join('private','.stage-'+randomBytes(12).toString('hex'));
  fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600});
  try{fs.renameSync(tmp,p);}finally{fs.rmSync(tmp,{force:true});}
}
function baseURL(s){
  let u;try{u=new URL(s);}catch{}
  requireThat(u?.protocol==='https:'&&!u.username&&!u.password&&!/[?#]/.test(u.href)&&u.pathname.endsWith('/'),
              '站点请填以 / 结尾的 HTTPS 地址，去掉账号、查询参数和片段。');
  return u.href;
}
function decodeKey(text){
  requireThat(typeof text==='string'&&/^[\w-]{43}$/.test(text),'密钥应为 32 字节的无填充 base64url。');
  const key=Buffer.from(text,'base64url');
  requireThat(key.length===32&&key.toString('base64url')===text,'密钥格式错误。');
  return key;
}
function seal(source,key){
  const iv=randomBytes(12), aes=createCipheriv('aes-256-gcm',key,iv);
  return Buffer.concat([iv,aes.update(gzipSync(source,{level:9})),aes.final(),aes.getAuthTag()]);
}
function unseal(data,key){
  const aes=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
  aes.setAuthTag(data.subarray(-16));
  return gunzipSync(Buffer.concat([aes.update(data.subarray(12,-16)),aes.final()]));
}
function shell(data){
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex,nofollow,noarchive">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src data: blob:; base-uri 'none'; form-action 'none'">
<title>住宅三维预览</title>
<style>
*{box-sizing:border-box}body{display:grid;margin:0;padding:1.5rem;min-height:100svh;place-items:center;background:#f7f6f1;color:#23463c;font:16px/1.55 system-ui,sans-serif}
main{max-width:25rem;width:100%}h1{font-size:1.5rem}input,button{font:inherit;border-radius:.6rem;padding:.8rem;width:100%;margin-top:.65rem}input{border:1px solid #b5c3bb}button{background:#275747;border:0;color:white}
</style></head><body><main><h1>住宅三维预览</h1>
<p id="status" role="status">请使用完整分享链接，保留 # 后面的所有字符，或重新扫描二维码。</p>
<form id="open" autocomplete="off"><input id="link" type="password" aria-label="完整分享链接" placeholder="粘贴完整分享链接" autocomplete="off" required><button>打开模型</button></form>
<noscript>请启用 JavaScript。</noscript></main>
<script id="payload" type="application/octet-stream">${data.toString('base64')}</script>
<script>
const msg=document.getElementById('status'), form=document.getElementById('open'), box=document.getElementById('link');
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function openPreview(fragment,query){
 if(!/^#[A-Za-z0-9_-]{43}$/.test(fragment)){msg.textContent='分享链接不完整，请重新扫码或粘贴完整链接。';return}
 if(!window.isSecureContext||!crypto.subtle||!window.DecompressionStream){msg.textContent='请在支持解压功能的新版本浏览器中用 HTTPS 打开。';return}
 form.hidden=true;msg.textContent='正在本机打开模型…';
 try{
   const key=await crypto.subtle.importKey('raw',bytes(fragment.slice(1).replaceAll('-','+').replaceAll('_','/')), 'AES-GCM',false,['decrypt']);
   const data=bytes(document.getElementById('payload').textContent);
   const zip=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12)},key,data.slice(12));
   const html=await new Response(new Blob([zip]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
   if(location.hash!==fragment||query!==location.search)history.replaceState(null,'',location.pathname+query+fragment);
   document.open();document.write(html);document.close();
 }catch{form.hidden=false;msg.textContent='无法打开模型。请确认链接来自这套住宅，或向分享者索取新链接。'}
}
form.onsubmit=e=>{
 e.preventDefault();const text=box.value.trim();box.value='';
 let u;try{u=new URL(text)}catch{}
 if(!u||u.protocol!=='https:'){msg.textContent='请粘贴完整的 HTTPS 分享链接。';return}
 openPreview(u.hash,u.search);
};
if(location.hash)openPreview(location.hash,location.search);
</script></body></html>`;
}
function verifySource(source){
  const html=source.toString();
  requireThat(/<html\b/i.test(html)&&/<\/html>/i.test(html),'缺少完整的单文件 HTML。');
  const suspicious=/(?:file:\/\/|\/Users\/|\/home\/[\w.-]+\/|[A-Z]:[\\/]+Users[\\/]|data:video\/|https?:\/\/[^\s"'<>]+#[\w-]{43}|(?:github_pat_|ghp_|nfp_)[A-Za-z0-9_]{15,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;
  requireThat(!suspicious.test(html),'检测到本机路径、视频、含密钥的链接或凭据，请先脱敏。');
  requireThat(!/<(?:script|img|iframe|link|audio|video)\b[^>]*\s(?:src|href)\s*=\s*['"](?!data:|blob:|#)/i.test(html),'请先内联全部页面资源。');
}
const freshConfig=()=>!stat(configFile);
const qrName=i=>'private/qr-'+(i+1)+'.png';
const serialize=obj=>JSON.stringify(obj,null,2)+'\n';
function verify(config,source){
  const page=read(pageFile).toString();
  const match=page.match(/<script id="payload" type="application\/octet-stream">([A-Za-z0-9+/=]+)<\/script>/);
  requireThat(match,'发布页缺少密文。');
  const data=Buffer.from(match[1],'base64');
  const info=readJson(receiptFile);
  requireThat(JSON.stringify(info.urls)===JSON.stringify(config.urls),'站点与封装记录不符。');
  requireThat(!page.includes(config.key)&&page===shell(data)&&hash(page)===info.publicSha256&&hash(data)===info.payloadSha256,'发布页与封装记录不符。');
  requireThat(hash(source)===info.sourceSha256&&unseal(data,decodeKey(config.key)).equals(source),'构建源已变化或解密结果不一致。');
  const links=config.urls.map(url=>url+'#'+config.key+'\n').join('');
  requireThat(links===read(linksFile).toString(),'私人链接与配置不符。');
  if(config.qr)config.urls.forEach((_,i)=>requireThat(hash(read(qrName(i)))===info.qrSha256?.[i],'二维码文件已变动。'));
}
async function main(){
  let opt;
  try{({values:opt}=parseArgs({options:{init:{type:'boolean'},import:{type:'string'},check:{type:'boolean'},url:{type:'string',multiple:true},qr:{type:'boolean'}}}));}
  catch{throw Error('请检查参数，支持 --init、--import、--url、--qr、--check。');}
  const creating=!!opt.init||opt.import!==undefined;
  requireThat(!(opt.init&&opt.import!==undefined)&&(!opt.check||Object.keys(opt).length===1),'初始化、导入、自检应分开运行。');
  for(const dir of ['build','private','publish']){
    if(!stat(dir)&&!opt.check&&dir!=='build')fs.mkdirSync(dir,{mode:0o700});
    requireThat(stat(dir)?.isDirectory(),'需要独立的非链接目录 '+dir);
  }
  requireThat(fs.readdirSync('publish').every(f=>f==='index.html'),'公开目录有额外文件，请先检查并移出。');
  regular(pageFile,true);
  requireThat(creating===freshConfig(),creating?'配置已存在，禁止覆盖旧密钥。':'未找到本项目的私密配置。请恢复备份，新项目才用 --init。');
  const source=read(sourceFile);
  verifySource(source);
  let config;
  if(creating){
    requireThat(![pageFile,receiptFile,linksFile,qrName(0)].some(stat),'已有发布文件，请恢复配套的私密配置或在空目录迁移。');
    let key,urls=[];
    if(opt.init)key=randomBytes(32).toString('base64url');
    else{
      requireThat(path.dirname(path.resolve(opt.import))===path.resolve('private'),'导入文件须直接放在 private/ 下。');
      const text=read(opt.import).toString().trim();
      if(text.includes('#')){
        let u;try{u=new URL(text);}catch{}
        requireThat(u?.hash&&u.protocol==='https:','旧链接格式错误。');
        key=u.hash.slice(1);u.hash='';u.search='';urls.push(baseURL(u.href));
      }else key=text;
    }
    config={key,urls,qr:false};
  }else config=readJson(configFile);
  const key=decodeKey(config.key);
  requireThat(Array.isArray(config.urls)&&typeof config.qr==='boolean','私密配置不完整。');
  config.urls=[...new Set([...config.urls,...(opt.url||[])].map(baseURL))];
  requireThat(config.urls.length>0,'请用 --url 指定至少一个 HTTPS 站点。');
  requireThat(!source.includes(config.key),'构建源包含本项目密钥。');
  config.qr ||= !!opt.qr;
  if(!opt.check){
    const links=config.urls.map(url=>url+'#'+config.key);
    const codes=[];
    if(config.qr){
      let qr;try{qr=(await import('qrcode')).default;}catch{throw Error('生成二维码需要在项目根目录安装 qrcode@1.5.4。');}
      for(const link of links)codes.push(await qr.toBuffer(link,{type:'png',margin:4,scale:10,errorCorrectionLevel:'M'}));
    }
    const data=seal(source,key),page=shell(data);
    requireThat(unseal(data,key).equals(source)&&!page.includes(config.key),'加密自检失败。');
    if(stat(pageFile)){
      const prior=read(pageFile);
      requireThat(hash(prior)===readJson(receiptFile).publicSha256,'旧发布页与记录不符，请先查明原因。');
      const priorData=prior.toString().match(/<script id="payload" type="application\/octet-stream">([A-Za-z0-9+/=]+)<\/script>/);
      requireThat(priorData,'无法辨认上次封装。');
      unseal(Buffer.from(priorData[1],'base64'),key);
    }
    save(configFile,serialize(config));
    save(linksFile,links.join('\n')+'\n');
    codes.forEach((png,i)=>save(qrName(i),png));
    save(receiptFile,serialize({urls:config.urls,publicSha256:hash(page),sourceSha256:hash(source),payloadSha256:hash(data),qrSha256:codes.map(hash)}));
    save(pageFile,page);
  }
  verify(config,source);
  console.log('本地校验通过，站点数 '+config.urls.length+'，公开目录仅含 publish/index.html。');
}
main().catch(e=>{
  // Never echo URLs, JSON parser data or command line arguments.
  const safe=e.constructor===Error&&!e.code&&!e.message.includes('#')&&/^[\u4e00-\u9fff]/.test(e.message);
  console.error(safe?e.message:'封装校验未通过，请检查权限、密钥、源文件及发布记录。');process.exitCode=1;
});
