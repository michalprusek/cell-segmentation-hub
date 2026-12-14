import {
  PROJECT_CARD_IMAGE_QUERY,
  projectCardPreviewUrl,
  withoutSegmentation,
} from './previews/projectCardImage';
import {
  collectProjectFiles,
  completeCleanup,
  discardPendingCleanup,
  recordPendingCleanup,
} from './accountFiles';
import { prisma } from '../db';
import {
  CreateProjectData,
  UpdateProjectData,
  ProjectQueryParams,
} from '../types/validation';
import { calculatePagination } from '../utils/response';
import { logger } from '../utils/logger';
import {
  coerceProjectType,
  INVALID_PROJECT_TYPE_MESSAGE,
} from '../types/validation';
import {
  canUseProjectType,
  hasModule,
  moduleForProjectType,
} from './moduleAccess';
import {
  MODEL_TYPE_COMPATIBILITY,
  resolveProjectModel,
  type KnownModelId,
} from '../constants/modelRegistry';
import { ApiError } from '../middleware/error';
import * as SharingService from './sharingService';
import { userProjectListWhere } from './projectListAccess';
import type { Project, Prisma, User } from '@prisma/client';

// Extended project type with metadata
export interface ProjectWithMeta extends Project {
  isOwned: boolean;
  isShared: boolean;
  owner: Pick<User, 'id' | 'email'>;
  // The folder the calling user has placed this project in, or null if at
  // their root level. Per-user — two users viewing the same shared project
  // may see different folderId values.
  folderId: string | null;
}

/**
 * Service for managing projects
 */
/**
 * Create a new project for a user
 */
export async function createProject(
  userId: string,
  data: CreateProjectData
): Promise<Project> {
  // A restricted type (MEDUSA) needs its module: refused with the
  // invalid-type message. Outside the try so the ApiError is not re-wrapped
  // below.
  if (!(await canUseProjectType(userId, data.type))) {
    throw ApiError.validationError(
      INVALID_PROJECT_TYPE_MESSAGE,
      'VALIDATION_ERROR'
    );
  }
  try {
    const project = await prisma.project.create({
      data: {
        title: data.title,
        description: data.description,
        type: data.type,
        userId: userId,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
          },
        },
        _count: {
          select: {
            images: true,
          },
        },
      },
    });

    logger.info(`Project created: ${project.id}`, 'ProjectService', {
      userId,
      projectId: project.id,
    });

    return project;
  } catch (error) {
    logger.error(
      'Failed to create project:',
      error as Error,
      'ProjectService',
      { userId, data }
    );
    throw error;
  }
}

/**
 * Get projects for a user with pagination and search (owned AND shared projects)
 */
