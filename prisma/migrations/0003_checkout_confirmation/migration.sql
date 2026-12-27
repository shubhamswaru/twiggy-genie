-- AlterTable
ALTER TABLE "Cart" ADD COLUMN     "confirmationExpiresAt" TIMESTAMP(3),
ADD COLUMN     "confirmationId" UUID,
ADD COLUMN     "confirmedItems" TEXT;
