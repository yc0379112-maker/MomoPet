'use strict';
const assert=require('node:assert/strict');try{const k=require.resolve('canvas');require.cache[k]={loaded:true,exports:{}}}catch{}
const {JSDOM}=require('jsdom');process.argv.push('--smoke');require('../desktop/autoop-test.cjs');
const web=require('../lib/autoop/webview'),actions=require('../lib/autoop/actions-v2');
const base='http://127.0.0.1:52191',wait=ms=>new Promise(ok=>setTimeout(ok,ms));
(async()=>{let win;try{
 let b;for(let i=0;i<120;i++){await wait(250);try{b=await web.browser();if((await b.currentPageInfo()).url===base+'/autoop/practice.html')break}catch{}}
 assert.equal((await b.currentPageInfo()).url,base+'/autoop/practice.html');
 const url=base+'/autoop/center.html?host=webview';win=new JSDOM(await(await fetch(url)).text(),{runScripts:'outside-only',url}).window;win.scrollTo=()=>{};win.HTMLElement.prototype.scrollIntoView=()=>{};win.Headers=Headers;win.fetch=(p,o)=>fetch(new URL(p,url),o);
 for(const f of ['host-bridge','center','business','easy'])win.eval(await(await fetch(base+'/autoop/'+f+'.js')).text());
 const box=win.document.querySelector('#easyMode');async function until(test){for(let i=0;i<100;i++){await wait(100);if(test())return}throw Error(box.textContent)}
 const click=async label=>{let btn;await until(()=>btn=[...box.querySelectorAll('button')].find(x=>x.textContent===label&&!x.disabled));btn.click()};
 const {Document,Packer,Paragraph}=require('docx');
 const host=async(p,body)=>{const d=await(await fetch(base+'/api/autoop/v2/'+p,{method:'POST',headers:{'Content-Type':'application/json','X-Center-Host':'webview'},body:JSON.stringify(body)})).json();assert(d.ok,d.error);return d};
 const choose=async(n,v)=>{n.value=v;assert.equal(n.value,v);await n.onchange()};let prior='',saved;
 for(const [kind,name,cls] of [['article','科创',''],['article','长短债',''],['draft','中证1000','A'],['draft','中证1000','C']]){
 const draft=kind==='draft';const doc=new Document({sections:[{children:[name+'标题',name+'正文示例，仅供演练。','风险提示：本地测试。'].map(x=>new Paragraph(x))}]});const dataBase64=(await Packer.toBuffer(doc)).toString('base64');
 const {id}=await host('importWord',{kind,filename:name+'.docx',dataBase64});
 await until(()=>box.querySelectorAll('.bizCard').length);box.querySelectorAll('.bizCard')[+draft].click();await until(()=>box.querySelector('.material'));const [mat,prod,share]=box.querySelectorAll('select');await choose(mat,id);
 let code='';if(draft){const item=[...prod.options].find(x=>x.textContent.includes('1000'))||prod.options[1];await choose(prod,item.value);const date=box.querySelector('[type=date]');date.value='2026-12-18';await choose(share,'A+C');assert.equal(box.querySelectorAll('.report').length,2,box.textContent);await choose(share,cls);code=box.querySelector('.report div').textContent.split(' · ').pop();assert(code&&code!==prior);prior=code}
 await click('打开本地模拟表单');await wait(900);
 if(!draft){const scan=await host('scan',{kind});const req={kind,articleId:id,signature:scan.signature,name:'保存社区图文',mapping:scan.fields.filter(f=>f.suggested).map(f=>({index:f.index,source:f.suggested}))};
 if(!saved){saved=(await host('saveForm',req)).task;const {plan}=await host('preview',req);await b.evaluate('document.querySelector("#v0").value="人工内容"');await assert.rejects(host('run',{...req,pageStamp:plan.pageStamp,digest:plan.digest}),/变化/);assert.equal(await b.evaluate('document.querySelector("#v0").value'),'人工内容');await b.evaluate('document.querySelector("#v0").value=""');console.log('STALE_PAGE_BLOCKED')}
 else {const {plan}=await host('preview',{id:saved.id,articleId:id});assert(plan.steps[0].value.includes(name));assert(!JSON.stringify(plan).includes('科创'));console.log('REUSE_OK')}}
 await click('检查内容与操作');await until(()=>box.textContent.includes('核对网页字段'));const fields=[...box.querySelectorAll('select')];console.log(kind,fields.map(x=>x.value));if(draft)fields[5].value='';
 await click('生成本次预览');await click('在右侧开始执行');await until(()=>box.textContent.includes('已经完成'));
 const vals=await b.evaluate('Array.from(document.querySelectorAll("section input,section textarea,section div,#receipt"),e=>e.value??e.innerText)');console.log(vals);assert.equal(vals.at(-1),'');assert(vals[draft?4:2].includes(name));if(draft){assert.equal(vals[2],code);assert.equal(vals[6],'2026-12-18')}else {assert(vals[0].includes(name));if(name!=='科创')assert(!vals.join('').includes('科创'))}
 const again=await host('scan',{kind});assert(again.fields.some(x=>x.occupied)&&again.fields.every(x=>!x.occupied||!x.suggested));await click('返回首页');await until(()=>box.querySelector('.bizCard'));}
 console.log('BUSINESS_DESK_OK');
 }catch(e){console.error(e.stack);process.exitCode=1}finally{win?.close();web.closeTestHost();await wait(750);process.exit(process.exitCode||0)}})();