export async function getUserProjects(
  userId: string,
  options: ProjectQueryParams
): Promise<{
  projects: ProjectWithMeta[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}> {
  try {
    const { page, limit, search, sortBy, sortOrder, folderId } = options;

    // Existence check only — `select` keeps this from fetching the whole User
    // row (passwordHash included) for a null test.
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) {
      throw new Error('User not found');
    }

    // Owned projects AND accepted shares. The dashboard's totals count the
    // same set (`getDashboardStats`), so both read the one definition.
    const where: Prisma.ProjectWhereInput = userProjectListWhere(userId);

    if (search) {
      const searchCondition = {
        OR: [
          { title: { contains: search } },
          { description: { contains: search } },
        ],
      };
      where.AND = [searchCondition];
    }

    // Folder placement filter (per-user). undefined = no filter;
    // "root" = projects without a placement row for this user;
    // <uuid> = projects with a placement row in this specific folder.
    if (folderId === 'root') {
      where.folderItems = { none: { userId } };
    } else if (folderId) {
      where.folderItems = { some: { userId, folderId } };
    }

    // Build order clause with type safety
    const allowedSortFields = ['createdAt', 'updatedAt', 'title'] as const;
    type AllowedSortField = (typeof allowedSortFields)[number];

    const orderBy: Prisma.ProjectOrderByWithRelationInput = {};
    if (allowedSortFields.includes(sortBy as AllowedSortField)) {
      // Narrow to the allow-listed union before using it as a key so the
      // property write can only ever target a known-safe field (no
      // prototype-pollution / arbitrary-property surface).
      const field: AllowedSortField = sortBy as AllowedSortField;
      orderBy[field] = sortOrder as Prisma.SortOrder;
    } else {
      // Default to createdAt if invalid field provided
      orderBy.createdAt = sortOrder as Prisma.SortOrder;
    }

    // Calculate pagination
    const total = await prisma.project.count({ where });
    const pagination = calculatePagination(page, limit, total);

    // Get projects with comprehensive metadata for project cards
    const projects = await prisma.project.findMany({
      where,
      orderBy,
      skip: pagination.offset,
      take: limit,
      include: {
        _count: {
          select: {
            images: true,
          },
        },
        images: PROJECT_CARD_IMAGE_QUERY,
        user: {
          select: {
            id: true,
            email: true,
          },
        },
        shares: {
          where: {
            sharedWithId: userId,
            status: 'accepted',
          },
          select: {
            id: true,
            status: true,
          },
        },
        // Caller's placement for this project, if any. There can be at most
        // one row per (userId, projectId) — enforced by the unique index on
        // project_folder_items.
        folderItems: {
          where: { userId },
          select: { folderId: true },
          take: 1,
        },
      },
    });

    // Get segmentation statistics for all projects in parallel
    const projectIds = projects.map(p => p.id);
    const segmentationStats = await prisma.image.groupBy({
      by: ['projectId', 'segmentationStatus'],
      where: {
        projectId: { in: projectIds },
      },
      _count: {
        id: true,
      },
    });

    // Create a map for quick lookup of segmentation stats
    const statsMap = new Map<string, Record<string, number>>();
    segmentationStats.forEach(stat => {
      if (!statsMap.has(stat.projectId)) {
        statsMap.set(stat.projectId, {});
      }
      const projectStats = statsMap.get(stat.projectId);
      if (projectStats) {
        projectStats[stat.segmentationStatus] = stat._count.id;
      }
    });

    // Add comprehensive metadata to each project
    const projectsWithMeta = projects.map(project => {
      const stats = statsMap.get(project.id) || {};
      const totalImages = project._count.images;
      const segmentedImages = stats.completed || 0;
      const processingImages = stats.processing || 0;
      const pendingImages = stats.pending || stats.no_segmentation || 0;
      const failedImages = stats.failed || 0;

      // Calculate completion percentage
      const completionPercentage =
        totalImages > 0 ? Math.round((segmentedImages / totalImages) * 100) : 0;

      // Generate proper thumbnail URL
      const latestImage = project.images[0];
      let thumbnailUrl = null;
      if (latestImage?.thumbnailPath) {
        // Ensure absolute URL for thumbnail
        thumbnailUrl = latestImage.thumbnailPath.startsWith('http')
          ? latestImage.thumbnailPath
          : `/uploads/${latestImage.thumbnailPath}`;
      } else if (latestImage?.id) {
        // Fallback to display endpoint
        thumbnailUrl = `/api/images/${latestImage.id}/display`;
      }

      return {
        ...project,
        // Same versioned preview as the grid card, so the dashboard shows the
        // segmentation and follows every edit without a request per card.
        previewUrl: projectCardPreviewUrl(project.images),
        isOwned: project.userId === userId,
        isShared: project.userId !== userId && project.shares.length > 0,
        owner: project.user,
        folderId: project.folderItems[0]?.folderId ?? null,
        // Enhanced project card metadata
        imageCount: totalImages,
        segmentedCount: segmentedImages,
        processingCount: processingImages,
        pendingCount: pendingImages,
        failedCount: failedImages,
        completionPercentage,
        thumbnailUrl,
        lastActivity: latestImage?.updatedAt || project.updatedAt,
        // Preserve original images array but enhance first image
        images: latestImage
          ? [
              {
                ...withoutSegmentation(latestImage),
                thumbnailUrl,
                displayUrl: `/api/images/${latestImage.id}/display`,
              },
            ]
          : [],
      };
    });

    logger.info(
      `Retrieved ${projectsWithMeta.length} projects for user`,
      'ProjectService',
      {
        userId,
        total,
        page,
        limit,
      }
    );

    return {
      projects: projectsWithMeta as ProjectWithMeta[],
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total: pagination.total,
        totalPages: pagination.totalPages,
      },
    };
  } catch (error) {
    logger.error(
      'Failed to get user projects:',
      error as Error,
      'ProjectService',
      { userId, options }
    );
    throw error;
  }
}

