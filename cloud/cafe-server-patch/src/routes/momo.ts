import { Router, type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import crypto from "node:crypto";
import { memberRepo } from "../repositories/memberRepo.js";
import { momoRepo, safeSkin } from "../repositories/momoRepo.js";
import { saveFile } from "../db/storage.js";
import { fixFilename } from "../utils/filename.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const momoRouter = Router();

// 信件附件：临时落盘后流式上传到 OSS / 本地静态目录，消息里只保存元数据。
const MOMO_TMP_DIR = path.join(os.tmpdir(), "momo-uploads");
if (!fs.existsSync(MOMO_TMP_DIR)) fs.mkdirSync(MOMO_TMP_DIR, { recursive: true });

const MOMO_ALLOWED_EXT = [
  ".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".svg",
  ".pdf", ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx",
  ".txt", ".md", ".csv", ".rtf", ".zip", ".rar", ".7z",
  ".yaml", ".yml", ".json", ".toml", ".py", ".ts", ".js", ".tsx", ".jsx", ".skill",
  ".exe", ".apk", ".mp3", ".mp4", ".wav", ".mov", ".avi",
];

export const MOMO_MAX_FILES = 9;

const momoUpload = multer({
  storage: multer.diskStorage({
    destination: MOMO_TMP_DIR,
    filename: (_req, file, cb) => {
      cb(null, crypto.randomBytes(12).toString("hex") + path.extname(file.originalname));
    },
  }),
  limits: { fileSize: 500 * 1024 * 1024, files: MOMO_MAX_FILES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!MOMO_ALLOWED_EXT.includes(ext)) { cb(new Error(`不支持的文件类型: ${ext}`)); return; }
    cb(null, true);
  },
}).array("files", MOMO_MAX_FILES);

// multer 的错误统一转成 JSON，避免 500 堆栈直接暴露给客户端。
function runMomoUpload(req: Request, res: Response, next: NextFunction) {
  momoUpload(req, res, (err: any) => {
    if (!err) { next(); return; }
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") { res.status(413).json({ error: "文件过大，最大 500MB" }); return; }
      if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") { res.status(400).json({ error: `一次最多发送 ${MOMO_MAX_FILES} 个文件` }); return; }
      res.status(400).json({ error: err.message }); return;
    }
    if (String(err?.message || "").startsWith("不支持的文件类型")) { res.status(400).json({ error: err.message }); return; }
    next(err);
  });
}

function bearer(req: Request) {
  const value = String(req.headers.authorization || "");
  return value.startsWith("Bearer ") ? value.slice(7).trim() : value.trim();
}

async function requireMember(req: Request, res: Response, next: NextFunction) {
  let id: any = null;
  try {
    id = await momoRepo.resolveSession(bearer(req));
  } catch (error) {
    console.error("[momo] resolveSession failed", error);
    const detail = `${(error as any)?.code || ""} ${(error as any)?.name || ""} ${(error as any)?.message || ""}`;
    const badKey = /OTSAuthFailed|InvalidAccessKey|SignatureDoesNotMatch|OTSAccessKey/i.test(detail);
    res.status(503).json({ error: badKey ? "阿里云访问密钥已失效，请点登录页的「重新填写阿里云密钥」。" : "云端暂时不可用，请稍后重试。" });
    return;
  }
  if (!id) { res.status(401).json({ error: "登录已过期，请重新登录" });return; }
  (res.locals as any).memberId = id;next();
}

function publicMember(member: any, skinId = "default") {
  return { id: member.id, username: member.username, nickname: member.nickname, avatar: member.avatar, bio: member.bio, role: member.role, joinedAt: member.joinedAt, signature: member.signature, skinId };
}

async function finishLogin(member: any, skinId: unknown, res: Response, status = 200) {
  const skin = safeSkin(skinId);await momoRepo.setSkin(member.id, skin);const token = await momoRepo.createSession(member.id);res.status(status).json({ member: publicMember(member, skin), token });
}

