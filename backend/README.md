# 本地商城后端

## Go 候选服务

使用 Go 1.25.5 或更高版本。先按下文准备 PostgreSQL 17 和原五次迁移。Go 直接读现有库，启动时检查 22 张表。运行时只需二进制、示例图片、上传卷和环境配置。开发默认监听 127.0.0.1:3102，切换到小程序现有入口时指定 PORT=3100。原服务和 Go 需先停后启，避免重复巡检。

从仓库根目录启动本机开发版。示例使用项目专用 Unix socket，路径中出现空格时需对连接地址中的路径做 URL 编码。

```sh
ECOM_SOCKET="$PWD/.local/project-resources/dev"
cd backend/go
env -u GOROOT go build -o ../dist/mini-ecom-go .
export NODE_ENV=development
export DATABASE_URL="postgresql://mini_ecom@localhost:55432/mini_ecom_dev?host=$ECOM_SOCKET"
../dist/mini-ecom-go
```

本机开发库连接的 host 参数必须为规范化绝对路径。可用上一级仓库根目录的实际路径作为前缀。开发默认使用项目的上传目录和 miniprogram/assets/mock，开发会话在重启后重新登录。Go 额外校验 MOCK_DIR 为包含 PNG 的绝对目录。生产数据库默认 public，另允许架构文档列出的隔离 schema，拒绝 options、search_path、重复或大小写变体的 schema 参数。配置在启动时读取，端口范围 1 至 65535，运费和免邮门槛分别默认 1000 和 9900 分，范围 0 至 2147483647。微信换码超时 8 秒，单张图片最多 5 MiB。

隔离联调使用 mini_ecom_test 临时 schema 和临时上传目录。测试会启动原 NestJS 作为对照，需先按下文准备后端依赖、Prisma Client 和 dist。更新原服务代码后在项目根目录依次执行以下命令。

```sh
npm --prefix backend run generate
npm --prefix backend run build
npm --prefix backend run local -- test:go
```

### 部署切换与回退

1. 在 backend/go 运行 `env -u GOROOT CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -o ../dist/mini-ecom-go-linux .`。目标是 Linux amd64。容器可使用包含 CA 证书的 Debian 运行镜像，复制二进制并设为入口，使用原上传卷所有者 1000:1000 运行。将示例图片目录只读挂载到 /app/miniprogram/assets/mock，设置 MOCK_DIR 为此路径。
2. 复用原生产环境的 DATABASE_URL、TENANT_ID、JWT_SECRET、微信配置、运费和 UPLOAD_DIR=/app/uploads 读写卷，保留 transfer.png。设置 NODE_ENV=production、HOST=0.0.0.0、PORT=3100，沿用原容器网络和反向代理。确认五次迁移已应用。现有 Compose 的开发配置用于下文的 NestJS 服务。
3. 先停旧 API，确认退出后启动单个 Go 实例。检查 GET /api/v1/goods 返回 200 和 X-Mock-Assets-Version，核对 /docs-json 的 73 个生产操作、历史订单及上传文件。启动或检查失败时先停 Go，再用原环境、数据卷和镜像启动旧 API，重复上述检查。

### 原 NestJS 服务

