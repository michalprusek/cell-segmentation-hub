/**
 * Grant (or revoke) a restricted module on an existing account.
 *
 *   docker exec -e USER_EMAIL=someone@example.com -e MODULE=medusa \
 *     spheroseg-backend npx tsx src/db/grantModule.ts
 *   docker exec -e USER_EMAIL=someone@example.com -e MODULE=medusa -e REVOKE=1 \
 *     spheroseg-backend npx tsx src/db/grantModule.ts
 *
 * The admin UI (Admin → Users, column MEDUSA) does the same through
 * `POST/DELETE /api/admin/users/:userId/modules/:module`; this is the operator
 * path for when no admin session is at hand. Like `grantAdmin.ts`, it refuses
 * to create an account: register it through the normal sign-up flow first.
 */

import { PrismaClient } from '@prisma/client';
import { logger } from '../utils/logger';
import * as dotenv from 'dotenv';

dotenv.config();

const prisma = new PrismaClient();

/** Mirrors `RESTRICTED_MODULES` in services/moduleAccess.ts. Kept local so the
 *  script uses its own PrismaClient rather than the app's shared one. */
const KNOWN_MODULES: readonly string[] = ['medusa'];

async function main(): Promise<void> {
  const email = process.env.USER_EMAIL?.trim();
  const moduleName = process.env.MODULE?.trim();
  const revoke = process.env.REVOKE === '1';

  if (!email || !moduleName) {
    logger.error(
      'Usage: USER_EMAIL=<email> MODULE=<module> [REVOKE=1] tsx src/db/grantModule.ts',
      undefined,
      'GrantModule'
    );
    process.exitCode = 1;
    return;
  }

  if (!KNOWN_MODULES.includes(moduleName)) {
    logger.error(
      `Unknown module '${moduleName}'. Known: ${KNOWN_MODULES.join(', ')}.`,
      undefined,
      'GrantModule'
    );
    process.exitCode = 1;
    return;
  }

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true },
  });

  if (!user) {
    logger.error(
      `No account registered as ${email}. Register it through the normal sign-up flow first; this script deliberately does not create accounts.`,
      undefined,
      'GrantModule'
    );
    process.exitCode = 1;
    return;
  }

  if (revoke) {
    const { count } = await prisma.userModuleAccess.deleteMany({
      where: { userId: user.id, module: moduleName },
    });
    logger.info(
      count > 0
        ? `Revoked module ${moduleName} from ${email} (${user.id}).`
        : `${email} did not hold module ${moduleName}; nothing to do.`,
      'GrantModule'
    );
    return;
  }

  await prisma.userModuleAccess.upsert({
    where: { userId_module: { userId: user.id, module: moduleName } },
    create: {
      userId: user.id,
      module: moduleName,
      grantedBy: 'script:grantModule',
    },
    update: {},
  });
  logger.info(
    `Granted module ${moduleName} to ${email} (${user.id}).`,
    'GrantModule'
  );
}

main()
  .catch(error => {
    logger.error('grantModule failed:', error as Error, 'GrantModule');
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
