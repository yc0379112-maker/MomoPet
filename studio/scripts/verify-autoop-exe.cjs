'use strict';
const path=require('path'),assert=require('node:assert/strict'),{spawn}=require('child_process');
const {Document,Packer,Paragraph}=require('docx');
const exe=path.resolve('博道咪-业务工作台测试版.exe');
const child=spawn(exe,['--smoke'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
const base='http://127.0.0.1:52191';
let err='';child.stderr.on('data',b=>err+=b.toString());
const wait=ms=>new Promise(ok=>setTimeout(ok,ms));
const ready=new Promise((ok,fail)=>{child.once('error',fail);child.once('exit',()=>fail(Error(err.slice(0,950)||'early exit')));child.stdout.on('data',b=>{if(b.toString().includes('BODAO_V2_READY'))ok()});setTimeout(()=>fail(Error('timeout')),25000).unref()});
async function call(p,body={}){const r=await fetch(base+'/api/'+p,{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify(body),signal:AbortSignal.timeout(35000)});const d=await r.json();assert(d.ok,p+':'+d.error);return d}
const api=(p,b)=>call('autoop/v2/'+p,b);
(async()=>{try{
 await ready;
 for(const p of ['center.html','business.js','easy.js','sample-form.html','center.css','center.js','host-bridge.js','demo-shop.html','index.html']){const r=await fetch(base+'/autoop/'+p);assert.equal(r.status,200,p);const text=await r.text();assert(text.length>500);if(p==='center.html')assert(text.includes('本地演练'))}
 new Function(await(await fetch(base+'/test-ui.js')).text());
 const l=await api('list');assert.equal(l.tasks.length,0);assert(l.materials.products.length);console.log('PACKED_ASSETS_OK',l.materials.products.length);
 const doc=new Document({sections:[{children:['测试材料标题','测试材料正文，仅供本地演练。'].map(x=>new Paragraph(x))}]});const dataBase64=(await Packer.toBuffer(doc)).toString('base64');
 for(const kind of ['article','draft'])await call('test-import/'+kind,{filename:'测试材料.docx',dataBase64});
 const m=(await api('list')).materials;assert(m.articles.length&&m.drafts.length);console.log('DOCX_OK');
 const url=base+'/autoop/demo-shop.html';const {task}=await api('save',{task:{name:'测试读取',url,params:[],steps:[{action:'read',selector:'h1',field:'标题',label:'演练标题'}]}});const {plan}=await api('preview',{id:task.id});assert(plan.digest);console.log('PLAN_OK');
 const page=await(await fetch(base+'/autoop/center.html?host=webview')).text();assert(page.includes('business.js')&&page.includes('easy.js'));const start=await(await fetch(base+'/api/autoop/v2/browser',{method:'POST',headers:{'Content-Type':'application/json','X-Center-Host':'webview'},body:JSON.stringify({action:'status'})})).json();assert.equal(start.tabs[0].url,base+'/autoop/practice.html');console.log('BUILT_IN_FIRST_OK');const w=await fetch(base+'/api/autoop/v2/browser',{method:'POST',headers:{'Content-Type':'application/json','X-Center-Host':'webview'},body:JSON.stringify({action:'open',url})});const state=await w.json();assert(state.ok&&state.tabs[0].url===url,JSON.stringify(state));console.log('PACKED_WEBVIEW_OK');
 const host=async(p,body)=>{const r=await fetch(base+'/api/autoop/v2/'+p,{method:'POST',headers:{'Content-Type':'application/json','X-Center-Host':'webview'},body:JSON.stringify(body)});const d=await r.json();assert(d.ok,d.error);return d};
 const input={id:task.id};const preview=await host('preview',input);let {run}=await host('run',{...input,digest:preview.plan.digest});
 for(let i=0;i<60&&run.status==='running';i++){await wait(250);run=(await host('status',{id:run.id})).run}
 assert.equal(run.status,'done',run.message);assert(run.results[0].value);console.log('PACKED_RUN_OK',run.results[0].value);
 for(const kind of ['article','draft']){
 const {id}=await host('importWord',{kind,filename:'业务校验.docx',dataBase64});const material={[kind+'Id']:id,kind};assert((await host('material',material)).material.text);
 await host('browser',{action:'open',url:base+'/autoop/sample-form.html?kind='+kind});const scan=await host('scan',{kind});assert(scan.fields.length>=5);const req={...material,signature:scan.signature,mapping:scan.fields.filter(f=>/^(article:title|article:bodyHtml|draft:body)$/.test(f.suggested)).map(f=>({index:f.index,source:f.suggested}))};const {plan:p}=await host('preview',req);assert(p.pageStamp&&p.steps.length);let {run:r}=await host('run',{...req,pageStamp:p.pageStamp,digest:p.digest});for(let i=0;i<80&&r.status==='running';i++){await wait(250);r=(await host('status',{id:r.id})).run}assert.equal(r.status,'done',r.message);assert((await host('scan',{kind})).fields.some(f=>f.occupied));console.log('PACKED_FORM_OK',kind)}
 await host('record',{action:'start'});const stop=await fetch(base+'/api/autoop/v2/record',{method:'POST',headers:{'Content-Type':'application/json','X-Center-Host':'webview'},body:JSON.stringify({action:'stop'})});const result=await stop.json();assert(result.ok||result.error.includes('未录到操作'),result.error);console.log('CAPTURE_START_STOP_OK');
 }finally{if(child.exitCode===null){child.stdin.end('exit');await wait(1800);if(child.exitCode===null)child.kill()}}
})().catch(e=>{console.error(e.message,err.slice(-400));process.exitCode=1});