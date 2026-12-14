import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../db', () => ({
  __esModule: true,
  prisma: {
    userModuleAccess: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
}));

import { prisma } from '../../db';
import {
  RESTRICTED_MODELS,
  RESTRICTED_PROJECT_TYPES,
  canUseModel,
  canUseProjectType,
  hasModule,
  isRestrictedModule,
  listModulesForUsers,
  moduleForModel,
  moduleForProjectType,
} from '../moduleAccess';

const findUnique = vi.mocked(prisma.userModuleAccess.findUnique);

describe('which models and project types are restricted', () => {
  it('maps MEDUSA and the filopodia project type to the medusa module', () => {
    expect(moduleForModel('medusa')).toBe('medusa');
    expect(moduleForProjectType('filopodia')).toBe('medusa');
    expect(RESTRICTED_MODELS).toEqual(['medusa']);
    expect(RESTRICTED_PROJECT_TYPES).toEqual(['filopodia']);
  });

  it('leaves every other model and type unrestricted', () => {
    for (const v of ['hrnet', 'spheroid', '', null, undefined]) {
      expect(moduleForModel(v)).toBeNull();
      expect(moduleForProjectType(v)).toBeNull();
    }
  });

  it('does not read inherited object keys as modules', () => {
    const inherited = ['toString', 'constructor', '__proto__', 'valueOf'];
    for (const v of inherited) {
      expect(moduleForModel(v)).toBeNull();
      expect(moduleForProjectType(v)).toBeNull();
      expect(isRestrictedModule(v)).toBe(false);
    }
    expect(isRestrictedModule('medusa')).toBe(true);
  });
});

describe('the grant check', () => {
  beforeEach(() => vi.clearAllMocks());

  it('denies a user without a grant row', async () => {
    findUnique.mockResolvedValue(null);
    expect(await canUseModel('u1', 'medusa')).toBe(false);
    expect(await canUseProjectType('u1', 'filopodia')).toBe(false);
    expect(findUnique).toHaveBeenCalledWith({
      where: { userId_module: { userId: 'u1', module: 'medusa' } },
      select: { userId: true },
    });
  });

  it('allows a user with a grant row', async () => {
    findUnique.mockResolvedValue({ userId: 'u1' } as never);
    expect(await canUseModel('u1', 'medusa')).toBe(true);
    expect(await canUseProjectType('u1', 'filopodia')).toBe(true);
  });

  it('denies an anonymous caller without asking the database', async () => {
    expect(await hasModule(null, 'medusa')).toBe(false);
    expect(await canUseModel(undefined, 'medusa')).toBe(false);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('lets anyone use an unrestricted model or type without a query', async () => {
    expect(await canUseModel('u1', 'hrnet')).toBe(true);
    expect(await canUseModel(null, null)).toBe(true);
    expect(await canUseProjectType('u1', 'spheroid')).toBe(true);
    expect(findUnique).not.toHaveBeenCalled();
  });
});

describe('listModulesForUsers', () => {
  beforeEach(() => vi.clearAllMocks());

  it('gives every asked user an entry, [] when they hold nothing', async () => {
    vi.mocked(prisma.userModuleAccess.findMany).mockResolvedValue([
      { userId: 'a', module: 'medusa' },
    ] as never);
    const out = await listModulesForUsers(['a', 'b']);
    expect(Object.fromEntries(out)).toEqual({ a: ['medusa'], b: [] });
  });

  it('does not query for an empty list', async () => {
    expect((await listModulesForUsers([])).size).toBe(0);
    expect(prisma.userModuleAccess.findMany).not.toHaveBeenCalled();
  });
});
