# 极简电商 - 数据模型详细说明

自建后端第一阶段使用 [PostgreSQL 模型](backend/prisma/schema.prisma)承载两级分类、商品、规格、SKU、评价、首页与门店。仅导入公开演示数据。原记录的 `id`（源字段 `_id`）用作主键和商品关联键，商品编码另存为 `spuCode`，SKU 编码使用 `skuId`。价格采用整数分，接口约定见[架构说明](docs/ARCHITECTURE.md)。

第二阶段增加[用户、地址、购物车和评论关联迁移](backend/prisma/migrations/20261217081000_shop/migration.sql)。

| PostgreSQL 表 | 归属和字段 |
| --- | --- |
| user_info | `tenant` 与 `identity` 联合唯一，登录来源由服务端确定。`role` 和 `distributorStatus` 独立。资料包括 nickName、avatarUrl、gender、phoneNumber |
| address | `userId` 关联用户。收件信息包含省市区名称和代码、详细地址、标签与完整地址。`isValid` 标识有效记录，部分唯一索引确保每人至多一条有效默认地址 |
| cart | `userId` 与 `skuId` 联合唯一，记录正整数 `quantity` 与 `isSelected`。通过 SKU 关联 SPU，实时获取价格、库存、规格和有效状态 |
| comments | `uid` 可空，非空时引用用户主键。演示评论保留独立展示快照 |

