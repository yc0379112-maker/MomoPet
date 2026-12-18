'use strict';
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
// 本测试只检查表单 DOM，不使用 canvas 原生渲染。
try{const k=require.resolve('canvas');require.cache[k]={loaded:true,exports:{}}}catch{}
const {JSDOM}=require('jsdom');
process.env.STUDIO_DATA_DIR=fs.mkdtempSync(path.resolve('test-center-offline-'));
const sleep=()=>new Promise(done=>setTimeout(done,60));
(async()=>{
 const vision=require('../lib/autoop/vision'),ai=require('../lib/autoop/center-ai');
 vision.getAiCredentials=()=>({apiKey:'mock',baseUrl:'https://example.invalid',visionModel:'mock'});
 let answer={index:0,evidence:'定投策略'},count=0;
 global.fetch=async (u,o)=>{count++;assert(!o.body.includes('另一份材料'));return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(answer)}}]})}};
 const run={steps:[{action:'type',label:'标题',value:'学习定投策略',shareClass:'A'},{action:'type',label:'标题',value:'另一份材料',shareClass:'C'}]};
 const step={label:'话题',shareClass:'A'};
 assert.equal(await ai.decide(['基金定投'],step,run),'基金定投');
 await assert.rejects(ai.decide(['基金定投'],{...step,label:'产品代码'},run));assert.equal(count,1);
 answer.evidence='不存在的原文';await assert.rejects(ai.decide(['基金定投'],step,run));
 console.log('AI_OFFLINE_OK');
 const dom=new JSDOM(fs.readFileSync('public/autoop/center.html','utf8'),{url:'http://127.0.0.1:61200/autoop/center.html?host=webview',runScripts:'outside-only'});
 const win=dom.window,doc=win.document;win.Headers=Headers;const errors=[];win.addEventListener('error',e=>errors.push(e.message));
 const task={name:'查数据',id:'x',version:1,url:'https://example.invalid/',params:[{key:'a',source:'fixed:模板值',label:'固定值'}],steps:[{action:'read',selector:'#r',field:'结果',label:'读取'}]};
 const calls=[];win.fetch=async(u,o)=>{assert.equal(o.headers.get('X-Center-Host'),'webview');const name=u.split('/').pop();calls.push([name,JSON.parse(o.body)]);return Response.json({ok:true,tasks:[task,{...task,id:'y',params:[{key:'b',label:'查询词',source:'input',required:true}]}],materials:{},runs:[],flows:[],plan:{digest:'mockDigest',steps:task.steps},run:{id:'run',status:'done',steps:[],results:[{field:'查询',value:'结果'}]}})};
 try{
 for(const f of ['host-bridge','center'])win.eval(fs.readFileSync('public/autoop/'+f+'.js','utf8'));
 await sleep();doc.querySelector('.task-run').click();await sleep();assert(doc.body.textContent.includes('模板值'));
 const sel=doc.querySelector('[aria-label="选择要串联的后续任务"]');sel.value='y';sel.dispatchEvent(new win.Event('change'));[...doc.querySelectorAll('button')].find(b=>b.textContent==='+ 加入队列').click();
 const inp=doc.querySelector('input[aria-label="查询词"]');inp.value='新词';inp.dispatchEvent(new win.Event('input'));
 doc.querySelector('#runPreviewBtn').click();await sleep();doc.querySelector('#runStartBtn').click();await sleep();
 const payload=calls.find(x=>x[0]==='run')?.[1];assert(payload,JSON.stringify(calls));assert.equal(payload.values.b,'新词');assert.equal(payload.shareClass,'');assert.equal(payload.digest,'mockDigest');assert.deepEqual(payload.nextIds,['y']);assert.deepEqual(errors,[]);console.log('UI_OFFLINE_OK');
 }finally{win.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