momoRouter.post("/auth/register", asyncHandler(async (req, res) => {
  const { username, password, nickname, skinId } = req.body || {};
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(String(username || ""))) { res.status(400).json({ error: "账号需为 3-20 位字母、数字或下划线" });return; }
  if (String(password || "").length < 6) { res.status(400).json({ error: "密码至少 6 位" });return; }
  if (!String(nickname || "").trim()) { res.status(400).json({ error: "昵称必填" });return; }
  if (await memberRepo.getByUsername(String(username))) { res.status(409).json({ error: "账号已存在" });return; }
  const member = await memberRepo.createAccount({ username: String(username), password: String(password), nickname: String(nickname).trim().slice(0,30), avatar: "🐾", bio: "MomoPet 用户", signature: "让小猫替我送信" });
  await finishLogin(member, skinId, res, 201);
}));

momoRouter.post("/auth/login", asyncHandler(async (req, res) => {
  const member = await memberRepo.verifyCredentials(String(req.body?.username || ""), String(req.body?.password || ""));
  if (!member) { res.status(401).json({ error: "账号或密码错误" });return; }
  await finishLogin(member, req.body?.skinId, res);
}));

momoRouter.post("/auth/logout", requireMember, asyncHandler(async (req, res) => { await momoRepo.deleteSession(bearer(req));res.json({ ok: true }); }));

momoRouter.get("/auth/me", requireMember, asyncHandler(async (_req, res) => {
  const id = String(res.locals.memberId);const member = await memberRepo.getById(id);if (!member) { res.status(404).json({ error: "账号不存在" });return; }res.json({ member: publicMember(member, await momoRepo.getSkin(id)) });
}));

momoRouter.get("/members", requireMember, asyncHandler(async (_req, res) => {
  const members = await memberRepo.list();const skins = await momoRepo.getSkins(members.map(x => x.id));res.json(members.map(member => publicMember(member, skins[member.id])));
}));

async function publicGroup(group:any){
  const ids:string[]=Array.isArray(group.memberIds)?group.memberIds.map(String):[];const members=(await Promise.all(ids.map(id=>memberRepo.getById(id)))).filter(Boolean);const skins=await momoRepo.getSkins(members.map((x:any)=>x.id));
  return {...group,members:members.map((member:any)=>publicMember(member,skins[member.id]))};
}

momoRouter.get("/groups",requireMember,asyncHandler(async(_req,res)=>{
  const groups=await momoRepo.groupsFor(String(res.locals.memberId));res.json(await Promise.all(groups.map(publicGroup)));
}));

momoRouter.post("/groups",requireMember,asyncHandler(async(req,res)=>{
  const ownerId=String(res.locals.memberId),name=String(req.body?.name||"").trim().slice(0,30);const requested:string[]=Array.isArray(req.body?.memberIds)?req.body.memberIds.map((value:unknown)=>String(value)):[];
  if(name.length<2){res.status(400).json({error:"小组名称至少 2 个字"});return;}const memberIds:string[]=Array.from(new Set<string>(requested.filter(id=>id&&id!==ownerId))).slice(0,49);
  const valid=(await Promise.all(memberIds.map(id=>memberRepo.getById(id)))).filter(Boolean).map((x:any)=>x.id);const group=await momoRepo.createGroup(ownerId,name,valid);res.status(201).json(await publicGroup(group));
}));

momoRouter.get("/groups/:id/messages",requireMember,asyncHandler(async(req,res)=>{
  const memberId=String(res.locals.memberId),group=await momoRepo.getGroup(req.params.id);if(!group||!group.memberIds.includes(memberId)){res.status(404).json({error:"小组不存在或你还未加入"});return;}res.json(await momoRepo.groupMessages(group.id));
}));

