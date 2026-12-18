# 故障排查 TROUBLESHOOTING

## 启动 / 编译

### `Error: Cannot find module 'xxx'`（小程序内）

- 没跑 `npm run sync:tenant -- <brand>`，导致 `config/runtime.js` 缺失。
- 微信开发者工具未"构建 npm"。打开开发者工具 → 工具 → 构建 npm。

### 微信开发者工具白屏 / `app.json` 找不到 `pages`

- 在仓库根目录的 [app.template.json](../app.template.json) 中修改页面配置。`sync:tenant` 会生成 `miniprogram/app.json`，该文件由 Git 忽略。
- 复跑：`cd miniprogram && npm run sync:tenant -- <brand>`。

### 真机预览样式异常 / 图片加载不出

- 本机开发构建访问 http://127.0.0.1:3100。真机使用可达的 API 站点，商户检查 HTTPS 和小程序后台合法域名。核对项目私有设置中的域名校验是否覆盖生成配置。
- 先打开[示例图片](http://127.0.0.1:3100/assets/mock/goods-coldbrew.png)。公开图片使用站点根路径，售后图片需登录后通过受保护接口读取。

### `IDE service port disabled`

开发者工具的 CLI 需要“设置 → 安全设置 → 服务端口”。手动编译可在工具内导入仓库根目录，执行“工具 → 构建 npm”。

## 登录与接口

- `NETWORK_ERROR` 时检查[本机 API](http://127.0.0.1:3100/docs)、数据库进程与生成的 `api.origin`。恢复服务后重新操作。若页面显示“离线体验”，重新同步 default 并编译。
- `IDENTITY_MISMATCH` 时对照客户端 `api.tenant` 和服务端 `TENANT_ID`。开发配置默认均为 local。401 会更新会话，写入失败后请核对最新状态再操作。
- 管理端返回 403 时确认在“我的 → 切换开发账号”选择了 manager。409 时按服务端提示刷新商品、库存或订单。
- 商品列表为空时检查[商品接口](http://127.0.0.1:3100/api/v1/goods)、上架状态和库存。新开发库按[首次准备](../backend/README.md#首次准备)迁移和导入演示数据。

## 订单与支付

开发账号使用模拟支付。若取消或网络中断，先查询订单。待支付订单可重新付款，已付订单可申请售后。API 运行期间每分钟巡检一次，待支付严格超过 1 小时自动关单，待收货严格超过 10 天自动收货，售后处理中暂停收货。

## CI / 提交

### `npm run check` 在本机过，CI 失败

- Node 版本不一致。小程序 CI 使用 Node 18，后端本机开发使用 Node 24。
- 没提交 `package-lock.json`。

### husky 拒绝提交：`检测到租户私有目录被加入提交`

- 你正在尝试把 `tenants/<非 default/example>/` 文件入库，**这是设计上禁止的**。
- 真要提交：把这些文件移到独立私有仓库；只通过本地路径或 submodule 引入。详见 [tenants/example/README.md](../tenants/example/README.md)。

### `git commit` 报 commitlint

- 提交信息须符合 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)：`type(scope): subject`。
- 推荐用 `npx cz` 交互式生成。

## 二次开发

### 改了主色但页面没变

- 你改的是页面 wxss 里的硬编码色？应改 `tenant.config.js` 的 `theme` → 跑 `sync:tenant`。
- 所有页面 wxss 已迁移到 token。如发现有遗漏的硬编码色，欢迎提 PR（`npm run style:check` 会守住一部分历史色板）。

### 我加了页面但 sitemap 不收录

- 修改仓库根目录的 [sitemap.template.json](../sitemap.template.json)，再到 `miniprogram/` 执行 `npm run sync:tenant -- <租户目录名>`。

## 还是没解决？

带上：

- 微信开发者工具基础库版本
- Node 版本
- 复现步骤
- 控制台 / 云函数日志截图

去 [GitHub Issues](https://github.com/menlong999/mini-ecom-open/issues) 报。
