-- AlterTable
ALTER TABLE "Cart" ADD COLUMN     "avoidAllergens" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "highValueReviewed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "maxTotal" DECIMAL(12,2),
ADD COLUMN     "requestDiet" "Diet";
