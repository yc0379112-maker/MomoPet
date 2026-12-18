# 博道咪

博道咪是一个原生 Windows 桌面提醒与 AI 办公桌宠。小猫负责轻量陪伴和快捷入口，工作簿、中转袋、盯盘、AI 对话与图片、合规审核等功能集中在独立工作界面中。

项目使用 C# / WPF 构建，不依赖 Electron、浏览器内核或数据库。任务与本地设置默认保存在 `%LOCALAPPDATA%\MomoPet`，不会随源码提交。

## 主要功能

- 桌宠：拖动、贴边、自动行走、提醒反馈、悬停快捷气泡和多套可切换皮肤
- 工作簿：记录事项、设置提醒、完成和整理任务
- 中转袋：暂存文本、图片和文件，支持预览、筛选、搜索及再次拖出
- AI 工作台：对话、联网搜索、图片生成与编辑；可保存多个服务来源并按任务切换
- AI 社区：发布实践分享、浏览动态、加入主题小组和收藏内容
- 博道咪邮局：复用博知汇账号；支持好友小猫叼信、已读回执，以及创建真实云端小组并邀请联系人聊天
- 邮局输入：Enter 换行、Ctrl+Enter 发送；文件、文件夹支持粘贴或拖入，已打开的文档通过临时副本上传最近保存的内容
- AI 应用：独立的应用广场与本地应用管理，可关联并从桌宠直接运行应用
- 资源中心：统一整理、检索和收藏 Skill 与图片、文档、模板等素材
- 合规审核：本地规则初筛、模型语境复核、人工确认、原文定位与报告导出
- 办公辅助：OCR、快速入口和本地桥接能力

## 运行

发布版用户只需下载并双击 `博道咪-发布版.exe`。原有 `MomoPet.exe` 仅作为历史兼容文件保留。便携发布版无需安装 .NET SDK、Node.js、Python、Electron、浏览器内核或数据库，也无需复制素材文件夹。

启动先进入博道咪客户端欢迎页，使用原有桌宠 / 博知汇账号密码登录后才显示小猫并启动各模块。勾选“保持登录状态”后，下次可确认进入；客户端仍会向云端验证会话，密码不会保存到本机。退出桌宠账号会收起小猫与工作窗口，返回登录页。

需要桌面入口时运行 `powershell -ExecutionPolicy Bypass -File .\tools\create-client-shortcut.ps1`，会为发布版创建带专属猫咪图标的“博道咪”桌面快捷方式。

首次运行时，单文件程序会自动把内置的 OCR 助手、便携 Node、AI 桥接脚本、合规规则和 Skill 运行文件释放到 `%LOCALAPPDATA%\MomoPet\app`。社区与博道咪邮局使用内置云端地址；需要第三方付费模型或 Wind 授权的联网能力仍须使用相应账号或个人授权，程序不会把开发者的私人密钥写进公开 EXE。

## 从源码构建

要求：

- Windows 10/11 64 位
- .NET Framework 4.x
- Windows 10/11 SDK（用于本地 OCR）

在 Windows PowerShell 中运行：

```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1
```

为避免覆盖正在运行的程序，构建脚本会生成带时间戳的 `博道咪.next-*.exe`。生成文件不会提交到 Git；需要分发时请把它作为 GitHub Release 附件发布。

登录界面与会话回归检查（使用独立测试目录和本机模拟服务，不创建真实账号）：

```powershell
powershell -STA -ExecutionPolicy Bypass -File .\tools\test-client-login.ps1 -Exe .\博道咪.next-XXXX.exe
powershell -STA -ExecutionPolicy Bypass -File .\tools\test-client-session.ps1 -Exe .\博道咪.next-XXXX.exe
```

## 目录

```text
src/                         WPF 主程序源码
assets/normalized/           当前正式使用的桌宠动作与皮肤资源
wind_bridge/                 AI 与数据服务桥接脚本
cloud/cafe-server-patch/     博知汇阿里云来信服务增量补丁
tools/                       皮肤资源检查和维护工具
compliance-rules.txt         本地合规规则
build.ps1                    单文件构建入口
```

## 隐私与密钥

第三方 API Key 由用户按需在应用设置中保存，并使用 Windows 用户级加密保护。公开 EXE 不内置开发者私人密钥；构建过程也会排除 Skill 请求缓存、更新状态与开发目录。请勿把真实密钥、内部地址、客户资料或本机数据提交到 Issue、Pull Request 或源码。

## 参与贡献

欢迎通过 Issue 反馈问题，通过 Pull Request 一起改进。具体要求见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

代码以 [MIT License](LICENSE) 开源。第三方模型、接口、金融数据和用户自行导入的素材仍受各自条款约束。