/**
 * Get a specific project by ID (with ownership and share access check)
 */
export async function getProjectById(
  projectId: string,
  userId: string
): Promise<
  | (Project & {
      _count: { images: number };
      folderId: string | null;
      // Part of the shape `getUserProjects` returns; declared here so the
      // single-project read answers it too. Without it the project page
      // cannot tell an owner from an accepted-share annotator.
      isOwned: boolean;
      isShared: boolean;
    })
  | null
> {
  try {
    // Check if user has access to this project (owner or shared)
    const accessCheck = await SharingService.hasProjectAccess(
      projectId,
      userId
    );
    if (!accessCheck.hasAccess) {
      return null;
    }

    const project = await prisma.project.findUnique({
      where: {
        id: projectId,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
          },
        },
        images: {
          select: {
            id: true,
            name: true,
            segmentationStatus: true,
            createdAt: true,
            fileSize: true,
            width: true,
            height: true,
            mimeType: true,
          },
        },
        _count: {
          select: {
            images: true,
          },
        },
        // The CALLER's placement for this project. At most one row per
        // (userId, projectId) — the unique index on `project_folder_items`
        // guarantees it — and it is per-user on purpose: a shared project can
        // be filed in a different folder by each person it reaches.
        //
        // `getUserProjects` has always selected this; the single-project read
        // did not, so the project page had no idea where its project lived and
        // its Back button could only go to the dashboard root. Requested
        // 2026-09-09: "would it be possible to be transferred back to the last
        // folder that I was in, instead of always to home?"
        folderItems: {
          where: { userId },
          select: { folderId: true },
          take: 1,
        },
      },
    });

    if (!project) {
      return null;
    }

    logger.info(`Retrieved project: ${project.id}`, 'ProjectService', {
      projectId,
      userId,
    });

    // Flattened to the same shape `getUserProjects` returns, so both reads
    // answer `folderId` and the frontend mapper needs no second case.
    //
    // `isOwned`/`isShared` are part of that shape and were missing here, which
    // is why the project page could not tell an owner from an accepted-share
    // annotator: it offered both of them the rename, type and model controls,
    // and `updateProject` (owner-only, `findFirst({ id, userId })`) answered
    // the annotator with a 404 after the click.
    return {
      ...project,
      isOwned: project.userId === userId,
      isShared: project.userId !== userId,
      folderId: project.folderItems[0]?.folderId ?? null,
    };
  } catch (error) {
    logger.error(
      'Failed to get project by ID:',
      error as Error,
      'ProjectService',
      { projectId, userId }
    );
    throw error;
  }
}

/**
 * Update a project (with ownership check - only owners can update)
 */
