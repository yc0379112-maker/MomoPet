'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),stage=path.resolve(process.argv[2]);
assert.equal(path.dirname(stage),path.join(root,'release'));assert(!fs.existsSync(stage));
const app=path.join(stage,'studio');fs.mkdirSync(app,{recursive:true});
const manifest=require('../package.json');
for(const dir of ['public','lib','desktop/entry.cjs','server.js','assets','chiying','firstbuy','community','templates','data']){
 const src=path.join(root,dir);assert(fs.existsSync(src),dir);
 fs.cpSync(src,path.join(app,dir),{recursive:true,force:false,errorOnExist:true,filter:f=>{const n=path.basename(f);if(fs.lstatSync(f).isSymbolicLink())throw Error('Unexpected link');return !/^(?:__tmp|generated$|[.]env|[.]git|node_modules|ai-config|cloud[.]json|.*[.](?:pfx|key|pem|log)$)/i.test(n)}})
}
for(const f of ['public/autoop/index.html','public/autoop/app.js','public/autoop/style.css','public/autoop/demo-shop.html','public/autoop-boot.js'])assert(fs.existsSync(path.join(app,f)),f);
for(const f of ['public/autoop/center.html','public/autoop/center.js','public/autoop/center.css','public/autoop/workspace.html','public/autoop/video-learn.js','public/autoop/page-guide.js','public/autoop/easy.js','public/autoop/business.js','lib/autoop/center.js','lib/autoop/center-ai.js','lib/autoop/page-guide.js','lib/autoop/business-form.js','lib/autoop/business-material.js','lib/autoop/actions-v2.js','lib/autoop/planner-v2.js'])assert(!fs.existsSync(path.join(app,f)),f);
for(const dir of ['community','chiying','firstbuy','data/profile','autoop','public/generated'])assert(!fs.existsSync(path.join(app,dir)));
fs.writeFileSync(path.join(app,'package.json'),JSON.stringify(manifest));console.log('ISOLATED_STAGE_OK');
