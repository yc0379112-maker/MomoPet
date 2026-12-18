# 做持营工作台（电商运营平台）源码

这是内嵌进「博道咪」EXE 的工作台源码快照，由 `scripts/build-all.cjs` 打包成 EXE 后嵌入桌宠。

## 目录

- `server.js`：工作台服务端入口
- `public/`：前端页面、样式与字体
- `lib/`：各业务模块（留存、推产品、拦截、异动、数据中心等）
- `scripts/`：构建与验收脚本
- `desktop/`：桌面壳入口
- `templates/`、`assets/`、`chiying/`、`firstbuy/`、`community/`：打包进 EXE 的静态资产

## 未包含的内容

- `settings.json`：运行时配置，含数据源密钥，按 `.gitignore` 排除；参考 `settings.example.json` 自行填写
- `data/`、`studio-data/`：业务数据与运行数据
- `node_modules/`：依赖，安装后由 `npm install` 还原

## 构建

`scripts/build-all.cjs` 默认按「本目录与 `桌面提醒` 同级」查找桌宠工程；放在本仓库的 `studio/` 子目录时，需要把 `PET_PROJECT` 指向仓库根目录，或把本目录复制到与 `桌面提醒` 同级的位置。

成品 EXE 见仓库根目录的 `博道咪.next-*.exe`（Git LFS）。
