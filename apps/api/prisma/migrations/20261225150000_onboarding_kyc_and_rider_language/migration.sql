-- AlterTable
ALTER TABLE "rider_profiles" ADD COLUMN "language" TEXT;

-- CreateEnum
CREATE TYPE "KycDocumentType" AS ENUM ('LICENSE', 'VEHICLE_RC', 'PERMIT', 'ID_PROOF');

-- CreateEnum
CREATE TYPE "KycDocumentStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "kyc_documents" (
    "id" UUID NOT NULL,
    "driver_id" UUID NOT NULL,
    "doc_type" "KycDocumentType" NOT NULL,
    "object_key" TEXT NOT NULL,
    "status" "KycDocumentStatus" NOT NULL DEFAULT 'PENDING',
    "rejection_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kyc_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "kyc_documents_driver_id_doc_type_key" ON "kyc_documents"("driver_id", "doc_type");

-- AddForeignKey
ALTER TABLE "kyc_documents" ADD CONSTRAINT "kyc_documents_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
