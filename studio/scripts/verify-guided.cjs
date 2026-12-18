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
 await click('开始示范');await until(()=>box.textContent.includes('正在学习'));const ctx={check(){},approved:false};
 await actions.execute(b,{action:'type',selector:'#query',value:'科创'},ctx);await actions.execute(b,{action:'click',selector:'#search',identity:'查询',verify:'已查询'},ctx);
 await click('结束示范');await click('保存并换个内容试试');await until(()=>box.textContent.includes('看看我将怎么做'));assert.equal(box.querySelectorAll('input').length,1,box.textContent);const inp=box.querySelector('input');assert.equal(inp.value,'');inp.value='中证1000';await click('看看我将怎么做');await click('在右侧开始执行');await until(()=>box.textContent.includes('已经完成'));assert.match((await actions.execute(b,{action:'read',selector:'#result'},ctx)).value,/中证1000/);console.log('GUIDED_OK 科创 -> 中证1000');
 }catch(e){console.error(e.stack);process.exitCode=1}finally{win?.close();web.closeTestHost();await wait(750);process.exit(process.exitCode||0)}})();