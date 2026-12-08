-- The editor's Display panel per user x display subject (a still image, or a
-- video container for all of its frames). See the model comment in
-- schema.prisma. Generated with `prisma migrate diff --from-migrations
-- --to-schema-datamodel`; nothing else differed.

-- CreateTable
CREATE TABLE "image_display_settings" (
    "userId" TEXT NOT NULL,
    "imageId" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "image_display_settings_pkey" PRIMARY KEY ("userId","imageId")
);

-- CreateIndex
CREATE INDEX "image_display_settings_imageId_idx" ON "image_display_settings"("imageId");

-- AddForeignKey
ALTER TABLE "image_display_settings" ADD CONSTRAINT "image_display_settings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "image_display_settings" ADD CONSTRAINT "image_display_settings_imageId_fkey" FOREIGN KEY ("imageId") REFERENCES "images"("id") ON DELETE CASCADE ON UPDATE CASCADE;

