'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
process.env.STUDIO_DATA_DIR=fs.mkdtempSync(path.resolve('test-webview-center-'));
process.env.AUTOOP_ISOLATED_WEBVIEW_TEST='1';
const w=require('../lib/autoop/webview');
const app=require('express')();let seen=false;
app.get('/autoop/center.html',(req,res)=>{seen=true;res.send('<title>Center</title>');});
app.get('/fixture',(req,res)=>res.send('<title>本机测试</title><input id="name" aria-label="名称"><button type="button" id="query" onclick="document.getElementById(\'answer\').textContent=document.querySelector(\'input\').value">查询</button><p id="answer"></p>'));
const server=app.listen(0,'127.0.0.1',async()=>{
 try{
  const p=server.address().port;
  await w.launch(p);const b=await w.browser();
  const state=await w.command({action:'open',url:'http://127.0.0.1:'+p+'/fixture'});assert(seen);assert.equal(state.tabs.length,1);
  await b.startManualCapture();
  const {execute}=require('../lib/autoop/actions-v2');const ctx={check(){},approved:false};
  await execute(b,{action:'type',selector:'#name',value:'中文测试'},ctx);
  await execute(b,{action:'click',selector:'#query',identity:'查询',verify:'中文测试'},ctx);
  const events=await b.stopManualCapture();assert(events.length>0);
  const result=await execute(b,{action:'read',selector:'#answer'},ctx);assert.equal(result.value,'中文测试');
  const planner=require('../lib/autoop/planner-v2');
  const task=planner.learn({events,url:state.tabs[0].url,description:'输入名称并查询'});
  assert(!JSON.stringify(task).includes('中文测试'),'不能复用旧内容');
  const values=Object.fromEntries(task.params.map(p=>[p.key,'另一份材料']));
  const plan=await planner.plan(task,{values});
  for(const step of plan.steps)await execute(b,step,ctx);
  assert.equal((await execute(b,{action:'read',selector:'#answer'},ctx)).value,'另一份材料');
  console.log('REPLAY_OK',plan.steps.map(s=>s.action));
  console.log('WEBVIEW_CENTER_OK isolated panes, Chinese input, query, read, events:',events.length);
 }catch(e){console.error(e.stack);process.exitCode=1;}finally{w.closeTestHost();server.close();}
});
