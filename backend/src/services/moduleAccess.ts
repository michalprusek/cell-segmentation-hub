/**
 * Per-user grants for restricted modules (table `user_module_access`).
 *
 * Without a row here an account is not offered the module's project type in
 * the pickers, and the server refuses to create a project of it, switch a
 * project to it, share one with the account, accept a share of one, or segment
 * with its model. The first (and so far only) module is `medusa`, the
 * filopodia segmentation and tracking workflow, which owns the project type
 * `filopodia` and the model `medusa`.
 *
 * Revoking a grant does not hide or lock projects already owned or accepted:
 * they can still be opened, edited and exported, not segmented. The module is
 * not secret (the frontend bundle names it); the server checks are the control.
 */
import { prisma } from '../db';

export const RESTRICTED_MODULES = ['medusa'] as const;
export type RestrictedModule = (typeof RESTRICTED_MODULES)[number];

/** Project type → module that must be held to create, share or segment it. */
const MODULE_BY_PROJECT_TYPE = new Map<string, RestrictedModule>([
  ['filopodia', 'medusa'],
]);

/** Model id → module that must be held to segment with it. */
const MODULE_BY_MODEL = new Map<string, RestrictedModule>([
  ['medusa', 'medusa'],
]);

export const isRestrictedModule = (v: unknown): v is RestrictedModule =>
  typeof v === 'string' &&
  (RESTRICTED_MODULES as readonly string[]).includes(v);

export function moduleForProjectType(
  projectType: string | null | undefined
): RestrictedModule | null {
  return projectType ? (MODULE_BY_PROJECT_TYPE.get(projectType) ?? null) : null;
}

export function moduleForModel(
  model: string | null | undefined
): RestrictedModule | null {
  return model ? (MODULE_BY_MODEL.get(model) ?? null) : null;
}

/** Project types that exist only for holders of their module. */
export const RESTRICTED_PROJECT_TYPES: readonly string[] = [
  ...MODULE_BY_PROJECT_TYPE.keys(),
];

/** Model ids that exist only for holders of their module. */
export const RESTRICTED_MODELS: readonly string[] = [...MODULE_BY_MODEL.keys()];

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