export async function updateProject(
  projectId: string,
  userId: string,
  data: UpdateProjectData
): Promise<Project | null> {
  try {
    // First check if project exists and user owns it (NOT just shared access)
    const existingProject = await prisma.project.findFirst({
      where: {
        id: projectId,
        userId: userId, // Only actual owner can update
      },
    });

    if (!existingProject) {
      return null; // Project not found or user is not the owner
    }

    // Switching TO a restricted type (MEDUSA) needs the module; refused with
    // the invalid-type message (the zod check of a truly unknown type answers
    // in its own shape, so this does not hide that the type exists).
    if (
      data.type !== undefined &&
      data.type !== existingProject.type &&
      !(await canUseProjectType(userId, data.type))
    ) {
      throw ApiError.validationError(
        INVALID_PROJECT_TYPE_MESSAGE,
        'VALIDATION_ERROR'
      );
    }

    // A project switched TO a restricted type must not stay shared with an
    // account that lacks the module: the share would hand them the module's
    // project without the grant. Pending link shares (no account yet) count
    // as not granted. The owner holds the module, so naming it leaks nothing.
    const restrictedModule =
      data.type !== undefined && data.type !== existingProject.type
        ? moduleForProjectType(data.type)
        : null;
    if (restrictedModule) {
      const shares = await prisma.projectShare.findMany({
        where: { projectId, status: { in: ['pending', 'accepted'] } },
        select: { sharedWithId: true, email: true },
      });
      for (const share of shares) {
        let recipientId = share.sharedWithId;
        if (!recipientId && share.email) {
          const u = await prisma.user.findUnique({
            where: { email: share.email },
            select: { id: true },
          });
          recipientId = u?.id ?? null;
        }
        if (!recipientId || !(await hasModule(recipientId, restrictedModule))) {
          throw ApiError.validationError(
            'This project is shared with accounts that cannot use this project type. Remove those shares first.',
            'VALIDATION_ERROR'
          );
        }
      }
    }

    // The model must be compatible with the type the project will HAVE once
    // this request lands — not necessarily the type it has now, since a single
    // PUT may carry both. Checking against the stored type would let
    // `{ type: 'wound', segmentationModel: 'segformer' }` through.
    const effectiveType = coerceProjectType(data.type ?? existingProject.type);

    if (data.segmentationModel != null) {
      const compatible = MODEL_TYPE_COMPATIBILITY[effectiveType];
      if (
        !(compatible as readonly string[]).includes(data.segmentationModel)
      ) {
        throw ApiError.validationError(
          `Model ${data.segmentationModel} není kompatibilní s typem projektu ${effectiveType}. Povolené modely: ${compatible.join(', ')}`,
          'MODEL_TYPE_INCOMPATIBLE'
        );
      }
    }

    // Changing the type strands whatever model was stored for the old one, so
    // it is cleared unless this same request names a replacement. Cleared to
    // NULL rather than to the new type's default literal: NULL means "follow
    // the default", so the row keeps tracking the registry, whereas writing
    // the literal would freeze today's default into it — the same reason the
    // migration deliberately backfills nothing.
    const typeChanged =
      data.type !== undefined && data.type !== existingProject.type;
    const segmentationModelUpdate =
      data.segmentationModel !== undefined
        ? { segmentationModel: data.segmentationModel }
        : typeChanged
          ? { segmentationModel: null }
          : {};

    // Update the project
    const updatedProject = await prisma.project.update({
      where: {
        id: projectId,
      },
      data: {
        title: data.title,
        description: data.description,
        ...(data.type !== undefined && { type: data.type }),
        // `undefined` means "not in this PATCH"; `null` means "clear the
        // calibration". Spreading on `!== undefined` keeps both, where a plain
        // assignment would wipe the scale on every title edit.
        ...(data.pixelSizeUm !== undefined && {
          pixelSizeUm: data.pixelSizeUm,
        }),
        ...segmentationModelUpdate,
        updatedAt: new Date(),
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
          },
        },
        _count: {
          select: {
            images: true,
          },
        },
      },
    });

    logger.info(`Project updated: ${projectId}`, 'ProjectService', {
      projectId,
      userId,
      data,
    });

    return updatedProject;
  } catch (error) {
    logger.error(
      'Failed to update project:',
      error as Error,
      'ProjectService',
      { projectId, userId, data }
    );
    throw error;
  }
}

/**
 * Set the project's "verified" flag — all annotations in the project have
 * been reviewed and passed. Deliberately gated on SHARE access
 * (SharingService.hasProjectAccess), NOT ownership: the owner AND any
 * accepted-share annotator may toggle it, unlike title/description/type
 * which stay owner-only (see updateProject's own userId check above).
 *
 * Stamps verifiedAt/verifiedBy for later auditability when marking verified;
 * clears both when un-marking so they never describe a stale reviewer.
 * Returns null when the caller has no access to the project (mapped to a
 * 404 by the controller, matching getProjectById's convention).
 */