momoRouter.post("/groups/:id/messages",requireMember,asyncHandler(async(req,res)=>{
  const senderId=String(res.locals.memberId),group=await momoRepo.getGroup(req.params.id);if(!group||!group.memberIds.includes(senderId)){res.status(404).json({error:"小组不存在或你还未加入"});return;}
  const content=String(req.body?.content||"").trim();const attachments=Array.isArray(req.body?.attachments)?req.body.attachments.filter((x:any)=>x&&String(x.url||"").trim()).slice(0,MOMO_MAX_FILES).map((x:any)=>({name:String(x.name||"文件").slice(0,160),url:String(x.url),type:String(x.type||"application/octet-stream"),size:Number(x.size)||0})):[];
  if(!content&&!attachments.length){res.status(400).json({error:"消息至少要有文字或文件"});return;}if(content.length>1000){res.status(400).json({error:"消息最多 1000 个字"});return;}const sender=await memberRepo.getById(senderId);if(!sender){res.status(404).json({error:"账号不存在"});return;}
  const provided=String(req.body?.skinId||"").trim(),skinId=provided?safeSkin(provided):await momoRepo.getSkin(senderId);const message=await momoRepo.createGroupMessage(group,{senderId,senderNickname:sender.nickname,senderSkinId:skinId,content,attachments});res.status(201).json(message);
}));

// AI 社区：帖子、Skill 与 AI 应用均以云端数据为准，本地只保存用户主动下载的副本。
momoRouter.get("/community/posts",requireMember,asyncHandler(async(_req,res)=>{res.json(await momoRepo.communityPosts(String(res.locals.memberId)));}));
momoRouter.post("/community/posts",requireMember,asyncHandler(async(req,res)=>{const memberId=String(res.locals.memberId),member=await memberRepo.getById(memberId);if(!member){res.status(404).json({error:"账号不存在"});return;}const title=String(req.body?.title||"").trim(),body=String(req.body?.body||"").trim();if(!title||!body){res.status(400).json({error:"标题和内容不能为空"});return;}res.status(201).json(await momoRepo.createCommunityPost(memberId,member.nickname,{...req.body,title,body}));}));
momoRouter.post("/community/posts/:id/like",requireMember,asyncHandler(async(req,res)=>{const post=await momoRepo.toggleCommunityLike(String(res.locals.memberId),req.params.id);if(!post){res.status(404).json({error:"分享不存在"});return;}res.json(post);}));
momoRouter.get("/community/packages",requireMember,asyncHandler(async(req,res)=>{res.json(await momoRepo.communityPackages(String(req.query.kind||"")));}));
momoRouter.post("/community/packages",requireMember,asyncHandler(async(req,res)=>{const memberId=String(res.locals.memberId),member=await memberRepo.getById(memberId),kind=String(req.body?.kind||"");if(!member){res.status(404).json({error:"账号不存在"});return;}if(kind!=="skill"&&kind!=="app"){res.status(400).json({error:"共享类型无效"});return;}const file=req.body?.file||{},name=String(req.body?.name||"").trim(),ext=path.extname(String(file.name||"")).toLowerCase();if(!name||!String(file.url||"").trim()){res.status(400).json({error:"名称和文件不能为空"});return;}if(kind==="app"&&ext!==".exe"){res.status(400).json({error:"AI 应用分享仅支持 EXE"});return;}if(kind==="skill"&&!([".skill",".zip",".md",".txt",".json"].includes(ext))){res.status(400).json({error:"Skill 支持 .skill、.zip、.md、.txt 或 .json"});return;}res.status(201).json(await momoRepo.createCommunityPackage(memberId,member.nickname,{...req.body,kind,name,file:{name:String(file.name).slice(0,160),url:String(file.url),type:String(file.type||"application/octet-stream"),size:Number(file.size)||0}}));}));

// 换肤：部分网关/反向代理会拦截 PATCH，所以同时暴露 POST，客户端统一走 POST。
momoRouter.post("/profile", requireMember, asyncHandler(async (req, res) => {
  const skinId = safeSkin(req.body?.skinId);await momoRepo.setSkin(String(res.locals.memberId), skinId);res.json({ ok: true, skinId });
}));