第三阶段首批通过[下单与分销迁移](backend/prisma/migrations/20261217100000_orders/migration.sql)扩展本地库。字段可见性与分销状态见[交易接口](docs/ARCHITECTURE.md#交易接口)。

| PostgreSQL 表 | 归属和字段 |
| --- | --- |
| user_info | applicationId、appliedAt、reviewedAt、rejectReason 表示当前一轮申请，referrerId、referrerAt 记录最后有效推荐。以上字段均可空，旧待审用户补申请 ID |
| order | 用户和 submissionId 联合唯一，requestHash 仅用于重试比对。orderNo 全局唯一，金额与件数分列。地址、自提和发票为可空 JSON 快照，分销员 ID 和昵称按下单时记录。按用户、状态与创建时间查询 |
| order_item | 同单内位置唯一、SKU 唯一。保留购买时的标题、图片、规格、单价和数量。SKU 外键限制删除 |

第三阶段的[交易迁移](backend/prisma/migrations/20261217111000_trade/migration.sql)按[支付与履约](docs/ARCHITECTURE.md#支付与履约)约束状态和库存。

| PostgreSQL 表 | 归属和字段 |
| --- | --- |
| order、order_item | 保存支付、发货、收货、取消、删除时间与物流快照，isCommented 默认 false。canceledQuantity 默认零，履约量取原数量减取消量 |
| payment、refund、trade_notification | 每单唯一成功支付，退款按次记录金额、结果与原因，同一售后最多一次成功。模拟资金处理对应唯一事件，事件、金额、状态和库存同事务落库 |
| transfer_code、manual_transfer | [人工转账](docs/ARCHITECTURE.md#人工转账核款)按 SHA-256 保存固定码快照。每单绑定一个版本，提交时关联唯一的 transfer 用途 trade_image，核款时保存店长和时间，到账写 payment，未到账关单。历史模拟单没有此关联 |
| after_sale、after_sale_item、after_sale_event | orderId 唯一，申请、审核、实际退款金额分列。每行记录申请数量和已验可售数量，历史按事件序号保存操作者、动作、原因和金额 |
| comments、trade_image | 新评价关联订单和 SKU，服务及物流评分可空。评价图和售后凭证记录用户、用途和文件位置，凭证仅绑定一份售后 |

第四阶段沿用上述 PostgreSQL 结构。后端初始化与离线体验读取 [data/demo](data/demo/) 的同一份分价样本，API 页面通过 [Service](miniprogram/services/) 映射为展示字段。

## 历史 CloudBase FlexDB 模型及字段含义

> **历史数据参考**　本仓库已通过 `cloudbase cli` 拉取并保存了**完整的字段级 schema 快照**，
> 位于 [`docs/schemas/`](docs/schemas/README.md)：
>
> - `docs/schemas/json/*.json` —— 含字段类型、索引、关系等元数据，控制台导出原文。
> - `docs/schemas/types/*.d.ts` —— 可直接被 `@cloudbase/wx-cloud-client-sdk` 复用的 TS 类型。
>
> 核对历史云端字段时以 `docs/schemas/` 为准；本文档侧重业务语义说明。
> 刷新方式见 [`docs/schemas/README.md`](docs/schemas/README.md#如何刷新-schema-快照)。

## 1. 商品模块 (Goods)

### 1.1 商品 SPU (`goods_spu`)

标准产品单元（Standard Product Unit），定义商品的基础信息。

| 字段名             | 类型     | 描述                 | 必填 |
| :----------------- | :------- | :------------------- | :--- |
| `spuId`            | String   | SPU 唯一标识         | 是   |
| `title`            | String   | 商品标题             | 是   |
| `primaryImage`     | Image    | 列表展示主图         | 是   |
| `images`           | Array    | 详情页轮播图列表     | 是   |
| `desc`             | Array    | 商品详情图/文字描述  | 否   |
| `minSalePrice`     | Number   | 最低售价（单位：分） | 否   |
| `spuStockQuantity` | Number   | 总库存量             | 否   |
| `isPutOnSale`      | Boolean  | 是否上架             | 否   |
| `categoryId`       | Relation | 所属二级分类 ID      | 否   |

### 1.2 商品 SKU (`goods_sku`)

库存量单位（Stock Keeping Unit），定义具体的规格组合。

| 字段名       | 类型    | 描述                          | 必填 |
| :----------- | :------ | :---------------------------- | :--- |
| `skuId`      | String  | SKU 唯一标识                  | 是   |
| `spuId`      | String  | 关联的 SPU ID                 | 是   |
| `specValues` | Array   | 规格值组合（规格 ID + 值 ID） | 是   |
| `price`      | Number  | 售价（单位：分）              | 是   |
| `stock`      | Number  | 当前库存量                    | 是   |
| `image`      | Image   | 该规格对应的展示图            | 否   |
| `isDefault`  | Boolean | 是否为默认选中的规格          | 否   |

### 1.3 规格定义 (`goods_spec`)

商品规格维度定义（如：颜色、尺寸）。

| 字段名      | 类型   | 描述                         | 必填 |
| :---------- | :----- | :--------------------------- | :--- |
| `specId`    | String | 规格 ID                      | 是   |
| `title`     | String | 规格名称                     | 是   |
| `values`    | Array  | 规格值列表（valueId, value） | 是   |
| `sortOrder` | Number | 展示顺序                     | 否   |

## 2. 交易模块 (Transaction)

### 2.1 订单 (`order`)

| 字段名         | 类型     | 描述                                         | 必填 |
| :------------- | :------- | :------------------------------------------- | :--- |
| `orderNo`      | String   | 订单编号                                     | 是   |
| `userId`       | String   | 用户唯一标识                                 | 是   |
| `status`       | String   | 订单状态（待支付、待发货、已取消等）         | 是   |
| `goodsList`    | Array    | 商品快照列表（包含标题、单价、数量、规格等） | 是   |
| `orderSummary` | Object   | 订单金额汇总（总价、运费、应付金额等）       | 是   |
| `userAddress`  | Object   | 收货地址快照                                 | 否   |
| `deliveryType` | Number   | 配送方式（1: 快递, 2: 自提）                 | 是   |
| `pickupStore`  | Object   | 自提门店信息（自提模式下必填）               | 否   |
| `isCommented`  | Boolean  | 是否已评价                                   | 否   |
| `payTime`      | DateTime | 支付时间                                     | 否   |

### 2.2 购物车 (`cart`)

| 字段名       | 类型    | 描述               | 必填 |
| :----------- | :------ | :----------------- | :--- |
| `userId`     | String  | 用户唯一标识       | 是   |
| `spuId`      | String  | 关联的 SPU ID      | 是   |
| `skuId`      | String  | 关联的 SKU ID      | 是   |
| `quantity`   | Number  | 购买数量           | 是   |
| `isSelected` | Boolean | 是否选中（结算用） | 否   |
| `valid`      | Boolean | 商品是否有效       | 否   |

## 3. 用户与服务 (User & Service)

### 3.1 用户信息 (`user_info`)

| 字段名        | 类型   | 描述                       | 必填 |
| :------------ | :----- | :------------------------- | :--- |
| `nickName`    | String | 用户昵称                   | 否   |
| `avatarUrl`   | String | 用户头像                   | 否   |
| `phoneNumber` | String | 绑定手机号                 | 否   |
| `gender`      | Number | 性别（1:男, 2:女, 3:保密） | 否   |

### 3.2 收货地址 (`address`)

| 字段名          | 类型    | 描述             | 必填 |
| :-------------- | :------ | :--------------- | :--- |
| `name`          | String  | 收货人姓名       | 是   |
| `phone`         | String  | 联系电话         | 是   |
| `fullAddress`   | String  | 完整省市区信息   | 是   |
| `detailAddress` | String  | 详细街道/门牌号  | 是   |
| `isDefault`     | Boolean | 是否设为默认地址 | 否   |

### 3.3 售后 (`after-service`)

| 字段名     | 类型   | 描述                               | 必填 |
| :--------- | :----- | :--------------------------------- | :--- |
| `rightsNo` | String | 售后单号                           | 是   |
| `orderId`  | String | 关联订单 ID                        | 是   |
| `status`   | Number | 售后状态（处理中、已完成、已拒绝） | 是   |
| `amount`   | Number | 退款金额                           | 是   |
| `reason`   | String | 申请原因描述                       | 否   |
| `images`   | Array  | 凭证图片列表                       | 否   |

## 4. 运营配置 (Operations)

以下集合仍保留在各 tenant 自己的 CloudBase 环境中，属于运营数据，不进入本地 tenant 配置文件。

### 4.1 首页装修 (`home_config`)

| 字段名              | 类型   | 描述                                | 必填 |
| :------------------ | :----- | :---------------------------------- | :--- |
| `searchPlaceholder` | String | 首页搜索框占位文案                  | 否   |
| `swiper`            | Array  | 轮播区配置                          | 否   |
| `swiper[].image`    | String | 轮播图地址                          | 是   |
| `swiper[].spuId`    | String | 关联商品 ID                         | 否   |
| `swiper[].linkType` | String | 跳转类型，当前支持 `spu` / `poi`    | 否   |
| `swiper[].poi`      | Object | 线下地址信息，`linkType=poi` 时使用 | 否   |
| `tabList`           | Array  | 首页商品分组                        | 否   |
| `tabList[].text`    | String | 分组标题                            | 是   |
| `tabList[].spuIds`  | Array  | 分组内展示的商品 ID 列表            | 是   |
| `createdAt`         | Number | 创建时间戳                          | 否   |
| `updatedAt`         | Number | 更新时间戳                          | 否   |

### 4.2 自提门店 (`store`)

| 字段名          | 类型   | 描述                   | 必填 |
| :-------------- | :----- | :--------------------- | :--- |
| `name`          | String | 门店名称               | 是   |
| `address`       | String | 门店地址               | 是   |
| `phone`         | String | 联系电话               | 否   |
| `businessHours` | String | 营业时间               | 否   |
| `status`        | Number | 门店状态，`1` 表示启用 | 是   |
| `geoLoc`        | Object | 地理位置信息，可选     | 否   |
| `createdAt`     | Number | 创建时间戳             | 否   |
| `updatedAt`     | Number | 更新时间戳             | 否   |

---

## 附：完整字段索引

以下模型的全字段、嵌套结构与索引信息可直接查阅快照：

| 模型            | JSON Schema                                                     | TS 类型                                                           |
| :-------------- | :-------------------------------------------------------------- | :---------------------------------------------------------------- |
| `goods_spu`     | [json/goods_spu.json](docs/schemas/json/goods_spu.json)         | [types/goods_spu.d.ts](docs/schemas/types/goods_spu.d.ts)         |
| `goods_sku`     | [json/goods_sku.json](docs/schemas/json/goods_sku.json)         | [types/goods_sku.d.ts](docs/schemas/types/goods_sku.d.ts)         |
| `goods_spec`    | [json/goods_spec.json](docs/schemas/json/goods_spec.json)       | [types/goods_spec.d.ts](docs/schemas/types/goods_spec.d.ts)       |
| `category1`     | [json/category1.json](docs/schemas/json/category1.json)         | [types/category1.d.ts](docs/schemas/types/category1.d.ts)         |
| `category2`     | [json/category2.json](docs/schemas/json/category2.json)         | [types/category2.d.ts](docs/schemas/types/category2.d.ts)         |
| `cart`          | [json/cart.json](docs/schemas/json/cart.json)                   | [types/cart.d.ts](docs/schemas/types/cart.d.ts)                   |
| `address`       | [json/address.json](docs/schemas/json/address.json)             | [types/address.d.ts](docs/schemas/types/address.d.ts)             |
| `user_info`     | [json/user_info.json](docs/schemas/json/user_info.json)         | [types/user_info.d.ts](docs/schemas/types/user_info.d.ts)         |
| `comments`      | [json/comments.json](docs/schemas/json/comments.json)           | [types/comments.d.ts](docs/schemas/types/comments.d.ts)           |
| `order`         | [json/order.json](docs/schemas/json/order.json)                 | [types/order.d.ts](docs/schemas/types/order.d.ts)                 |
| `after-service` | [json/after-service.json](docs/schemas/json/after-service.json) | [types/after-service.d.ts](docs/schemas/types/after-service.d.ts) |
| `home_config`   | [json/home_config.json](docs/schemas/json/home_config.json)     | [types/home_config.d.ts](docs/schemas/types/home_config.d.ts)     |
| `store`         | [json/store.json](docs/schemas/json/store.json)                 | [types/store.d.ts](docs/schemas/types/store.d.ts)                 |
