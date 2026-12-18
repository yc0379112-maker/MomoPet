'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),net=require('net'),{spawn}=require('child_process');
// jsdom 把未编译的 canvas 原生包当成可选依赖；这里拦截它，测试不需要 canvas 绘制
const Module=require('module');const origLoad=Module._load;Module._load=function(request){if(request==='canvas')return {};return origLoad.apply(this,arguments);};
const {JSDOM}=require('jsdom');
const WebSocket=require('ws');
const {Document,Packer,Paragraph}=require('docx');
const wait=ms=>new Promise(ok=>setTimeout(ok,ms));
const home=path.resolve(__dirname,'../release');
const exe=path.resolve(process.argv[2]||'');
const source=exe.endsWith('entry.cjs');
assert(fs.existsSync(exe),'缺少待验证程序');
if(!source)assert(exe.startsWith(home+path.sep)&&fs.statSync(exe).size>50000000,'测试程序必须位于 release 下的完整构建');
const root=fs.mkdtempSync(path.join(home,'test-webview-center-'));
// 源码运行时 lib/root.js 会复制项目 data；先放一份空配置，避免隔离测试带入或调用本机模型
try{fs.mkdirSync(path.join(root,'data','profile'),{recursive:true});fs.writeFileSync(path.join(root,'data','profile','ai-config.json'),'{"values":{}}');}catch{}

function evalJs(cdp,expression){
 return cdp.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true}).then(r=>{
  if(r&&r.exceptionDetails)throw new Error('页面脚本执行失败：'+JSON.stringify(r.exceptionDetails).slice(0,400));
  return r&&r.result?r.result.value:undefined;
 });
}
function connectCdp(wsUrl){
 return new Promise((resolve,reject)=>{
  const ws=new WebSocket(wsUrl);let seq=0;const pending=new Map();
  ws.on('open',()=>resolve({
   send(method,params){return new Promise((res,rej)=>{const id=++seq;pending.set(id,{res,rej});ws.send(JSON.stringify({id,method,params:params||{}}));});},
   close(){try{ws.close();}catch{}}
  }));
  ws.on('message',m=>{let d;try{d=JSON.parse(m.toString());}catch{return;}if(d.id&&pending.has(d.id)){const p=pending.get(d.id);pending.delete(d.id);if(d.error)p.rej(new Error(d.error.message||JSON.stringify(d.error)));else p.res(d.result);}});
  ws.on('error',reject);
 });
}
async function clickAt(cdp,x,y){
 await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
 await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
 await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
}
function makeDocx(title,body){const doc=new Document({sections:[{children:[title,body].map(x=>new Paragraph(x))}]});return Packer.toBuffer(doc).then(b=>b.toString('base64'));}

