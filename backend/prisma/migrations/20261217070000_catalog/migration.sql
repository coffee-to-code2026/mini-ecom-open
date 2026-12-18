BEGIN;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "category1" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "thumbnail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "category1_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "category2" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "thumbnail" TEXT NOT NULL,
    "parentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "category2_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_spu" (
    "id" TEXT NOT NULL,
    "spuCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "primaryImage" TEXT NOT NULL,
    "images" TEXT[],
    "desc" TEXT[],
    "minSalePriceCents" INTEGER NOT NULL,
    "maxLinePriceCents" INTEGER NOT NULL,
    "soldNum" INTEGER NOT NULL,
    "spuStockQuantity" INTEGER NOT NULL,
    "isPutOnSale" BOOLEAN NOT NULL,
    "tags" TEXT[],
    "categoryId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "goods_spu_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_spec" (
    "id" TEXT NOT NULL,
    "specId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "values" JSONB NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "spuId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "goods_spec_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_sku" (
    "id" TEXT NOT NULL,
    "skuId" TEXT NOT NULL,
    "spuId" TEXT NOT NULL,
    "image" TEXT NOT NULL,
    "specValues" JSONB NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "stock" INTEGER NOT NULL,
    "soldQuantity" INTEGER NOT NULL,
    "isDefault" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "goods_sku_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comments" (
    "id" TEXT NOT NULL,
    "spuId" TEXT NOT NULL,
    "skuId" TEXT,
    "uid" TEXT,
    "orderId" TEXT,
    "specs" TEXT NOT NULL,
    "commentContent" TEXT NOT NULL,
    "commentScore" INTEGER NOT NULL,
    "userName" TEXT NOT NULL,
    "userHeadUrl" TEXT NOT NULL,
    "commentResources" JSONB NOT NULL,
    "isAnonymity" BOOLEAN NOT NULL,
    "isAutoComment" BOOLEAN NOT NULL,
    "sellerReply" TEXT NOT NULL,
    "goods" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "home_config" (
    "id" TEXT NOT NULL,
    "searchPlaceholder" TEXT NOT NULL,
    "swiper" JSONB NOT NULL,
    "tabList" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "home_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "geoLoc" JSONB,
    "phone" TEXT NOT NULL,
    "businessHours" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "category1_code_key" ON "category1"("code");

-- CreateIndex
CREATE UNIQUE INDEX "category2_code_key" ON "category2"("code");

-- CreateIndex
CREATE INDEX "category2_parentId_idx" ON "category2"("parentId");

-- CreateIndex
CREATE UNIQUE INDEX "goods_spu_spuCode_key" ON "goods_spu"("spuCode");

-- CreateIndex
CREATE INDEX "goods_spu_categoryId_idx" ON "goods_spu"("categoryId");

-- CreateIndex
CREATE INDEX "goods_spu_updatedAt_id_idx" ON "goods_spu"("updatedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "goods_spec_spuId_specId_key" ON "goods_spec"("spuId", "specId");

-- CreateIndex
CREATE UNIQUE INDEX "goods_sku_skuId_key" ON "goods_sku"("skuId");

-- CreateIndex
CREATE INDEX "goods_sku_spuId_idx" ON "goods_sku"("spuId");

-- CreateIndex
CREATE INDEX "comments_spuId_createdAt_id_idx" ON "comments"("spuId", "createdAt", "id");

-- AddForeignKey
ALTER TABLE "category2" ADD CONSTRAINT "category2_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "category1"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_spu" ADD CONSTRAINT "goods_spu_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "category2"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_spec" ADD CONSTRAINT "goods_spec_spuId_fkey" FOREIGN KEY ("spuId") REFERENCES "goods_spu"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_sku" ADD CONSTRAINT "goods_sku_spuId_fkey" FOREIGN KEY ("spuId") REFERENCES "goods_spu"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_spuId_fkey" FOREIGN KEY ("spuId") REFERENCES "goods_spu"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "goods_sku"("skuId") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