export async function setVerified(
  projectId: string,
  userId: string,
  verified: boolean
): Promise<Project | null> {
  try {
    const accessCheck = await SharingService.hasProjectAccess(
      projectId,
      userId
    );
    if (!accessCheck.hasAccess) {
      return null;
    }

    const updatedProject = await prisma.project.update({
      where: { id: projectId },
      data: {
        verified,
        verifiedAt: verified ? new Date() : null,
        verifiedBy: verified ? userId : null,
      },
    });

    logger.info(`Project verified flag set: ${projectId}`, 'ProjectService', {
      projectId,
      userId,
      verified,
    });

    return updatedProject;
  } catch (error) {
    logger.error(
      'Failed to set project verified flag:',
      error as Error,
      'ProjectService',
      { projectId, userId, verified }
    );
    throw error;
  }
}

/**
 * Delete a project (with ownership check - only owners can delete)
 */
export async function deleteProject(
  projectId: string,
  userId: string
): Promise<(Project & { _count: { images: number } }) | null> {
  try {
    // First check if project exists and user owns it (NOT just shared access)
    const existingProject = await prisma.project.findFirst({
      where: {
        id: projectId,
        userId: userId, // Only actual owner can delete
      },
      include: {
        _count: {
          select: {
            images: true,
          },
        },
      },
    });

    if (!existingProject) {
      return null;
    }

    // The file list is read BEFORE the rows go - afterwards nothing records
    // which files were this project's.
    const files = await collectProjectFiles(projectId, userId);
    // ...and written to disk, so the clean-up survives a restart or a file
    // that will not go on the first attempt (`sweepPendingCleanups`).
    const manifest = await recordPendingCleanup(
      { kind: 'project', id: projectId },
      files
    );

    // Delete the project (the cascade removes its images and segmentations)
    try {
      await prisma.project.delete({
        where: {
          id: projectId,
        },
      });
    } catch (error) {
      await discardPendingCleanup(manifest);
      throw error;
    }

    // The cascade only reaches the database. Without this every still image
    // of a deleted project stayed on disk for good. After the commit and
    // never fatal: the project is gone either way.
    const removed = await completeCleanup(manifest, files);
    logger.info('Project files removed', 'ProjectService', {
      projectId,
      ...removed,
    });

    logger.info(`Project deleted: ${projectId}`, 'ProjectService', {
      projectId,
      userId,
      imagesCount: existingProject._count.images,
    });

    return existingProject;
  } catch (error) {
    logger.error(
      'Failed to delete project:',
      error as Error,
      'ProjectService',
      { projectId, userId }
    );
    throw error;
  }
}

/**
 * Get project statistics (allows both owners and shared users)
 */
