-- AlterTable
ALTER TABLE "files" ADD COLUMN     "content_hash" TEXT;

-- AlterTable
ALTER TABLE "transactionitems" ADD COLUMN     "pack_size" DOUBLE PRECISION,
ADD COLUMN     "pack_unit" TEXT,
ADD COLUMN     "product_name" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "files_user_id_content_hash_key" ON "files"("user_id", "content_hash");

