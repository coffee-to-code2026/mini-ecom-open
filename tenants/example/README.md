# tenants/example —— 租户脚手架

这个目录是给二次开发者复制的**最小可用模板**。开源主仓只保留 `tenants/default`（公共默认值）与 `tenants/example`（脚手架），其他 `tenants/*` 都会被 `.gitignore` 忽略，不会进入版本控制。

## 本机开发与商户配置

本机联调可直接使用 default。在 [backend](../../backend/README.md) 启动 API 后，在 miniprogram 运行 `npm run sync:tenant -- default`。游客开发账号通过“我的 → 切换开发账号”切换。

商户在私有目录中创建 tenant.config.js，参考[当前示例](./tenant.config.js)填写差异。以 myshop 为例，在 miniprogram 运行以下命令。

```sh
npm run tenant:validate -- myshop
npm run sync:tenant -- myshop
```

在微信开发者工具导入仓库根目录，构建 npm 并重新编译。同步先校验合并后的配置，再生成项目与小程序运行文件。

| 字段 | 说明 |
| --- | --- |
| `api.origin` | API 根站点，包含协议、主机和可选端口，路径由客户端拼接 |
| `api.tenant` | 与后端 TENANT_ID 一致的租户标识 |
| `api.mode` | development 使用开发账号，wechat 使用 HTTPS 和微信登录 |
| `wechat.appId` | 商户填自己的 AppID，示例全零占位仅供模板验证 |
| `app.name` | 品牌名 |
| `logistics.companies` | 可选物流商及编码 |
| `afterService.returnAddress` | 展示给买家的退货地址 |

目录名 local 配合 touristappid 和 development 时生成离线快照。目录名 default 即使连接的租户叫 local 也通过 HTTP 访问 API。首页、门店、商品与交易使用后端数据库，微信密钥与签名密钥通过服务端环境变量提供。

## 安全提示

- `tenants/<your-brand>/` 目录已被 `.gitignore` 自动忽略，提交前用 `git status` 复核。
- husky pre-commit 钩子会拒绝任何 `tenants/<非 default/example>` 路径下的文件提交。
- 切勿把真实 envId / appId / 手机号 / 真实地址写到 `tenants/example/`。

## 可选：私有租户独立仓库

如果你长期维护多个客户，推荐把每个 `tenants/<brand>/` 单独做成 **私有 git 仓库**，再用 `git submodule` 或本地软链接的方式挂回主仓 `tenants/` 下。这样：

- 升级开源主干时不会冲突到私有目录
- 私有目录的提交历史与主仓物理隔离
- 给开源主仓提 PR 时永远不会带出客户数据

更详细的二次开发约束参见 [docs/SECONDARY_DEVELOPMENT.md](../../docs/SECONDARY_DEVELOPMENT.md)。
