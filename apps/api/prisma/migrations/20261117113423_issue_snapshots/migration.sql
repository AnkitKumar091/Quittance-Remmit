-- DropIndex
DROP INDEX "Payment_toAccount_matchStatus_idx";

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "billToAddress" TEXT,
ADD COLUMN     "billToCompany" TEXT,
ADD COLUMN     "billToEmail" TEXT,
ADD COLUMN     "billToName" TEXT,
ADD COLUMN     "fromName" TEXT,
ALTER COLUMN "number" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "ownerId" TEXT;

-- AlterTable
ALTER TABLE "Reminder" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "Payment_ownerId_matchStatus_idx" ON "Payment"("ownerId", "matchStatus");

-- CreateIndex
CREATE INDEX "Payment_toAccount_idx" ON "Payment"("toAccount");
