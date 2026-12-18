# 二次开发约束

## 本地入口

按[快速开始](../README.md#rocket-快速开始5-步跑通-demo)启动 API 与 PostgreSQL 17，再在小程序目录执行 `npm run sync:tenant -- default`。微信开发者工具导入仓库根目录并构建 npm。

- 公共配置保存在 [default](../tenants/default/tenant.config.js)。`default` 使用游客 AppID、开发登录、租户 local 和 http://127.0.0.1:3100。
- 商户差异配置放在私有的 `tenants/<tenant>/tenant.config.js`。按[模板说明](../tenants/example/README.md)配置站点、身份模式和租户。服务端独立持有数据库连接、签名密钥和微信凭据。
- 仅目录名为 `local`、游客 AppID 且为 development 的组合生成离线体验。它使用独立快照，HTTP 故障时页面提示重试。API 模式的订单、地址、购物车均由后端维护。

## 从页面到数据库

1. 页面负责交互、输入、加载与重试，注册路由使用仓库根目录的 [app.template.json](../app.template.json)。主包业务放在 [services](../miniprogram/services/)，分包业务放在相应分包的 services 目录。
2. [platform.js](../miniprogram/services/platform.js) 提供公开客户端、登录会话、开发账号和页面间传值。公开商品及评论调用 `api`，受保护接口先取得 `await shop()`。切换身份清空内存数据，重新读取个人信息及权限。请求封装见 [API 客户端](../miniprogram/services/api/index.js)。
3. 在 [backend/src](../backend/src/) 修改控制器、DTO 和 Service。服务端从会话取身份和租户，管理接口要求店长权限。新增运营数据同步更新 [Prisma 模型](../backend/prisma/schema.prisma)、迁移及[模型说明](../DATA_MODELS.md)。首页和门店由 PostgreSQL 存储。开发样本放在 [data/demo](../data/demo/)，静态图片放在 [assets/mock](../miniprogram/assets/mock/)。
4. 根据影响运行[后端定向验证](../backend/README.md#配置与验证)。在小程序目录运行 `npm run service-boundary:check` 检查主包、分包、配置、安装清单及已构建依赖。Git 工作区运行 `npm run tenant-boundary:check`。源码压缩包可在命令后加 `--` 和相对仓库根目录的公开文件路径，按指定范围核对。

## 交易和图片

- 价格、库存、运费和可退款金额由服务端计算，数据库和 HTTP 使用整数分。结算用 `shipping()` 预览运费。直接购买只传 SKU、数量与单价，购物车结算另附对应行的 cartId。重试同一笔提交沿用 submissionId。
- [人工转账](./ARCHITECTURE.md#人工转账核款)订单绑定私有收款码快照，付款截图使用 transfer 专用权限。核对账户实际入账后才允许店长确认。人工单售后由商家线下处理。
- 无收款码时，开发环境以查单金额模拟支付，退出后可从待支付订单继续。发货前整单退款含运费，部分退款后按剩余数量履约。退回商品按每个 SKU 的可售数量回补。详见[售后与库存方案](./ARCHITECTURE.md#售后与库存方案-a)。
- 头像、商品与评价使用公开路径，保存前还原为相对路径。售后凭证只保存 key，详情使用鉴权接口读取，使用完释放图片内存。微信正式支付、退款、手机号、推广码和轨迹见[第五阶段计划](./plans/计划-20261217T062352-自建后端迁移.md)。

## 新增配置

在 default 和 example 中描述公开配置及差异，更新[字段校验](../miniprogram/scripts/validate-tenant-config.js)与[运行配置生成](../miniprogram/scripts/sync-tenant-static.js)，执行 `npm run tenant:check` 并重新同步。生成物包括根目录 project.config.json 与小程序内的 app.json、sitemap.json、config/runtime.js。新增服务端参数和启动方式记录在[后端说明](../backend/README.md)。