export async function getProjectStats(
  projectId: string,
  userId: string
): Promise<{
  project: {
    id: string;
    title: string;
    createdAt: Date;
    updatedAt: Date;
  };
  images: {
    total: number;
    byStatus: {
      pending: number;
      processing: number;
      completed: number;
      failed: number;
    };
    totalFileSize: number;
  };
  segmentations: {
    total: number;
  };
  progress: {
    completionPercentage: number;
    completedImages: number;
    remainingImages: number;
  };
} | null> {
  try {
    // Check if user has access to this project (owner or shared)
    const accessCheck = await SharingService.hasProjectAccess(
      projectId,
      userId
    );
    if (!accessCheck.hasAccess) {
      return null;
    }

    // Four independent reads, one round trip. `select` on the project row
    // keeps `mtTypeLabels` (a Json column) and `description` out of a payload
    // that only reports four scalars.
    const [project, imageStats, totalFileSize, totalSegmentations] =
      await Promise.all([
        prisma.project.findUnique({
          where: { id: projectId },
          select: {
            id: true,
            title: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
        prisma.image.groupBy({
          by: ['segmentationStatus'],
          where: {
            projectId: projectId,
          },
          _count: {
            id: true,
          },
        }),
        prisma.image.aggregate({
          where: {
            projectId: projectId,
          },
          _sum: {
            fileSize: true,
          },
        }),
        prisma.segmentation.count({
          where: {
            image: {
              projectId: projectId,
            },
          },
        }),
      ]);

    if (!project) {
      return null;
    }

    // Transform image stats to a more usable format
    const segmentationStatusCounts: Record<string, number> = {};
    imageStats.forEach(stat => {
      segmentationStatusCounts[stat.segmentationStatus] = stat._count.id;
    });

    // `groupBy(segmentationStatus)` partitions every image row of the project,
    // so the per-status counts already sum to the project total. This used to
    // be a fifth query (`prisma.image.count({ where: { projectId } })`) asking
    // the same table the same question.
    const totalImages = imageStats.reduce(
      (sum, stat) => sum + stat._count.id,
      0
    );

    // Calculate completion percentage
    const completedCount = segmentationStatusCounts.completed || 0;
    const completionPercentage =
      totalImages > 0 ? Math.round((completedCount / totalImages) * 100) : 0;

    const stats = {
      project: {
        id: project.id,
        title: project.title,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
      },
      images: {
        total: totalImages,
        byStatus: {
          pending: segmentationStatusCounts.pending || 0,
          processing: segmentationStatusCounts.processing || 0,
          completed: segmentationStatusCounts.completed || 0,
          failed: segmentationStatusCounts.failed || 0,
        },
        // _sum.fileSize is BigInt | null — coerce so the JSON response
        // is a plain number (BigInt.toJSON in server.ts handles direct
        // BigInt values too, but explicit coercion keeps the shape stable).
        totalFileSize: Number(totalFileSize._sum.fileSize ?? 0n),
      },
      segmentations: {
        total: totalSegmentations,
      },
      progress: {
        completionPercentage,
        completedImages: completedCount,
        remainingImages: totalImages - completedCount,
      },
    };

    logger.info(`Retrieved project stats: ${projectId}`, 'ProjectService', {
      projectId,
      userId,
      stats,
    });

    return stats;
  } catch (error) {
    logger.error(
      'Failed to get project stats:',
      error as Error,
      'ProjectService',
      { projectId, userId }
    );
    throw error;
  }
}

/**
 * Everything the queue needs to know about a project before enqueuing it: the
 * model it should segment with, and its type (which decides whether the
 * hole-detection flag is honoured).
 *
 * Both in one lookup because the single-image enqueue path has no project row
 * in hand and would otherwise query twice for two scalar columns.
 *
 * The queue endpoints accept a `model` in the request body and the browser
 * always sends one, but a request that omits it must NOT fall back to a
 * hard-coded `'hrnet'` — that literal is compatible with exactly one of the
 * seven project types, so on the other six the worker rejects the job and
 * every image in the batch is marked failed. It is also the reason the column
 * exists: it is authoritative, and a server that ignores it makes it
 * authoritative only in the browser.
 *
 * `isOwned` is reported so the caller can decide whether to honour a `model`
 * supplied in the request body: only the owner may override.
 *
 * Returns `null` when the project does not exist, so the caller can keep
 * whatever not-found handling it already has rather than inventing a model for
 * a project it could not read.
 */
export async function getProjectSegmentationContext(
  projectId: string,
  userId: string
): Promise<{ model: KnownModelId; type: string; isOwned: boolean } | null> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { type: true, segmentationModel: true, userId: true },
  });

  if (!project) {
    return null;
  }

  // `resolveProjectModel` is total over the raw column, so the legacy-row case
  // lands on a default rather than throwing; `coerceProjectType` is applied
  // anyway to keep the narrowing visible at the boundary.
  return {
    model: resolveProjectModel(
      coerceProjectType(project.type),
      project.segmentationModel
    ),
    type: project.type,
    // The model is an OWNER-controlled property of the project. A shared
    // annotator may segment it, but must not pick the model it is segmented
    // with — otherwise the column the owner set is merely advisory for
    // everyone else, which is the opposite of the point of moving it there.
    isOwned: project.userId === userId,
  };
}
