'use strict';
const fs=require('fs'),path=require('path'),{spawn}=require('child_process');
const smoke=process.argv.includes('--smoke');
const home=process.pkg?path.dirname(process.execPath):path.resolve(__dirname,'..');
const root=smoke?fs.mkdtempSync(path.join(home,'test-webview-center-')):path.join(home,'博道咪V2-测试数据');
fs.mkdirSync(root,{recursive:true});
if(fs.lstatSync(root).isSymbolicLink())throw Error('测试数据目录不允许为链接');
fs.accessSync(root,fs.constants.W_OK);
process.env.STUDIO_DATA_DIR=root;
process.env.AUTOOP_DEBUG_PORT=smoke?'52192':'52188';process.env.AUTOOP_NATIVE_DEBUG_PORT=smoke?'52193':'52189';
process.env.AUTOOP_ISOLATED_WEBVIEW_TEST=smoke?'1':'0';
const port=smoke?52191:52187,base='http://127.0.0.1:'+port;
process.env.PORT=String(port);
const express=require('express'),app=express(),store=require('../lib/autoop/store');
if(store.ROOT!==root)throw Error('数据目录隔离失败');
const cfg=store.getConfig();if(cfg.debugPort){delete cfg.debugPort;store.saveConfig(cfg)}
const dir=path.join(__dirname,'..','public','autoop');
app.use((q,r,next)=>{
 if(q.headers.host!=='127.0.0.1:'+port||q.headers.origin&&q.headers.origin!==base||q.headers['sec-fetch-site']==='cross-site'&&q.path.startsWith('/api/'))return r.sendStatus(403);
 r.set({'X-Frame-Options':'SAMEORIGIN','Cache-Control':'no-store'});next();
});
app.use(express.json({limit:'30mb'}));
app.post('/api/autoop/settings',(q,r,next)=>{if(q.body)delete q.body.debugPort;next()});
app.use('/api/autoop',require('../lib/autoop').router);
app.post('/api/test-import/:kind',async(q,r)=>{
 try{
 const {filename,dataBase64}=q.body;if(!/\.docx$/i.test(filename)||!dataBase64)throw Error('请选择 Word .docx 文件');
 if(q.params.kind==='article'){
 const cm=require('../lib/community');const col=cm.listColumns().find(x=>x.name==='本地测试')||cm.createColumn({name:'本地测试'});
 await cm.importArticle({filename,dataBase64,columnId:col.id});
 }else if(q.params.kind==='draft')await require('../lib/chiying').importDraft({filename,dataBase64});else throw Error('材料类型错误');
 r.json({ok:true});
 }catch(e){r.status(400).json({ok:false,error:e.message})}
});
app.get('/test-version',(q,r)=>r.send('bodao-autoop-v2-test'));
app.get('/',(q,r)=>r.redirect('/autoop/center.html'));
app.get('/autoop/center.html',(q,r)=>r.type('html').send(fs.readFileSync(path.join(dir,'center.html'),'utf8').replace('<title>自动操作中心</title>','<title>博道咪 · 自动操作中心 V2 测试版</title>').replace('<body>','<body><div style="background:#18355c;color:white;padding:9px 16px;font-size:13px;display:flex;align-items:center;gap:10px;flex-wrap:wrap"><b>博道咪 · V2 测试版</b><span>独立数据，真实网站操作仍会生效</span><button class="btn sm" id="tryDemo">本地演练</button><button class="btn sm" id="addDraft">导入留存 Word</button><button class="btn sm" id="addArticle">导入文章 Word</button></div>').replace('</body>','<script src="/test-ui.js"></script></body>')));
app.get('/test-ui.js',(q,r)=>r.type('js').send('('+testUI.toString()+')()'));
function testUI(){
 const by=id=>document.getElementById(id);
 by('tryDemo').onclick=async()=>{try{const url=location.origin+'/autoop/demo-shop.html';by('browserUrl').value=url;const d=await(await fetch('/api/autoop/v2/browser',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'open',url})})).json();if(!d.ok)throw Error(d.error)}catch(e){alert(e.message)}};
 for(const [id,kind] of [['addDraft','draft'],['addArticle','article']])by(id).onclick=()=>{
 const f=document.createElement('input');f.type='file';f.accept='.docx';f.onchange=()=>{const file=f.files[0];if(!file)return;if(file.size>18*1024*1024)return alert('文件请控制在 18 MB 以内');const rd=new FileReader();rd.onload=async()=>{try{const d=await(await fetch('/api/test-import/'+kind,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({filename:file.name,dataBase64:rd.result})})).json();if(!d.ok)throw Error(d.error);by('btnReload').click();alert('已导入测试库，请在运行任务时选择本次材料。')}catch(e){alert(e.message)}};rd.readAsDataURL(file)};f.click()};
}
app.use('/autoop',express.static(dir));
const webview=require('../lib/autoop/webview');
const server=app.listen(port,'127.0.0.1',async()=>{
 try{
  let launched=false;
  await webview.launch(port,()=>{if(!smoke&&launched)process.exit(0)});
  launched=true;
  await webview.command({action:'open',url:base+'/autoop/practice.html'});
  console.log('BODAO_V2_READY '+base);
  if(smoke)process.stdin.once('data',()=>{webview.closeTestHost();server.close();setTimeout(()=>process.exit(0),900)});
 }catch(e){fail('内置浏览器启动失败，请检查 WebView2 运行库。')}
});
function fail(message){
 console.error(message);
 if(!smoke)require('child_process').spawnSync('powershell.exe',['-NoProfile','-Command',"Add-Type -AssemblyName PresentationFramework;[System.Windows.MessageBox]::Show('"+message+"','博道咪')"],{windowsHide:true});
 process.exit(1);
}
server.on('error',()=>fail('测试版已打开或测试端口被占用。请先关闭原测试版，再重新打开。'));
