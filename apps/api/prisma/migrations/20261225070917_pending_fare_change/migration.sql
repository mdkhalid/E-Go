-- CreateEnum
CREATE TYPE "FareChangeType" AS ENUM ('DESTINATION', 'PICKUP');

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "pending_change_type" "FareChangeType",
ADD COLUMN     "pending_distance_m" INTEGER,
ADD COLUMN     "pending_expires_at" TIMESTAMP(3),
ADD COLUMN     "pending_fare_paise" BIGINT,
ADD COLUMN     "pending_initiated_by_user_id" UUID,
ADD COLUMN     "pending_label" TEXT,
ADD COLUMN     "pending_landmark" TEXT,
ADD COLUMN     "pending_lat" DOUBLE PRECISION,
ADD COLUMN     "pending_lng" DOUBLE PRECISION,
ADD COLUMN     "pending_note" TEXT;
