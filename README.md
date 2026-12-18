# 极简电商小程序

微信原生小程序通过 HTTP 访问 NestJS 后端，Prisma 连接 PostgreSQL 17。默认构建面向本地二次开发，使用游客 AppID、开发账号、模拟支付与退款。商品、库存、用户和订单保存在本机数据库。

- 想最快跑起来 → 跳到 [快速开始](#rocket-快速开始5-步跑通-demo)
- 想了解功能边界 → 跳到 [完整功能](#sparkles-完整功能)
- 想看技术实现 → 跳到 [技术实现](#building_construction-技术实现)
- 想商业合作 → 跳到 [商业服务](#handshake-商业服务部署--二开--运维)

## :books: 文档导航

- [本地后端初始化、升级与重启](./backend/README.md)
- [架构说明](./docs/ARCHITECTURE.md) · [设计系统](./docs/DESIGN_SYSTEM.md) · [二次开发约束](./docs/SECONDARY_DEVELOPMENT.md)
- [文档索引](./docs/README.md) · [FAQ](./docs/FAQ.md) · [TROUBLESHOOTING](./docs/TROUBLESHOOTING.md)
- [贡献指南](./CONTRIBUTING.md) · [安全策略](./SECURITY.md) · [行为准则](./CODE_OF_CONDUCT.md) · [更新日志](./CHANGELOG.md)

## :rocket: 快速开始（5 步跑通 Demo）

1. 准备 Node.js 24、npm、PostgreSQL 17 和微信开发者工具。新装按[首次准备](./backend/README.md#首次准备)创建项目专用数据库并导入 [8 份演示数据](./data/demo/)。已初始化时直接按[重启与停止](./backend/README.md#重启与停止)启动数据库，在 `backend/` 执行 `npm run local`。
2. 打开 [Swagger](http://127.0.0.1:3100/docs) 和[商品列表](http://127.0.0.1:3100/api/v1/goods)，确认服务可访问。保留 API 进程，在另一个终端从项目根目录执行以下命令。

   ```sh
   cd miniprogram
   npm ci
   npm run sync:tenant -- default
   ```

3. 在微信开发者工具导入**仓库根目录**，选择“工具 → 构建 npm”，然后编译。默认访问本机 http://127.0.0.1:3100，使用游客模式和开发身份。真机需要能访问的 API 站点，回环地址只用于本机调试。
4. 以默认买家 `buyer-a` 搜索“冷萃”，选双瓶装，加入购物车。到“我的”新增收货地址，或在结算页选自提门店并填提货人。确认模拟支付后可在订单中查看状态。退出支付可从待支付订单继续。
5. 在“我的 → 切换开发账号”选择店长 `manager`，进入“商家工作台 (管理员)”发货、确认提货或审核售后。切回原买家收货、评价。另一个买家 `buyer-b` 拥有独立的购物车、地址及订单。手动操作写入开发库，自动化联调用[隔离测试入口](./backend/README.md#配置与验证)。

### 离线体验

如果 `tenants/local/` 已有游客配置，进入 `miniprogram/` 执行 `npm run sync:tenant -- local` 并重新编译。新检出时若该目录缺失，新建 `tenants/local/tenant.config.js`，写入 `module.exports = { wechat: { appId: 'touristappid' } };` 即可继承公共配置。离线版使用独立本地快照。恢复 HTTP 版执行 `npm run sync:tenant -- default` 并重新编译。

## :handshake: 商业服务（部署 / 二开 / 运维）

本项目采用 MIT 协议开源，**代码本身永久免费**，欢迎自行 fork 部署。

如果你是商家或团队，**没有研发能力或不想自己折腾**，需要以下任一服务，欢迎联系作者：

- **整套部署**：CloudBase 环境开通、小程序后台配置、云函数发布、域名/支付/物流接入，交付一个可直接上线运营的小程序
- **品牌定制**：按你的品牌色 / Logo / 文案 / 业务流程定制，租户级 overlay 不污染主干
- **二开外包**：在内核上扩展专属页面、云函数、对接自有 ERP / CRM / 第三方接口
- **长期运维**：版本升级、故障响应、数据备份、性能优化

**联系方式**：微信 `adroplv`，添加时**请注明「开源电商 + 来意（如：部署 / 二开 / 咨询）」**，否则可能不予通过。

<!-- 把二维码图片放到 docs/assets/wechat-qr.jpg 后即可显示；未放置时下面这行会显示破图，可以先注释掉。 -->
<p>
  <img src="./docs/assets/wechat-qr.jpg" alt="作者微信二维码" width="200" />
</p>

> 提 GitHub Issue 仅处理 bug 与功能讨论；商业合作请走微信。

## :sparkles: 完整功能

前台用户能力：

- **商品展示**：首页 banner + 多 tab 推荐位、一级 / 二级分类网格、商品详情（轮播图、规格弹层、详情图、评论摘要）
- **购物车 & 下单**：加购、规格选择、数量调整、结算页、地址选择、运费 / 应付金额服务端重算
- **支付与核款** 支持[固定收款码与人工核款](./backend/README.md#固定收款码与人工核款)。开发环境无收款码时按订单应付额模拟支付。
- **订单流转**：待付款 → 待发货 → 待收货 → 已完成；支持取消、删除、确认收货、超时自动收货
- **售后**：单订单一条售后记录、可勾选多 SKU、申请 / 审核金额分别记录、模拟退款、退货物流回填、逐 SKU 验收和库存回补
- **门店自提**：商品支持 `deliveryType=2`、自提门店配置、管理员确认提货
- **物流** 显示承运商与运单号。实际轨迹、推广码、手机号、微信支付与退款在第五阶段联调
- **个人中心**：地址管理、订单列表 / 详情、售后列表 / 详情、个人资料

管理端能力（在「个人中心 → 商家工作台 (管理员)」入口下）：

- 商品管理（SPU / SKU / 规格 / 分类）
- 订单管理（物流发货、自提确认）
- 售后管理（同意 / 拒绝、改金额、退款、收货标记）
- 库存补货、首页配置、分销审核及经营报表

工程与治理能力：

- 多租户 overlay：`tenants/default`、`tenants/example` 与 `sync:tenant` 脚本支持品牌差异化配置
- 边界检查脚本：`service-boundary:check`、tenant / style 检查
- husky pre-commit：拒绝私有租户文件入库、ESLint 校验
- 开源治理：Issue / PR 模板、`Quality Gate` workflow、Release workflow、CHANGELOG

## :building_construction: 技术实现

- **小程序**　[页面](./miniprogram/pages/)负责交互与展示。主包和分包 Service 通过[平台入口](./miniprogram/services/platform.js)复用客户端、身份和图片地址转换。
- **后端**　[NestJS](./backend/src/)按 `/api/v1` 提供接口，使用 Prisma 事务更新商品、订单、库存和资金记录。
- **权限**　公开目录支持匿名读取。用户资料、地址、购物车、交易和售后根据已验证的会话确定归属，管理接口要求 `admin` 角色。图片按用途上传，售后凭证仅供本人和店长查看。
- **检查**　在 `miniprogram/` 生成配置后运行 `npm run service-boundary:check`。Git 工作区另用 `npm run tenant-boundary:check` 核对跟踪文件。见[二次开发约束](./docs/SECONDARY_DEVELOPMENT.md)。

## :brain: AI 协同与 Vibe Coding

本项目深度实践 **Vibe Coding**（氛围编程）：通过 AI 代理高度自动化地完成系统构建、实现与质量治理。

### 1. 强大的 MCP 扩展 (Model Context Protocol)

以下为原项目采用的 MCP 扩展，当前本地开发流程见上方快速开始。

- **CloudBase MCP**：允许 AI 直接管理云数据库（SQL/NoSQL）、部署云函数、管理云存储及配置安全规则。
- **TDesign MCP**：由 TDesign 团队提供，AI 可以直接获取最精准的 UI 组件文档、变更日志及 DOM 结构，确保 UI 实现的严丝合缝。

### 2. 智能化技能体系 (Skills & Rules)

为了保证 AI 输出的代码符合高标准的工业级要求，我们定义了严密的规则体系：

- **标准 Skills**：集成了 `miniprogram-development`、`cloud-functions` 和 `ui-design` 等 20+ 项专业技能，涵盖了从小程序开发到高端 UI 设计的全链路指南。
- **自定义 Rules**：
  - **日志规范**：强制要求在所有数据库操作及核心业务节点添加结构化日志，确保线上问题的可追溯性。
  - **语言契约**：统一使用中文进行技术交流与文档沉淀。
  - **架构一致性**：通过 `spec-workflow` 引导 AI 严格遵守三层架构设计，防止代码腐化。

### 3. Vibe Coding 在本项目中的使用方式

- **前端落地**：协助组织页面结构、组件调用与样式 token，使实现保持在 TDesign + 原生小程序能力这一主路径上
- **后端实现** 协助梳理订单、支付、售后、物流对应的 Service、接口与数据模型
- **设计与文档产出**：根据现有实现补齐设计系统、数据模型说明、FAQ、TROUBLESHOOTING 等文档
- **质量守护**：维护边界检查脚本、仓库治理配置与提交前校验，减少回归与误提交

## :arrows_clockwise: 订单与售后流转

订单状态枚举位于 `miniprogram/services/order/orderConfig.js`：

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT: 创建订单
    PENDING_PAYMENT --> PENDING_DELIVERY: 确认模拟支付
    PENDING_PAYMENT --> PENDING_REVIEW: 提交转账截图
    PENDING_REVIEW --> PENDING_DELIVERY: 店长确认到账
    PENDING_REVIEW --> CANCELED_NOT_PAYMENT: 店长确认未到账
    PENDING_DELIVERY --> PENDING_RECEIPT: 管理员发货/自提确认
    PENDING_RECEIPT --> COMPLETE: 用户确认收货 / 超时自动收货
    PENDING_PAYMENT --> CANCELED_NOT_PAYMENT: 买家取消
    PENDING_PAYMENT --> PAYMENT_TIMEOUT: 超过一小时
    PENDING_DELIVERY --> CANCELED_PAYMENT: 整单退款完成
    COMPLETE --> [*]
```

下单时由后端重算金额并扣库存。同一提交内容重试沿用 submissionId。超时或主动取消待付订单会回补库存。已付订单按售后流程审核，发货前整单退实付含运费，部分退款按剩余件数履约。发货或确认提货超过 10 天自动收货，售后处理中暂停收货。

售后流转（**单订单仅一条售后**，支持多 SKU 勾选）：

```mermaid
stateDiagram-v2
    [*] --> TO_AUDIT: 用户提交
    TO_AUDIT --> THE_APPROVED: 管理员同意
    TO_AUDIT --> CLOSED: 管理员拒绝/用户撤销
    THE_APPROVED --> HAVE_THE_GOODS: 管理员确认收货
    THE_APPROVED --> ABNORMAL_RECEIVING: 管理员标记异常
    HAVE_THE_GOODS --> COMPLETE: 管理员确认退款
    ABNORMAL_RECEIVING --> COMPLETE: 管理员确认退款
    THE_APPROVED --> COMPLETE: 仅退款直接退款
```

申请、审核和退款金额分别记账，调整退款金额须说明原因。买家寄回后，店长逐 SKU 填写可售件数，退款成功时回补相应数量。收货异常时可售数量记为 0。

## :database: 数据模型概览

核心商品逻辑围绕 SPU / SKU / Spec：

```mermaid
classDiagram
    class goods_spu {
        +String id
        +String title
        +String primaryImage
        +Int minSalePriceCents
        +Boolean isPutOnSale
    }
    class goods_sku {
        +String skuId
        +String spuId
        +Array specValues
        +Int priceCents
        +Number stock
    }
    class goods_spec {
        +String specId
        +String title
        +Array values
    }
    class category2 {
        +String id
        +String category2Name
    }

    goods_spu "1" -- "*" goods_sku : 包含多个 SKU
    goods_spu "1" -- "*" goods_spec : 关联多个规格维度
    goods_spu "*" -- "1" category2 : 属于某一分类
```

- 商品模块：`goods_spu` / `goods_sku` / `goods_spec`
- 交易模块：`order` / `order_item` / `cart` / `payment` / `refund`
- 服务模块：`address` / `comments` / `after_sale`
- 用户与运营：`user_info` / `home_config` / `store`

完整字段定义见 [DATA_MODELS.md](./DATA_MODELS.md)。

> 数据库和 HTTP 接口使用整数分，Service 转为页面展示的元值。

## :gear: 多租户与配置

本仓库以“**开源内核 + 私有 overlay**”模式运作。除 `tenants/default/` 与 `tenants/example/` 外，所有 `tenants/*/` 目录都被 `.gitignore` 忽略，并且 husky pre-commit 会拒绝任何私有租户文件入库——**生产敏感配置不会进入版本控制**。

按[租户模板说明](./tenants/example/README.md)新建私有租户，填写 API 根站点、租户标识及微信配置。商户使用独立数据库、上传目录和密钥。

关键路径：

- `tenants/default/tenant.config.js`：所有租户共享的公共默认值
- `tenants/example/tenant.config.js`：租户配置示例
- `tenants/<tenant>/tenant.config.js`：租户私有源配置；新增一个目录就是新增一个 tenant
- `miniprogram/config/runtime.js`：sync 脚本生成的运行时文件，已 `.gitignore`
- 仓库根目录的 [app.template.json](./app.template.json)、[sitemap.template.json](./sitemap.template.json) 和 [project.config.template.json](./project.config.template.json) 是开源模板，对应实际文件均在本地生成，不入库。

> ⚠️ 严禁把真实的 `envId`、`appId`、手机号、商户号、收件地址写入 `tenants/example/` 或主仓任何文件。需要差异化时优先选择：① 配置项 → ②UI 覆盖点 → ③ 行为钩子 → ④fork（最后手段）。详见 [docs/SECONDARY_DEVELOPMENT.md](./docs/SECONDARY_DEVELOPMENT.md)。

## :rocket: 技术栈

- **前端框架**：微信小程序原生框架 (JavaScript / WXSS)
- **UI 组件库**：[TDesign Miniprogram](https://tdesign.tencent.com/miniprogram/)
- **后端服务** NestJS、TypeScript、Prisma
- **存储层** PostgreSQL 17 和独立上传目录
- **代码规范**：ESLint + Prettier

## :open_file_folder: 目录结构

```text
backend/                    # NestJS 接口、Prisma 模型与迁移、定向测试
data/demo/                  # 后端及离线构建共享的公开数据
tenants/                    # 公开默认值、商户示例及本机差异配置
miniprogram/
├── components/             # 全局公共组件
│   ├── load-more/          # 加载更多组件
│   ├── price/              # 价格展示组件
│   └── webp-image/         # 支持 WebP 的图片组件
├── config/                 # 运行时配置入口
├── pages/                  # 业务页面
│   ├── admin/              # 管理端页面
│   │   ├── dashboard/      # 管理台入口
│   │   ├── goods/          # 商品管理
│   │   ├── order/          # 订单发货/自提
│   │   └── after-service/  # 售后管理
│   ├── home/               # 首页
│   ├── category/           # 分类页
│   ├── cart/               # 购物车
│   ├── goods/              # 商品模块 (详情、评价)
│   ├── order/              # 订单模块 (结算、列表、详情、售后)
│   └── usercenter/         # 个人中心 (地址管理、个人信息)
├── services/               # 业务接口服务
│   ├── api/                # HTTP 客户端和字段适配
│   ├── offline/            # 独立离线演示
│   ├── good/               # 商品相关接口
│   ├── cart/               # 购物车相关接口
│   ├── order/              # 订单相关接口（含用户侧订单/售后读操作）
│   └── address/            # 地址相关接口
├── style/                  # 全局公共样式
└── utils/                  # 工具类函数
```

## :memo: 开发建议

- **组件使用**：优先使用 TDesign 提供的标准组件，对简单结构使用原生 WXML + 全局公共样式，避免过度封装
- **数据交互**：业务逻辑统一封装在 `miniprogram/services/`，页面逻辑只负责数据绑定
- **代码校验**：执行 `npm run check` 会一并跑 ESLint、tenant / service-boundary 检查；提交前 husky 会拦截
- **基础库兼容**：小程序端按 ES2020 编写；若目标基础库不支持可选链等语法，请避免直接使用或自行转译
- **平台能力**：租户需自行开通并配置微信支付与退款、微信物流助手、手机号 OpenAPI、小程序码 OpenAPI；物流公司 `code` 需与微信物流助手 `deliveryId` 一致
- **IDE**：建议使用微信开发者工具 + VSCode；AI 协同建议结合 GitHub Copilot 或 Codex / Claude Code

## :page_with_curl: 协议

本项目遵循 [MIT 协议](LICENSE)。

参考说明：项目最早参考过 [Tencent/tdesign-miniprogram-starter-retail](https://github.com/Tencent/tdesign-miniprogram-starter-retail) 启动，但当前仓库按现有实现独立维护。
