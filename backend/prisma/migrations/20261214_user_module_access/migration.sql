-- Per-user grants for restricted modules (first one: 'medusa', the filopodia
-- project type). A row means "this user may see and use the module"; no row
-- means the module does not exist for them. See schema.prisma
-- `UserModuleAccess` and backend/src/services/moduleAccess.ts.

-- CreateTable
CREATE TABLE "user_module_access" (
    "userId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "grantedBy" TEXT,

    CONSTRAINT "user_module_access_pkey" PRIMARY KEY ("userId","module")
);

-- AddForeignKey
ALTER TABLE "user_module_access" ADD CONSTRAINT "user_module_access_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
