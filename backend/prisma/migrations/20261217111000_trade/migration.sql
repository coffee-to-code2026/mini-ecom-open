BEGIN;

-- AlterTable
ALTER TABLE "comments" ADD COLUMN     "logisticsScore" INTEGER,
ADD COLUMN     "serviceScore" INTEGER;

-- AlterTable
ALTER TABLE "order" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelTime" TIMESTAMP(3),
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "isCommented" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "logistics" JSONB,
ADD COLUMN     "payTime" TIMESTAMP(3),
ADD COLUMN     "receiptTime" TIMESTAMP(3),
ADD COLUMN     "shippedTime" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "order_item" ADD COLUMN     "canceledQuantity" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "payment" (
    "orderId" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "trade_notification" (
    "eventId" TEXT NOT NULL,
    "paymentId" TEXT,
    "refundId" TEXT,
    "result" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trade_notification_pkey" PRIMARY KEY ("eventId")
);

-- CreateTable
CREATE TABLE "after_sale" (
    "id" TEXT NOT NULL,
    "rightsNo" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "type" INTEGER NOT NULL,
    "status" INTEGER NOT NULL DEFAULT 10,
    "reason" TEXT NOT NULL,
    "desc" TEXT NOT NULL DEFAULT '',
    "images" TEXT[],
    "logistics" JSONB,
    "applyAmountCents" INTEGER NOT NULL,
    "approvedAmountCents" INTEGER,
    "refundedAmountCents" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "after_sale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "after_sale_item" (
    "afterSaleId" TEXT NOT NULL,
    "skuId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "resalableQuantity" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "after_sale_item_pkey" PRIMARY KEY ("afterSaleId","skuId")
);

-- CreateTable
CREATE TABLE "after_sale_event" (
    "id" SERIAL NOT NULL,
    "afterSaleId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "actorId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "remark" TEXT NOT NULL,
    "amountCents" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "after_sale_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refund" (
    "id" TEXT NOT NULL,
    "afterSaleId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "result" TEXT NOT NULL,
    "remark" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trade_image" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "afterSaleId" TEXT,

    CONSTRAINT "trade_image_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_transactionId_key" ON "payment"("transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "trade_notification_paymentId_key" ON "trade_notification"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "trade_notification_refundId_key" ON "trade_notification"("refundId");

-- CreateIndex
CREATE UNIQUE INDEX "after_sale_rightsNo_key" ON "after_sale"("rightsNo");

-- CreateIndex
CREATE UNIQUE INDEX "after_sale_orderId_key" ON "after_sale"("orderId");

-- CreateIndex
CREATE INDEX "after_sale_createdAt_id_idx" ON "after_sale"("createdAt" DESC, "id");

-- CreateIndex
CREATE INDEX "after_sale_event_afterSaleId_id_idx" ON "after_sale_event"("afterSaleId", "id");

-- CreateIndex
CREATE INDEX "refund_afterSaleId_idx" ON "refund"("afterSaleId");

-- CreateIndex
CREATE UNIQUE INDEX "trade_image_path_key" ON "trade_image"("path");

-- CreateIndex
CREATE INDEX "trade_image_userId_idx" ON "trade_image"("userId");

-- CreateIndex
CREATE INDEX "trade_image_afterSaleId_idx" ON "trade_image"("afterSaleId");

-- CreateIndex
CREATE UNIQUE INDEX "comments_orderId_skuId_key" ON "comments"("orderId", "skuId");

-- CreateIndex
CREATE INDEX "order_status_shippedTime_idx" ON "order"("status", "shippedTime");

-- CreateIndex
CREATE INDEX "order_payTime_idx" ON "order"("payTime");

-- CreateIndex
CREATE INDEX "order_distributorId_payTime_id_idx" ON "order"("distributorId", "payTime" DESC, "id");

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_notification" ADD CONSTRAINT "trade_notification_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payment"("orderId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_notification" ADD CONSTRAINT "trade_notification_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "refund"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "after_sale" ADD CONSTRAINT "after_sale_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "after_sale_item" ADD CONSTRAINT "after_sale_item_afterSaleId_fkey" FOREIGN KEY ("afterSaleId") REFERENCES "after_sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "after_sale_event" ADD CONSTRAINT "after_sale_event_afterSaleId_fkey" FOREIGN KEY ("afterSaleId") REFERENCES "after_sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund" ADD CONSTRAINT "refund_afterSaleId_fkey" FOREIGN KEY ("afterSaleId") REFERENCES "after_sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_image" ADD CONSTRAINT "trade_image_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user_info"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_image" ADD CONSTRAINT "trade_image_afterSaleId_fkey" FOREIGN KEY ("afterSaleId") REFERENCES "after_sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "order_item" ADD CHECK ("canceledQuantity" BETWEEN 0 AND quantity);
ALTER TABLE payment ADD CHECK ("amountCents" > 0);
ALTER TABLE refund ADD CHECK ("amountCents" > 0 AND result IN ('SUCCESS', 'FAILED'));
CREATE UNIQUE INDEX refund_one_success ON refund ("afterSaleId") WHERE result = 'SUCCESS';
ALTER TABLE trade_notification ADD CHECK (num_nonnulls("paymentId", "refundId") = 1);
ALTER TABLE after_sale_item ADD CHECK (quantity > 0 AND "resalableQuantity" BETWEEN 0 AND quantity);
ALTER TABLE after_sale ADD CHECK (
    "applyAmountCents" > 0 AND "refundedAmountCents" >= 0 AND
    ("approvedAmountCents" IS NULL OR "approvedAmountCents" BETWEEN 1 AND "applyAmountCents")
);

COMMIT;