momoRouter.patch("/profile", requireMember, asyncHandler(async (req, res) => {
  const skinId = safeSkin(req.body?.skinId);await momoRepo.setSkin(String(res.locals.memberId), skinId);res.json({ ok: true, skinId });
}));

momoRouter.post("/files", requireMember, runMomoUpload, asyncHandler(async (req, res) => {
  const files = (req.files as Express.Multer.File[]) || [];
  if (!files.length) { res.status(400).json({ error: "未收到文件（字段名应为 files）" });return; }
  const memberId = String(res.locals.memberId);
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const uploaded = [];
  for (const file of files) {
    const ext = path.extname(file.originalname).toLowerCase();
    const mime = file.mimetype || "application/octet-stream";
    const key = `momo/${memberId}/${ym}/${crypto.randomBytes(8).toString("hex")}${ext}`;
    const { url } = await saveFile(key, file.path, mime);
    try { fs.unlinkSync(file.path); } catch {}
    uploaded.push({ name: fixFilename(file.originalname), url, type: mime, size: file.size });
  }
  res.status(201).json({ files: uploaded });
}));

momoRouter.post("/messages", requireMember, asyncHandler(async (req, res) => {
  const senderId = String(res.locals.memberId), receiverId = String(req.body?.receiverId || ""), content = String(req.body?.content || "").trim();
  const attachments = Array.isArray(req.body?.attachments)
    ? req.body.attachments.filter((x: any) => x && String(x.url || "").trim()).slice(0, MOMO_MAX_FILES).map((x: any) => ({
        name: String(x.name || "文件").slice(0, 160),
        url: String(x.url),
        type: String(x.type || "application/octet-stream"),
        size: Number(x.size) || 0,
      }))
    : [];
  if (!receiverId || receiverId === senderId) { res.status(400).json({ error: "请选择其他联系人" });return; }
  if (!content && !attachments.length) { res.status(400).json({ error: "信件至少要有留言或文件" });return; }
  if (content.length > 1000) { res.status(400).json({ error: "留言最多 1000 个字" });return; }
  const [sender, receiver] = await Promise.all([memberRepo.getById(senderId), memberRepo.getById(receiverId)]);if (!sender || !receiver) { res.status(404).json({ error: "联系人不存在" });return; }
  // 发送时携带的 skinId 优先：即使换肤接口没及时同步，收件人也总能看到发送方当前的皮肤。
  const providedSkinId = String(req.body?.skinId || "").trim();
  const senderSkinId = providedSkinId ? safeSkin(providedSkinId) : await momoRepo.getSkin(senderId);
  if (providedSkinId) await momoRepo.setSkin(senderId, senderSkinId);
  const message = await momoRepo.createMessage({ senderId, receiverId, senderNickname: sender.nickname, receiverNickname: receiver.nickname, senderSkinId, content, attachments });res.status(201).json(message);
}));

momoRouter.get("/messages/inbox", requireMember, asyncHandler(async (req, res) => {
  let items = await momoRepo.inbox(String(res.locals.memberId));if (String(req.query.unread || "") === "1") items = items.filter(x => x.status !== "read");res.json(items.slice(-50));
}));

momoRouter.get("/messages/conversation/:peerId", requireMember, asyncHandler(async (req, res) => {
  res.json(await momoRepo.conversation(String(res.locals.memberId), req.params.peerId));
}));

momoRouter.post("/messages/:id/delivered", requireMember, asyncHandler(async (req, res) => {
  const message = await momoRepo.mark(String(res.locals.memberId), req.params.id, "delivered");if (!message) { res.status(404).json({ error: "来信不存在" });return; }res.json(message);
}));

momoRouter.post("/messages/:id/read", requireMember, asyncHandler(async (req, res) => {
  const message = await momoRepo.mark(String(res.locals.memberId), req.params.id, "read");if (!message) { res.status(404).json({ error: "来信不存在" });return; }res.json(message);
}));
