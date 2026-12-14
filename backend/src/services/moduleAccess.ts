/**
 * Per-user grants for restricted modules (table `user_module_access`).
 *
 * A restricted module is invisible and unusable for an account without a row
 * here: its project type is hidden from the pickers and refused by every
 * server path that could create, share or segment with it. The first (and so
 * far only) module is `medusa`, the filopodia segmentation and tracking
 * workflow, which owns the project type `filopodia` and the model `medusa`.
 *
 * Enforcement answers "not found"-style errors rather than "forbidden" where it
 * can, so a non-granted user cannot learn that the type exists.
 */
import { prisma } from '../db';

export const RESTRICTED_MODULES = ['medusa'] as const;
export type RestrictedModule = (typeof RESTRICTED_MODULES)[number];

/** Project type → module that must be held to create, share or segment it. */
const MODULE_BY_PROJECT_TYPE: Readonly<Record<string, RestrictedModule>> = {
  filopodia: 'medusa',
};

/** Model id → module that must be held to segment with it. */
const MODULE_BY_MODEL: Readonly<Record<string, RestrictedModule>> = {
  medusa: 'medusa',
};

export const isRestrictedModule = (v: unknown): v is RestrictedModule =>
  typeof v === 'string' &&
  (RESTRICTED_MODULES as readonly string[]).includes(v);

export function moduleForProjectType(
  projectType: string | null | undefined
): RestrictedModule | null {
  return projectType ? (MODULE_BY_PROJECT_TYPE[projectType] ?? null) : null;
}

export function moduleForModel(
  model: string | null | undefined
): RestrictedModule | null {
  return model ? (MODULE_BY_MODEL[model] ?? null) : null;
}

/** Project types that exist only for holders of their module. */
export const RESTRICTED_PROJECT_TYPES: readonly string[] = Object.keys(
  MODULE_BY_PROJECT_TYPE
);

/** Model ids that exist only for holders of their module. */
export const RESTRICTED_MODELS: readonly string[] = Object.keys(MODULE_BY_MODEL);

export async function hasModule(
  userId: string | null | undefined,
  moduleName: string
): Promise<boolean> {
  if (!userId) {
    return false;
  }
  const row = await prisma.userModuleAccess.findUnique({
    where: { userId_module: { userId, module: moduleName } },
    select: { userId: true },
  });
  return row !== null;
}

export async function listModules(userId: string): Promise<string[]> {
  const rows = await prisma.userModuleAccess.findMany({
    where: { userId },
    select: { module: true },
    orderBy: { module: 'asc' },
  });
  return rows.map(r => r.module);
}

/** Modules of many users at once (admin list). Missing users map to []. */
export async function listModulesForUsers(
  userIds: readonly string[]
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const id of userIds) {
    out.set(id, []);
  }
  if (userIds.length === 0) {
    return out;
  }
  const rows = await prisma.userModuleAccess.findMany({
    where: { userId: { in: [...userIds] } },
    select: { userId: true, module: true },
    orderBy: { module: 'asc' },
  });
  for (const r of rows) {
    out.get(r.userId)?.push(r.module);
  }
  return out;
}

export async function grantModule(
  userId: string,
  moduleName: RestrictedModule,
  grantedBy?: string | null
): Promise<void> {
  await prisma.userModuleAccess.upsert({
    where: { userId_module: { userId, module: moduleName } },
    create: { userId, module: moduleName, grantedBy: grantedBy ?? null },
    update: {},
  });
}

export async function revokeModule(
  userId: string,
  moduleName: RestrictedModule
): Promise<void> {
  await prisma.userModuleAccess.deleteMany({
    where: { userId, module: moduleName },
  });
}

/**
 * True when `userId` may use a project of `projectType` (unrestricted types
 * always pass).
 */
export async function canUseProjectType(
  userId: string | null | undefined,
  projectType: string | null | undefined
): Promise<boolean> {
  const moduleName = moduleForProjectType(projectType);
  return moduleName === null ? true : hasModule(userId, moduleName);
}

/** True when `userId` may segment with `model` (unrestricted models pass). */
export async function canUseModel(
  userId: string | null | undefined,
  model: string | null | undefined
): Promise<boolean> {
  const moduleName = moduleForModel(model);
  return moduleName === null ? true : hasModule(userId, moduleName);
}