NestJS 通过 Prisma 访问 PostgreSQL 17。服务支持商品目录、登录、资料、地址、购物车、商家维护、图片上传、分销申请与审核、提交订单、人工转账核款、模拟支付、履约、售后退款、评价和经营报表。本地示例使用 [8 份公开数据](../data/demo/) 和 [18 张 PNG](../miniprogram/assets/mock/)。小程序默认访问本机 API，用户可按[快速开始](../README.md#rocket-快速开始5-步跑通-demo)切换买家与店长。

启动后打开 [Swagger](http://127.0.0.1:3100/docs) 试用接口，或直接查看[商品列表](http://127.0.0.1:3100/api/v1/goods)和[冷萃详情](http://127.0.0.1:3100/api/v1/goods/mock-spu-coldbrew)。OpenAPI 文档位于 `/docs-json`。

## 本机启动

以下命令从项目根目录进入 `backend/`，使用 Node.js 24、npm 和 PostgreSQL 17 命令行工具。已经初始化且数据库运行中时，只需执行前两行。

```sh
cd backend
npm run local
```

### 从已有版本升级

在 `backend/` 下停止旧 API，确认项目数据库已启动，再执行以下命令。迁移按版本增加用户、地址、购物车、评论用户关联、订单和订单行、支付、售后、退款、通知、评价评分与图片归属，分销字段随用户记录保存。已有的演示记录可以直接沿用。

```sh
npm ci
npm run generate
npm run build
npm run local -- migrate
npm run local
```

### 首次准备

已有开发库可跳过本节。新环境中，从 `backend/` 执行下列命令。各步成功后再继续。专用数据库目录仅供本机当前用户使用，实例仅监听其中的 Unix socket。已有 `pgdata` 时直接按下节启动。

```sh
npm ci
npm run generate
npm run build
ECOM_PG="$PWD/../.local/project-resources/dev"
mkdir -p -m 700 "$ECOM_PG"
initdb -D "$ECOM_PG/pgdata" -U mini_ecom -E UTF8 --locale=C --auth-local=trust --auth-host=reject
pg_ctl -D "$ECOM_PG/pgdata" -l "$ECOM_PG/postgres.log" -o "-k '$ECOM_PG' -p 55432 -c listen_addresses=''" -w start
createdb -h "$ECOM_PG" -p 55432 -U mini_ecom mini_ecom_dev
createdb -h "$ECOM_PG" -p 55432 -U mini_ecom mini_ecom_test
npm run local -- migrate
npm run local -- seed
npm run local
```

`migrate` 应用[版本化迁移](prisma/migrations/)，`seed` 单独导入 28 条演示记录。重跑按记录 ID 补缺，保留已编辑的数据。导入报错时核对提示中的文件、记录位置和对应图片或引用，修正后重跑。API 启动后每分钟检查待支付和待收货订单。

### 重启与停止

在 `backend/` 内确认项目实例状态。若显示 `no server running`，执行 `start` 那一行，再执行 `npm run local`。改动 TypeScript 后运行 `npm run build` 并重启 API。模型变动后还要生成客户端并应用对应迁移。

```sh
ECOM_PG="$PWD/../.local/project-resources/dev"
pg_ctl -D "$ECOM_PG/pgdata" status
pg_ctl -D "$ECOM_PG/pgdata" -l "$ECOM_PG/postgres.log" -o "-k '$ECOM_PG' -p 55432 -c listen_addresses=''" -w start
```

前台 API 用 Ctrl+C 停止。确认已退出使用该实例的进程后，可运行 `pg_ctl -D "$ECOM_PG/pgdata" -m fast -w stop` 停止项目实例。再次启动后商品和评论仍在数据库中。

## 试用买家与店长接口

1. 在 [Swagger](http://127.0.0.1:3100/docs) 打开 `POST /api/v1/auth/dev-login`，点 **Try it out**，提交 `{"account":"buyer-a"}`。另外两个开发账号为 `buyer-b` 和 `manager`，首次登录时创建。复制响应中的 `accessToken` 到页面顶部的 **Authorize**。只粘贴令牌值。
2. 用 `POST /api/v1/cart` 提交 `{"skuId":"MOCK-SKU-CB-2","quantity":1}`。用 `GET /api/v1/cart` 查看数量、价格和库存。切换为第二个买家并重新授权，可查看另一份购物车。
3. 用 `manager` 登录并重新授权。访问 `GET /api/v1/admin/stock`，再用 `POST /api/v1/admin/stock/MOCK-SKU-CB-2` 提交 `{"amount":1}`。重新读取[冷萃详情](http://127.0.0.1:3100/api/v1/goods/mock-spu-coldbrew)即可看到变化。操作会写入本机开发库。

### 提交一笔自提订单

下单成功会扣减本机库存。用 `npm run local -- test:trade` 可在隔离测试库中跑完交易流程并清理测试数据。

用买家身份在 [Swagger](http://127.0.0.1:3100/docs) 的 `POST /api/v1/orders` 提交以下示例，提货电话为测试值。

```json
{
  "submissionId": "local-pickup-001",
  "deliveryType": 2,
  "storeId": "demo-store-0",
  "pickupName": "买家甲",
  "pickupPhone": "11111111111",
  "items": [{ "skuId": "MOCK-SKU-CB-2", "quantity": 1, "priceCents": 2990 }]
}
```

开发样本自提应付 2990 分。重复相同提交可取回同一订单。改为快递时使用新 submissionId、deliveryType 1 和本人 addressId，去掉自提三字段，默认应付 3990 分。从购物车结算时给商品行增加对应的 cartId，数量须与购物车一致。买家从 `GET /orders` 查看，店长用 `GET /admin/orders?status=PENDING_PAYMENT` 查待付订单。下文接口均带 `/api/v1` 前缀。

验证分销时先由买家乙调用 `POST /distribution/apply`，店长在 `GET /admin/distributors` 找到其用户 id 和 applicationId，向 `POST /admin/distributors/{id}/review` 提交 applicationId 和 `status=APPROVED`。买家甲在 `PUT /distribution/referrer` 传买家乙的用户 ID 作为 referrerId。此后买家甲的新单在店长详情中显示当时的推荐人。开发环境可按 ID 指定来源，正式微信推广码按迁移方案第五阶段接入。

### 固定收款码与人工核款

按[升级步骤](#从已有版本升级)执行迁移、生成客户端并重启后端。将固定收款码保存为后端 `UPLOAD_DIR` 根目录的 `transfer.png`（PNG，最大 5 MiB）。`npm run local` 使用仓库下的 `.local/project-resources/dev/uploads/transfer.png`。独立验收实例使用自身的上传目录。开发登录允许切换店长，验收时仅使用测试码和测试图片。

- 在同一目录准备完整的新文件，再用重命名原子替换。新订单自动使用新码。旧订单使用下单时保存的版本。移走文件后开发环境新单恢复模拟支付，正式环境缺码时暂停新单创建并提示买家。收款码和截图仅通过登录接口读取，避免提交到仓库。
- 买家下单后在订单详情核对应付和收款方，复制订单号作为备注，付款后在一小时内选择一张截图并提交。待核款期间保留库存。已转账但未及时提交时请联系商家核实，避免重复付款。
- 店长打开「商家工作台 → 订单管理 → 待核款」，查看付款截图并核对实际入账。足额到账后点「确认到账」，订单进入待发货或待提货。仅在确认未收到款时选择「未到账关单」释放库存。金额不符、延迟到账和转账售后请联系对方核实。接口和状态见[人工转账核款](../docs/ARCHITECTURE.md#人工转账核款)。

### 模拟支付、履约与退款

以下接口以 `/api/v1` 为前缀。用上一节结果中的 orderId 替换路径里的 :id。开发和测试环境使用模拟资金，金额取自本地订单，模拟结果进入支付、退款及通知记录。

1. 买家请求 `POST /orders/:id/mock-pay`，提交 `{"confirm":true}`。传 false 可保留待支付订单。超时或结果不明确时先请求 `GET /orders/:id/payment`，核对 consistent、实付与订单状态。待支付时可用 `POST /orders/:id/cancel` 主动取消。
2. 切换店长。自提订单用 `POST /admin/orders/:id/pickup` 提交 `{}`。快递订单用 `POST /admin/orders/:id/ship` 提交 `{"companyCode":"SF","companyName":"顺丰","logisticsNo":"local001"}`。部分取消后按 goodsList 每行的 fulfillQuantity 发货。
3. 切回买家。用 `POST /orders/:id/confirm` 提交 `{}` 确认收货。对示例单用 `POST /orders/:id/comments` 提交 `{"items":[{"skuId":"MOCK-SKU-CB-2","commentScore":5,"commentContent":"好喝"}]}`。每单一次，须覆盖仍有履约数量的所有规格。
4. 要验证发货前退款，另下一笔订单并支付。买家向 `POST /after-sales` 传 `{"orderId":"填入新订单ID","type":20,"reason":"取消购买","items":[{"skuId":"MOCK-SKU-CB-2","quantity":1}]}`。店长以返回的**售后 id** 调用 `POST /admin/after-sales/:id/review` 传 `{"approve":true}`，再用 `POST /admin/after-sales/:id/mock-refund` 传 `{}`。整单取消含运费，部分取消保留运费。模拟失败传 `{"result":"FAILED"}`，重试成功后再补库存。
5. 已发货退货退款使用 type 10。审核通过后买家填寄回物流，店长确认每个规格可再次销售的数量。退款成功后按确认数量入库。店长可从 `GET /admin/reports/overview` 查看按北京时间汇总的有效交易销售额、退款和净额。详细字段及状态见[交易规则](../docs/ARCHITECTURE.md#支付与履约)。

API 运行期间每分钟检查一次，待支付超过 1 小时自动关单、发货或确认提货超过 10 天自动收货。处理中售后暂停收货。超过库存上限等单笔错误会记录订单 ID，下次巡检再次处理。

### 在小程序 Service 中调用

页面 Service 通过[平台入口](../miniprogram/services/platform.js)复用会话。以下示例展示客户端直接调用方式，路径相对小程序根目录。`login()` 省略账号时使用 `wx.login`。客户端依赖微信网络 API，Node 定向测试通过注入同名方法驱动真实 HTTP 请求。[基础接口](../docs/ARCHITECTURE.md#接口与数据)和[交易接口](../docs/ARCHITECTURE.md#交易接口)列出客户端方法与约束。

```js
const { createClient } = require('./services/api/index');
const shop = createClient({ origin: 'http://127.0.0.1:3100', tenant: 'local' });

async function loadCart() {
  await shop.login('buyer-a');
  return shop.cart();
}

async function changeAvatar(filePath) {
  const { url } = await shop.upload('avatar', filePath);
  const profile = await shop.updateProfile({ avatarUrl: url });
  return shop.imageUrl(profile.avatarUrl);
}
```

默认 API 客户端仅在内存中保留登录态。微信小程序按站点、租户和 AppID 记住登录 30 天，活跃时顺延。Go 微信凭证有效期 2 小时，兼容旧版 1 小时凭证。进入前台或访问受保护接口时，剩余 5 分钟内自动换码。主动退出后再次打开需手动登录。切换身份调用 `shop.login('buyer-b')`，切换商户调用 `shop.switchTenant(origin, tenant)` 后重新登录。`shop.logout()` 清空会话。401 仅重试读取，409 自动刷新并可通过 `onConflict(error, latest)` 接收最新数据。修改商品先用 `product(id)` 取出详情，去掉只读 `id` 并保留 `updatedAt`，再调用 `updateGoods(id, body)`。同一 SKU 的变更保留原有业务码。

头像、商品和评价图使用公开路径 `url`，图片显示调用 `shop.imageUrl(url)`，预览用 `shop.preview(url)`。售后图片通过 `shop.upload('evidence', filePath)` 上传，申请时传 `images: [key]`，本人和店长用 `shop.evidence(key)` 读取 MIME 类型和 Base64 数据。上传或保存失败时保留原图。上传文件存放在项目的 `.local/project-resources/dev/uploads/`，首次上传时创建。开发进程重启后需重新登录。

## 使用 Docker Compose

在 `backend/` 目录按 [.env.example](.env.example) 设置环境变量 `ECOM_DB_PASSWORD`，可通过私有 `.env` 提供仅含字母、数字的随机值。首次建卷后沿用同一个值。Compose 使用独立数据卷，API 默认占用本机 3100 端口。首次启动按顺序执行以下命令。

```sh
docker compose build api
docker compose up -d --wait db
docker compose run --rm api npm run migrate
docker compose run --rm api npm run seed
docker compose up -d api
```

以后使用 `docker compose up -d` 和 `docker compose stop`。数据库和上传图片分别写入 `pgdata` 与 `uploads` 命名卷。仓库根目录作为构建上下文，[构建白名单](Dockerfile.dockerignore)选入后端源码、依赖清单、Prisma、演示数据及图片。

## 配置与验证

- `npm run local -- test:pages` 需要完成后端构建并安装小程序依赖。它在隔离 schema 和临时上传目录运行 API，通过 HTTP 驱动真实页面方法和 Service，替代微信宿主与 UI 反馈。另验离线下单、账号切换、提交重试、部分退款、寄回验收和重启恢复。
- `GET /api/v1/orders/shipping` 需要登录，返回 `shippingFeeCents` 和 `freeShippingThresholdCents`。结算显示运费预览，支付以服务端查单为准。

- `npm run local -- test:trade` 需先生成并构建，使用临时 PostgreSQL schema、临时上传目录及本地 HTTP 服务验证支付、退款回补、定时关单和收货、评价、凭证权限与报表。正式进程的接口清单也在测试中检查。

- 运行 API 时通过进程环境设置 `SHIPPING_FEE_CENTS`（默认运费 1000）和 `FREE_SHIPPING_THRESHOLD_CENTS`（默认免邮门槛 9900）。取值为 0 至 2147483647 的整数分，启动时读取。Docker Compose 从环境或其 `.env` 读取同名变量。商品总价达到门槛或自提时免运费。
- `npm run local -- test:orders` 在生成客户端和构建后运行，验证分销审核、推荐来源、交易归属、金额、快照、并发末件、重复提交、回滚和重启。

- `npm run local` 指定开发环境、专用连接、`local` 租户和 `127.0.0.1`。`PORT` 默认 3100，允许 1 至 65535。开发和测试身份只在 `NODE_ENV=development` 或 `test` 且数据库符合专用连接约定时提供。
- 直接运行 `npm start` 从进程环境读取 `DATABASE_URL`，`HOST` 默认本机回环地址。正式进程需配置 `TENANT_ID`、至少 32 字节的随机 `JWT_SECRET` 和独占的绝对目录 `UPLOAD_DIR`。每个租户单独使用数据库、签名密钥及文件目录。微信换码需要服务端 `WECHAT_APP_ID` 与 `WECHAT_APP_SECRET`。测试以受控响应验证微信换码流程。
- `npm run test:client` 验证请求重试、账号切换、冲突刷新与图片预览。`npm run local -- test:shop` 使用真实 PostgreSQL 测试库的独立 schema、临时上传目录及 HTTP 服务验证登录、地址、加购、店长写入、权限与图片持久化，需先完成生成和构建。
- `npm run test:contract` 单独验证[消费端字段映射](../docs/ARCHITECTURE.md)，无需数据库。`npm run local -- test:catalog` 需先编译、启动专用实例并创建测试库，在随机 schema 中应用迁移并启动临时 HTTP 服务，结束时清理本次数据。测试包括并发初始化、回滚、分页、库存、价格、评论和门店。
- `GET /api/v1/goods` 支持 `categoryId`、`keyword`、`minPriceCents`、`maxPriceCents`、`sort`（`updated`、`priceAsc`、`priceDesc`）。首页按推荐顺序查询时传 `ids`，例如 [两件推荐商品](http://127.0.0.1:3100/api/v1/goods?ids=mock-spu-coldbrew,mock-spu-beans)。评论筛选使用 `queryType`（`all`、`good`、`middle`、`bad`、`image`）。
- 初次导入后，首页包含 2 个轮播、3 个推荐分组，商品列表共 4 款。冷萃默认规格返回 `priceCents=2990`，页面适配为 29.90 元。接口图片路径相对于站点根目录，如[冷萃主图](http://127.0.0.1:3100/assets/mock/goods-coldbrew.png)。
