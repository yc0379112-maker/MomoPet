'use strict';
const assert=require('node:assert/strict'),path=require('path'),fs=require('fs');
process.env.STUDIO_DATA_DIR=fs.mkdtempSync(path.resolve('test-center-guard-'));
const engine=require('../lib/autoop/engine-v2');
const url='http://127.0.0.1:19191/fixture';
let clicks=0,changed=0,submitted=0,write=0,reply=false,fail=false;
const browser={navigate:async target=>assert.equal(target,url),currentPageInfo:async()=>({url}),pageContains:async()=>reply,evaluate:async expr=>expr.includes('obstacle')?false:String(changed)};
const deps={browser:async()=>browser,locked:()=>false,actions:{inspect:async()=>true,execute:async(b,s,c)=>{
  c.check();c.beforeEffect();
  if(s.action==='submit'){assert(c.approved);submitted++;if(fail)throw Error('回执超时');reply=true;}
  if(s.action==='type')write++;
  if(s.action==='click')clicks++;
  return {verified:true,value:s.value};
}}};
const task={id:'test',name:'模拟',url,version:1};
const steps=[{action:'type',label:'标题',selector:'#title',value:'新标题'},{action:'manual',label:'人工'},{action:'click',selector:'#select',label:'打开'},{action:'submit',label:'提报',selector:'#submit',verify:'成功回执'}];
const start=async(e,steps)=>e.start(async()=>({task,steps,mode:'native'}));
const settle=async(e,id)=>{for(let i=0;i<100;i++){await new Promise(done=>setImmediate(done));const r=e.status(id);if(r.status!=='running')return r;}throw Error('timeout');};
(async()=>{
  assert.throws(()=>engine.validate({...task,steps:[{action:'mystery'}]}));
  assert.throws(()=>engine.validate({...task,steps:[{action:'submit',selector:'button'}]}));
  const e=engine.create(deps);const {id}=await start(e,steps);let r=await settle(e,id);assert.equal(r.status,'paused');assert.equal(r.index,1);
  await assert.rejects(start(e,steps));e.control({id,action:'done'});r=await settle(e,id);assert.equal(r.status,'confirm');assert.equal(submitted,0);
  assert.throws(()=>e.control({id,action:'approve',nonce:'bad'}));changed++;e.control({id,action:'approve',nonce:r.nonce});const next=await settle(e,id);assert.notEqual(next.nonce,r.nonce);assert.equal(submitted,0);
  e.control({id,action:'approve',nonce:next.nonce});r=await settle(e,id);assert.equal(r.status,'done');assert.equal(submitted,1);assert.equal(write,1);assert.equal(clicks,1);
  reply=false;fail=true;const k=(await start(e,steps.slice(-1))).id;r=await settle(e,k);e.control({id:k,action:'approve',nonce:r.nonce});r=await settle(e,k);assert.equal(r.status,'paused');assert.equal(submitted,2);
  const restarted=engine.create(deps);restarted.control({id:k,action:'resume'});r=await settle(restarted,k);assert.equal(r.status,'paused');assert.equal(submitted,2);
  reply=true;restarted.control({id:k,action:'done'});r=await settle(restarted,k);assert.equal(r.status,'done');assert.equal(submitted,2);
  console.log('GUARD_OK wrong nonce, fingerprint, pause, restart, uncertain receipt, once-only');
})().catch(e=>{console.error(e);process.exitCode=1});