(async()=>{
 const port=await new Promise(ok=>{const srv=net.createServer().listen(0,'127.0.0.1',()=>{const p=srv.address().port;srv.close(()=>ok(p));});});
 const base='http://127.0.0.1:'+port;
 const env={...process.env};for(const k of Object.keys(env))if(/^(ALIYUN_|STUDIO_|MOMO_|AUTOOP_)/i.test(k))delete env[k];
 Object.assign(env,{STUDIO_OFFLINE_CHECK:'1',AUTOOP_ISOLATED_WEBVIEW_TEST:'1',STUDIO_CLOUD_FROM_ENV:'1',STUDIO_TOKEN:'',STUDIO_API_BASE:'',STUDIO_HOST:'127.0.0.1',STUDIO_DATA_DIR:root,STUDIO_NO_BROWSER:'1',LOCALAPPDATA:root,APPDATA:root,PORT:String(port)});
 const child=spawn(source?process.execPath:exe,source?[exe]:[],{env,cwd:root,windowsHide:true,stdio:'pipe'});
 child.stdout.resume();let err='';child.stderr.on('data',d=>{err+=d.toString();});
 let cdp=null;
 const req=async(method,p,body,timeout=60000)=>{
  const url=base+p;const opts={method,headers:{},signal:AbortSignal.timeout(timeout)};
  if(body!==undefined){opts.headers['Content-Type']='application/json';opts.headers.Origin=base;opts.body=JSON.stringify(body);}
  const r=await fetch(url,opts);const text=await r.text();let data=null;try{data=JSON.parse(text);}catch{}
  return {status:r.status,ok:r.ok,data,text};
 };
 const getText=async p=>{const r=await fetch(base+p,{signal:AbortSignal.timeout(15000)});return {status:r.status,text:await r.text()};};
 try{
  for(let i=0;i<140;i++){
   if(child.exitCode!==null)throw Error('studio startup failed '+(err.match(/Cannot find module [^\r\n]+|SyntaxError: [^\r\n]+|Error: ENOENT[^\r\n]+/)||[''])[0]);
   await wait(250);try{if((await fetch(base+'/')).ok)break;}catch{}
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'studio.lock.json'),'utf8')).pid,child.pid,'隔离服务进程号不一致');

  const idx=await getText('/');assert.equal(idx.status,200);
  assert(idx.text.includes('autoop-boot.js'),'平台未加载新启动桥');
  assert(!idx.text.includes('view-autoop')&&!idx.text.includes('autoopFrame'),'平台不应再包含自动操作 iframe');
  const platformJs=await getText('/app.js');assert.equal(platformJs.status,200);
  assert(platformJs.text.includes("if (name === 'autoop' && window.AutoOp) { AutoOp.enter(); return; }"),'switchView 未拦截自动操作');
  assert(!platformJs.text.includes('center.html'),'平台仍引用已删除的新界面');
  const bootJs=await getText('/autoop-boot.js');assert.equal(bootJs.status,200);
  assert(bootJs.text.includes('/api/autoop/v2/host')&&!bootJs.text.includes('center.html')&&!bootJs.text.includes('workspace.html')&&!bootJs.text.includes('embed=1'),'启动桥仍引用新界面');
  const orig=await getText('/autoop/index.html');assert.equal(orig.status,200);
  for(const token of ['从留存底稿发布','录制与学习','id="embedCard"','host=webview','app.js'])assert(orig.text.includes(token),'原版页面缺少 '+token);
  assert(!orig.text.includes('openCenter')&&!orig.text.includes('center.html'),'原版页面仍有新工作台入口');
  const css=await getText('/autoop/style.css');assert(css.text.includes('html[data-native-host="1"] .embed-card')&&css.text.includes('display: none !important'),'宿主样式未隐藏旧内嵌浏览区');
  const appJs=await getText('/autoop/app.js');assert(appJs.text.includes('state.nativeHost')&&appJs.text.includes('/embed/handoff'),'原版脚本缺少原生宿主逻辑');
  const demo=await getText('/autoop/demo-shop.html');assert.equal(demo.status,200);assert(demo.text.includes('商品发布'));
  for(const gone of ['/autoop/center.html','/autoop/center.css','/autoop/center.js','/autoop/host-bridge.js','/autoop/easy.js','/autoop/easy.css','/autoop/business.js','/autoop/video-learn.js','/autoop/page-guide.js','/autoop/workspace.html','/autoop/practice.html','/autoop/sample-form.html']){
   const r=await fetch(base+gone);assert.equal(r.status,404,gone+' 不应再可访问');
  }
  const goneApi=await req('POST','/api/autoop/v2/list',{});assert.equal(goneApi.status,404,'旧工作台接口不应存在');
  console.log('ORIGINAL_UI_ASSETS_OK');

  // 启动桥：只发一次 /v2/host，业务直达带材料编号；不再碰 iframe
  {
   const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:base+'/',runScripts:'outside-only'});
   const win=dom.window;const posts=[];
   win.fetch=async(url,opts)=>{posts.push({url:String(url),body:opts&&opts.body?JSON.parse(opts.body):null});return {ok:true,status:200,json:async()=>({ok:true,open:true})};};
   win.eval(await fetch(base+'/autoop-boot.js').then(r=>r.text()));
   assert.equal(win.AutoOp.ensureFrame(),null,'已无旧 iframe');
   const p1=win.AutoOp.enter();const p2=win.AutoOp.enter();await Promise.all([p1,p2]);
   assert.equal(posts.length,1,'重复点击应只发一次打开请求');
   assert.equal(posts[0].url,'/api/autoop/v2/host');assert.deepEqual(posts[0].body,{});
   await win.AutoOp.openDraft('draft_1');assert.deepEqual(posts[1].body,{draftId:'draft_1'});
   await win.AutoOp.openArticle('art-2');assert.deepEqual(posts[2].body,{articleId:'art-2'});
   assert.equal((await win.AutoOp.openDraft('')).ok,false,'空编号应被拒绝');
   win.close();
  }
  // 平台切页：点击自动操作只打开原生窗口，平台原视图保持，不切空白
  {
   const dom=new JSDOM('<!doctype html><html><body><div class="view on" id="view-chiying"></div><div class="view" id="view-push"></div><nav id="appnav"><button data-view="chiying" class="on"></button><button data-view="autoop"></button></nav><nav id="topsys"><button data-sys="chiying" class="on"></button><button data-sys="autoop"></button></nav></body></html>',{url:base+'/',runScripts:'outside-only'});
   const win=dom.window;let enters=0;win.AutoOp={enter(){enters++;return Promise.resolve({ok:true});}};
   win.eval(platformJs.text);
   win.switchView('autoop');
   assert.equal(enters,1,'switchView 应调用 AutoOp.enter 一次');
   assert(win.document.getElementById('view-chiying').classList.contains('on'),'平台原视图应保持可见');
   assert(!win.document.getElementById('view-push').classList.contains('on'),'不应切到其他业务视图');
   assert(!win.document.getElementById('appnav').classList.contains('hide'),'不应隐藏平台导航');
   win.switchSystem('autoop');
   assert.equal(enters,2,'switchSystem 应调用 AutoOp.enter');
   assert(win.document.getElementById('view-chiying').classList.contains('on'),'平台原视图应保持可见');
   win.close();
  }
  console.log('BOOT_AND_PLATFORM_NAV_OK');

  // 准备隔离材料：两份底稿、两条社区文章（仅本机临时数据）
  const bA=await makeDocx('隔离验证底稿一','这是隔离验证用的正文内容甲。');
  const bB=await makeDocx('隔离验证底稿二','这是隔离验证用的正文内容乙。');
  const impDraft=async(name,dataBase64)=>{const r=await req('POST','/api/chiying/import',{filename:name+'.docx',dataBase64});assert(r.ok&&r.data&&r.data.draft&&r.data.draft.id,'底稿导入失败 '+r.text.slice(0,250));return r.data.draft.id;};
  const draft1=await impDraft('隔离底稿一',bA);const draft2=await impDraft('隔离底稿二',bB);
  const dlist=await req('GET','/api/chiying');assert(dlist.data.drafts.some(d=>d.id===draft1)&&dlist.data.drafts.some(d=>d.id===draft2),'底稿列表缺失');
  const col=await req('POST','/api/community/columns',{name:'隔离验证栏目'});assert(col.ok,col.text);const columnId=col.data.column.id;
  const uploadArticle=async(title,dataBase64)=>{
   const res=await fetch(base+'/api/community/upload',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({filename:title+'.docx',title,dataBase64,columnId}),signal:AbortSignal.timeout(30000)});
   const text=await res.text();let id='';
   for(const line of text.split(/\r?\n/)){if(line.startsWith('data: ')){try{const d=JSON.parse(line.slice(6));const payload=d&&d.data&&typeof d.data==='object'?d.data:d;const a=(payload&&payload.article)||(d&&d.done&&d.done.article);if(a&&a.id)id=a.id;}catch{}}}
   assert(id,'社区文章导入未返回 id：'+text.slice(0,300));return id;
  };
  const article1=await uploadArticle('隔离验证文章一',bA);const article2=await uploadArticle('隔离验证文章二',bB);

  // 原版控制页（宿主 URL）：用桩交接验证精确预选，期间不订阅截图流、不启动发布
  const html=await getText('/autoop/index.html?host=webview');
  async function openOriginalWithPick(pick,match,label){
   const dom=new JSDOM(html.text,{url:base+'/autoop/index.html?host=webview',runScripts:'outside-only',pretendToBeVisual:true});
   const win=dom.window;const calls=[];const alerts=[];let delivered=false;
   win.alert=m=>alerts.push(String(m));win.confirm=()=>false;win.scrollTo=()=>{};win.HTMLElement.prototype.scrollIntoView=function(){};
   win.EventSource=function(){throw new Error('原生宿主不应连接 SSE 截图流');};
   win.Headers=Headers;
   win.fetch=(input,init)=>{
    const raw=String(input&&input.url?input.url:input);const u=new URL(raw,base);calls.push(u.pathname+u.search);
    if(u.pathname==='/api/autoop/embed/handoff'){const p=delivered?null:pick;delivered=true;return Promise.resolve({ok:true,status:200,json:async()=>({ok:true,pick:p})});}
    return fetch(u,init);
   };
   win.eval(appJs.text);
   let ok=false;const deadline=Date.now()+15000;
   while(Date.now()<deadline){if(match(win)){ok=true;break;}await wait(150);}
   if(ok)await wait(1200);
   const details={nativeHost:win.document.documentElement.dataset.nativeHost,calls:calls.slice(),alerts:alerts.slice(),contentType:(win.document.getElementById('publishContentType')||{}).value,draftValue:(win.document.getElementById('draftSelect')||{}).value,articleValue:(win.document.getElementById('communityArticleSelect')||{}).value};
   assert.equal(details.nativeHost,'1','未标记原生宿主');
   assert(ok,label+' 未预选成功：'+JSON.stringify(details).slice(0,600));
   const badCalls=calls.filter(c=>c.startsWith('/api/autoop/embed/stream')||c.startsWith('/api/autoop/runs/')||c.startsWith('/api/autoop/embed/input'));assert(badCalls.length===0,label+' 不应连接旧流或自动发布：'+JSON.stringify(badCalls));
   assert.equal(alerts.length,0,label+' 不应弹出错误：'+JSON.stringify(alerts));
   dom.window.close();
   console.log('ORIGINAL_PAGE_PICK_OK',label,JSON.stringify({contentType:details.contentType,draft:details.draftValue,article:details.articleValue}));
  }
  await openOriginalWithPick({contentType:'draft',id:draft2},w=>w.document.getElementById('draftSelect').value===draft2&&w.document.getElementById('publishContentType').value==='draft','draft');
  await openOriginalWithPick({contentType:'community',id:article2},w=>w.document.getElementById('publishContentType').value==='community'&&w.document.getElementById('communityArticleSelect').value===article2,'community');

  // 打开真实原生双栏窗口
  const host=await req('POST','/api/autoop/v2/host',{},70000);assert(host.ok&&host.data&&host.data.ok,'打开原生窗口失败：'+host.text.slice(0,400));
  const health1=await req('GET','/api/autoop/health');assert(health1.ok&&health1.data.ok);
  const debugPort=health1.data.debugPort;
  assert(Number.isInteger(debugPort)&&debugPort>1024&&debugPort!==9341,'debugPort 未切到原生右栏：'+debugPort);
  const listTargets=async()=>{const r=await fetch('http://127.0.0.1:'+debugPort+'/json/list',{signal:AbortSignal.timeout(4000)});assert(r.ok);return r.json();};
  let targets=await listTargets();
  assert(targets.every(t=>t.title!=='Control'),'左栏 Control 目标不应暴露在右栏调试端口');
  assert(targets.some(t=>t.type==='page'&&t.webSocketDebuggerUrl),'右栏页面目标未就绪');
  const host2=await req('POST','/api/autoop/v2/host',{});assert(host2.ok&&host2.data.focused===true,'窗口已开时应前置而不是重开');
  const st0=await req('GET','/api/autoop/embed/status');assert(st0.ok&&st0.data.browser&&st0.data.browser.open===false,'占位页不应算业务页面已打开');
  console.log('NATIVE_WPF_HOST_OK debugPort='+debugPort);

  // 左侧原版页确实在轮询取走预选材料
  const hDraft=await req('POST','/api/autoop/v2/host',{draftId:draft2});assert(hDraft.ok,hDraft.text);
  let consumedDraft=false;for(let i=0;i<35;i++){const pk=await req('GET','/api/autoop/embed/handoff?peek=1');if(!pk.data.pick){consumedDraft=true;break;}await wait(200);}
  assert(consumedDraft,'左侧原版页未取走底稿预选');
  const hArt=await req('POST','/api/autoop/v2/host',{articleId:article2});assert(hArt.ok,hArt.text);
  let consumedArt=false;for(let i=0;i<35;i++){const pk=await req('GET','/api/autoop/embed/handoff?peek=1');if(!pk.data.pick){consumedArt=true;break;}await wait(200);}
  assert(consumedArt,'左侧原版页未取走文章预选');
  assert.equal((await req('POST','/api/autoop/v2/host',{draftId:'no-such-draft-xyz'})).status,404,'不存在的底稿应返回404');
  assert.equal((await req('POST','/api/autoop/v2/host',{draftId:'../escape'})).status,400,'非法底稿编号应返回400');
  assert.equal((await req('POST','/api/autoop/v2/host',{draftId:draft2,articleId:article2})).status,400,'同时传两份材料应返回400');
  console.log('HOST_HANDOFF_CONSUMED_BY_ORIGINAL_PAGE_OK');

  // 右侧原生浏览器打开本机模拟后台（不碰外网）
  const nav=await req('POST','/api/autoop/embed/open',{url:base+'/autoop/demo-shop.html'},30000);assert(nav.ok&&nav.data.browser.url.includes('/autoop/demo-shop.html'),nav.text);
  await wait(600);
  const stream=await fetch(base+'/api/autoop/embed/stream');assert.equal(stream.status,204,'宿主态不应再推 SSE 截图流');
  const st1=await req('GET','/api/autoop/embed/status');assert(st1.ok&&st1.data.browser.open&&st1.data.browser.url.includes('/autoop/demo-shop.html'),'右栏状态未更新：'+st1.text);
  targets=await listTargets();const pageTarget=targets.find(t=>t.type==='page'&&t.webSocketDebuggerUrl);assert(pageTarget,'缺少右栏页面目标');
  assert(!/Control/.test(pageTarget.title||''),'右栏目标不应是左栏');
  cdp=await connectCdp(pageTarget.webSocketDebuggerUrl);
  const title=await evalJs(cdp,'document.title');assert(title.includes('商品发布'),'右栏未显示模拟后台：'+title);
  console.log('NATIVE_RIGHT_BROWSER_OK title='+title);

  // 固定流程回放：右栏共享浏览器执行，且在 keepBrowserOpen=false 时也不能被关闭
  await req('POST','/api/autoop/settings',{keepBrowserOpen:false});
  const flowBody={name:'隔离原版固定流程',description:'仅本地自测：填写标题并选标签，不提交',startUrl:'/autoop/demo-shop.html',variables:[{key:'title',label:'商品标题',type:'text',defaultValue:'隔离默认标题',required:true}],steps:[{action:'type',label:'填写商品标题',target:{selector:'#title',placeholder:'请输入商品标题'},value:'{{title}}',timeoutMs:8000},{action:'click',label:'选择新品首发标签',target:{text:'新品首发'},timeoutMs:8000}]};
  const fr=await req('POST','/api/autoop/flows',flowBody);assert(fr.ok,fr.text);
  const runResp=await req('POST','/api/autoop/flows/'+fr.data.flow.id+'/runs',{values:{title:'隔离原版固定流程标题'}});assert(runResp.ok,runResp.text);
  const runId=runResp.data.runId;assert(runId,'未返回运行编号');
  let run=null;for(let i=0;i<100;i++){await wait(250);const r=await req('GET','/api/autoop/runs/'+runId);run=r.data&&r.data.run;if(run&&!['running','waiting_confirm','waiting_user'].includes(run.status))break;}
  assert.equal(run&&run.status,'done','固定流程未完成：'+(run?JSON.stringify({status:run.status,error:run.error,logs:(run.logs||[]).slice(-3)}).slice(0,500):'无运行记录'));
  const titleVal=await evalJs(cdp,"document.querySelector('#title')?document.querySelector('#title').value:''");
  assert.equal(titleVal,'隔离原版固定流程标题','右栏标题未被固定流程填写');
  const activeTag=await evalJs(cdp,"(document.querySelector('#tagList .tag.active')||{}).textContent||''");
  assert.equal(String(activeTag).trim(),'新品首发','右栏标签未被固定流程选中');
  const successDisplay=await evalJs(cdp,"(()=>{const s=document.querySelector('#successCard');return s?getComputedStyle(s).display:'missing';})()");
  assert.notEqual(successDisplay,'block','流程未包含提交步骤，不应触发提交');
  assert.equal((await listTargets()).filter(t=>t.type==='page').length,1,'回放后右栏页面应仍然存活');
  const afterRunStatus=await req('GET','/api/autoop/embed/status');assert(afterRunStatus.ok&&afterRunStatus.data.browser.open===true,'回放结束不应关闭右栏浏览器');
  console.log('SHARED_FIXED_FLOW_OK run='+runId);

  // 录屏学习：右栏真实点击/输入事件 + 截帧，停止后浏览器保持可用
  const recStart=await req('POST','/api/autoop/record/start',{},20000);assert(recStart.ok,recStart.text);
  const recStatus=await req('GET','/api/autoop/record/status');assert(recStatus.ok&&recStatus.data.recording&&recStatus.data.recording.recording===true,'录制状态未开启');
  const tagRect=await evalJs(cdp,"(()=>{const el=document.querySelectorAll('#tagList .tag')[1];if(!el)return null;const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()");
  assert(tagRect,'未找到标签按钮');
  await clickAt(cdp,tagRect.x,tagRect.y);
  await wait(200);
  const inputRect=await evalJs(cdp,"(()=>{const el=document.querySelector('#title');if(!el)return null;const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()");
  await clickAt(cdp,inputRect.x,inputRect.y);
  await wait(150);
  await cdp.send('Input.insertText',{text:'录制输入测试'});
  await wait(1600);
  const recStop=await req('POST','/api/autoop/record/stop',{},30000);assert(recStop.ok,recStop.text);
  const rec=recStop.data.recording||{};
  assert(Number(rec.actions)>=1,'未录到真实操作事件：'+JSON.stringify(rec));
  assert(Number(rec.frames)>=1,'未录到画面帧：'+JSON.stringify(rec));
  if(recStop.data.jobId){for(let i=0;i<24;i++){const j=await req('GET','/api/autoop/jobs/'+recStop.data.jobId);if(j.ok&&j.data.job&&j.data.job.status!=='running')break;await wait(250);}}
  const aliveAfterRec=await evalJs(cdp,"!!document.querySelector('#title')");
  assert(aliveAfterRec,'录制结束后右栏页面丢失');
  const afterRecStatus=await req('GET','/api/autoop/embed/status');assert(afterRecStatus.ok&&afterRecStatus.data.browser.open===true,'录制结束不应关闭右栏浏览器');
  console.log('SHARED_RECORD_OK actions='+rec.actions+' frames='+rec.frames);
  console.log('STUDIO_VERIFY_OK');
 }catch(e){console.error(e&&e.stack?e.stack:e);process.exitCode=1;}
 finally{
  try{if(cdp)cdp.close();}catch{}
  try{
   if(child.exitCode===null){child.stdin.end('close');await wait(3500);if(child.exitCode===null){child.kill();await wait(500);}}
  }catch{}
 }
})().catch(e=>{console.error(e.message);process.exitCode=1;});
