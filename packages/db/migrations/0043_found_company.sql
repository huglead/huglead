-- AlterTable
ALTER TABLE "person" ADD COLUMN "foundCompanyId" TEXT;

-- Hand-written: 0041 added this column in the same release, so nothing has written to it. An id says
-- more than a date: it stops counting once the stored company is replaced by another one.
ALTER TABLE "person" DROP COLUMN "companyFoundAt";
