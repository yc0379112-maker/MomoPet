// pkg 的 Windows 目标默认是控制台；仅为本项目新生成的未签名 x64 GUI 应用指定 Windows 子系统。
const fs=require('fs'),assert=require('assert/strict');
const path='博道咪-业务工作台测试版.exe';const f=fs.openSync(path,'r+');try{
 const header=Buffer.alloc(4096);fs.readSync(f,header,0,4096,0);
 const pe=header.readUInt32LE(60),opt=pe+24;
 assert.equal(header.readUInt32LE(pe),0x4550);assert.equal(header.readUInt16LE(pe+4),0x8664);assert.equal(header.readUInt16LE(opt),0x20b);assert.equal(header.readUInt32LE(opt+112+4*8),0);
 const sub=header.readUInt16LE(opt+68);assert([2,3].includes(sub));if(sub===3)fs.writeSync(f,Buffer.from([2,0]),0,2,opt+68);
 }finally{fs.closeSync(f)}
