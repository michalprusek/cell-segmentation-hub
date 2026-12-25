import { prisma } from '../db';
import { logger } from '../utils/logger';
import { userProjectListWhere } from './projectListAccess';
import { listModules } from './moduleAccess';

export interface UserStats {
  totalProjects: number;
  totalImages: number;
  totalSegmentations: number;
  storageUsed: string;
  storageUsedBytes: number;
  imagesUploadedToday: number;
  processedImages: number;
}

/**
 * The four numbers of the dashboard's statistics strip, over the projects the
 * dashboard lists (owned + accepted shares, `userProjectListWhere`).
 */
export interface DashboardStats {
  projectCount: number;
  /** Gallery rows: standalone images and video frames, never a video container. */
  imageCount: number;
  /** Of those, the ones whose segmentation finished (`DASHBOARD_PROCESSED_STATUSES`). */
  processedImageCount: number;
  /** Of those, the ones created at or after the caller's `since` instant. */
  uploadedSinceCount: number;
}

/**
 * Statuses the dashboard counts as processed. Both are written today:
 * `completed` by the ML result path, `segmented` by the queue's batch path
 * (`queueService.ts`), so counting only one of them undercounts.
 */
export const DASHBOARD_PROCESSED_STATUSES = ['completed', 'segmented'];

export interface UserProfile {
  id: string;
  email: string;
  firstName?: string;
  lastName?: string;
  /** What Settings and the profile page show and edit. The settings form sends
   *  all of its fields on every save, so a field missing here comes up empty
   *  and the next save erases it. */
  username?: string;
  organization?: string;
  bio?: string;
  location?: string;
  title?: string;
  isEmailVerified: boolean;
  /**
   * Platform administrator. Carried on the profile because `/auth/profile` is
   * the one call the SPA makes on every cold load, and the admin entry point
   * has to be renderable from it without a second round-trip. It is a HINT
   * for rendering only — every admin route re-checks the flag server-side
   * (`requireAdmin`), so flipping it in devtools buys nothing.
   */
  isAdmin: boolean;
  /**
   * Restricted modules this account holds (`user_module_access`), e.g.
   * `['medusa']`. A rendering hint for the project-type pickers; the server
   * re-checks the grant on create, type switch, share and segmentation
   * (`services/moduleAccess.ts`).
   */
  modules: string[];
  language: string;
  theme: string;
  avatarUrl?: string | null;
  createdAt: string;
  lastLoginAt?: string;
  settings: {
    notifications: {
      email: boolean;
      push: boolean;
      segmentationComplete: boolean;
      projectShared: boolean;
    };
  };
  stats: UserStats;
}

export interface StorageStats {
  totalUsed: string;
  totalUsedBytes: number;
  breakdown: {
    images: string;
    thumbnails: string;
    exports: string;
  };
  quota: string;
  quotaBytes: number;
  usagePercentage: number;
}

/**
 * Get user profile with real database data
 */
export async function getUserProfile(
  userId: string
): Promise<UserProfile | null> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: true,
        _count: {
          select: {
            projects: true,
          },
        },
      },
    });

    if (!user) {
      return null;
    }

    // Get user statistics
    const stats = await getUserStats(userId);
    const modules = await listModules(userId);

    const profile: UserProfile = {
      id: user.id,
      email: user.email,
      firstName: user.profile?.title?.split(' ')[0],
      lastName: user.profile?.title?.split(' ').slice(1).join(' '),
      username: user.profile?.username ?? undefined,
      organization: user.profile?.organization ?? undefined,
      bio: user.profile?.bio ?? undefined,
      location: user.profile?.location ?? undefined,
      title: user.profile?.title ?? undefined,
      isEmailVerified: user.emailVerified,
      isAdmin: user.isAdmin,
      modules,
      // Fallback for a legacy row with no profile at all. English, not
      // Czech — the client treats whatever this endpoint returns as an
      // explicit preference and pins it, so a Czech fallback silently
      // overrode the browser language of every such account.
      language: user.profile?.preferredLang || 'en',
      theme: user.profile?.preferredTheme || 'light',
      avatarUrl: user.profile?.avatarUrl || null, // Include avatar URL from profile
      createdAt: user.createdAt.toISOString(),
      lastLoginAt: undefined, // TODO: Track last login in sessions
      settings: {
        notifications: {
          email: user.profile?.emailNotifications || true,
          push: false,
          segmentationComplete: true,
          projectShared: true,
        },
      },
      stats,
    };

    return profile;
  } catch (error) {
    logger.error('Failed to get user profile:', error as Error, 'UserService', {
      userId,
    });
    throw error;
  }
}

/**
 * Get comprehensive user statistics from database
 */
export async function getUserStats(userId: string): Promise<UserStats> {
  try {
    // Day boundary for the `imagesUploadedToday` count below. It is the only
    // one of the six queries with a date predicate; the other five are
    // independent unsynchronised reads.
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    // Six independent queries. Awaited one at a time this cost their sum on
    // the profile and dashboard path.
    const [
      totalProjects,
      totalImages,
      totalSegmentations,
      processedImages,
      imagesUploadedToday,
      storageStats,
    ] = await Promise.all([
      // Owned projects only
      prisma.project.count({ where: { userId } }),
      prisma.image.count({ where: { project: { userId } } }),
      prisma.segmentation.count({
        where: { image: { project: { userId } } },
      }),
      prisma.image.count({
        where: { project: { userId }, segmentationStatus: 'completed' },
      }),
      prisma.image.count({
        where: {
          project: { userId },
          createdAt: { gte: today, lt: tomorrow },
        },
      }),
      calculateUserStorage(userId),
    ]);

    return {
      totalProjects,
      totalImages,
      totalSegmentations,
      storageUsed: storageStats.totalUsed,
      storageUsedBytes: storageStats.totalUsedBytes,
      imagesUploadedToday,
      processedImages,
    };
  } catch (error) {
    logger.error('Failed to get user stats:', error as Error, 'UserService', {
      userId,
    });
    throw error;
  }
}

/**
 * The dashboard's totals in four COUNT queries.
 *
 * Replaces a client-side walk that asked for every project's images, page by
 * page and all projects at once: one request per project, 361 at once for a
 * user with 361 projects, which nginx's per-address limit (30 r/s, burst 80)
 * answered with 503 and the client then retried up to three times. Measured in
 * the production nginx log on 2026-12-03 07:56 UTC (one client, two dashboard
 * loads): 2 166 such requests within a minute, 1 715 answered 503, and the
 * user's other requests (project list, project page) rejected with them.
 *
 * The counts keep the walk's definitions: the projects of the project list,
 * gallery rows only (`isVideoContainer: false`, as `GET /projects/:id/images`
 * filters), processed = `DASHBOARD_PROCESSED_STATUSES`, "uploaded today" = rows
 * created at or after `since`, the caller's local midnight (the server cannot
 * know the browser's time zone). The walk also stopped at 40 pages of 50 per
 * project; these counts have no such cap.
 */
export async function getDashboardStats(
  userId: string,
  since: Date
): Promise<DashboardStats> {
  const projectWhere = userProjectListWhere(userId);
  const imageWhere = { project: projectWhere, isVideoContainer: false };

  const [projectCount, imageCount, processedImageCount, uploadedSinceCount] =
    await Promise.all([
      prisma.project.count({ where: projectWhere }),
      prisma.image.count({ where: imageWhere }),
      prisma.image.count({
        where: {
          ...imageWhere,
          segmentationStatus: { in: DASHBOARD_PROCESSED_STATUSES },
        },
      }),
      prisma.image.count({
        where: { ...imageWhere, createdAt: { gte: since } },
      }),
    ]);

  return { projectCount, imageCount, processedImageCount, uploadedSinceCount };
}

/**
 * Calculate user storage usage from database and file system
 */
export async function calculateUserStorage(
  userId: string
): Promise<StorageStats> {
  try {
    // Get file sizes from database
    const imagesSizeResult = await prisma.image.aggregate({
      where: {
        project: {
          userId,
        },
      },
      _sum: {
        fileSize: true,
      },
    });

    // _sum.fileSize is BigInt | null since the column moved to BigInt
    // — coerce to number for the downstream Math.floor / percentage math.
    const totalImageBytes = Number(imagesSizeResult._sum.fileSize ?? 0n);

    // Estimate thumbnail sizes (typically 10-20% of original)
    const estimatedThumbnailBytes = Math.floor(totalImageBytes * 0.15);

    // Estimate export sizes (TODO: track exports in database)
    const estimatedExportBytes = Math.floor(totalImageBytes * 0.05);

    const totalUsedBytes =
      totalImageBytes + estimatedThumbnailBytes + estimatedExportBytes;

    // Convert to human readable format
    const formatBytes = (bytes: number): string => {
      if (bytes === 0) {
        return '0 B';
      }
      const k = 1024;
      const sizes = ['B', 'KB', 'MB', 'GB'];
      const i = Math.floor(Math.log(bytes) / Math.log(k));
      return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    };

    const quota = 1024 * 1024 * 1024; // 1GB default quota
    const usagePercentage =
      totalUsedBytes > 0
        ? Math.round((totalUsedBytes / quota) * 100 * 100) / 100
        : 0;

    return {
      totalUsed: formatBytes(totalUsedBytes),
      totalUsedBytes,
      breakdown: {
        images: formatBytes(totalImageBytes),
        thumbnails: formatBytes(estimatedThumbnailBytes),
        exports: formatBytes(estimatedExportBytes),
      },
      quota: formatBytes(quota),
      quotaBytes: quota,
      usagePercentage,
    };
  } catch (error) {
    logger.error(
      'Failed to calculate user storage:',
      error as Error,
      'UserService',
      { userId }
    );
    throw error;
  }
}

/**
 * Get user activity log
 */
export async function getUserActivity(
  userId: string,
  limit = 10,
  offset = 0
): Promise<{
  items: unknown[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
    hasMore: boolean;
  };
}> {
  try {
    // For now, we'll construct activity from database events
    // TODO: Implement proper activity logging

    // Three independent reads — no data dependency between them, so one round
    // trip rather than three.
    //
    // `select` on the segmentation read is load-bearing, not tidiness: the
    // previous `include: { image: … }` narrowed the RELATION but left the
    // Segmentation row itself unnarrowed, so every one of the five rows
    // dragged `polygons` — the JSON-as-TEXT blob that holds a whole frame's
    // geometry — across the wire for an activity line that reads only
    // `id`, `model` and `createdAt`.
    const [recentProjects, recentImages, recentSegmentations] =
      await Promise.all([
        prisma.project.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          take: 3,
          select: {
            id: true,
            title: true,
            createdAt: true,
          },
        }),
        prisma.image.findMany({
          where: {
            project: {
              userId,
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: {
            id: true,
            name: true,
            createdAt: true,
            project: {
              select: {
                title: true,
              },
            },
          },
        }),
        prisma.segmentation.findMany({
          where: {
            image: {
              project: {
                userId,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: {
            id: true,
            model: true,
            createdAt: true,
            image: {
              select: {
                name: true,
              },
            },
          },
        }),
      ]);

    // Construct activity items
    const activities: Array<{
      id: string;
      type: string;
      description: string;
      timestamp: string;
    }> = [];

    recentProjects.forEach((project, _index) => {
      activities.push({
        id: `project_${project.id}`,
        type: 'project_created',
        description: `Created project "${project.title}"`,
        timestamp: project.createdAt.toISOString(),
      });
    });

    recentImages.forEach((image, _index) => {
      activities.push({
        id: `image_${image.id}`,
        type: 'image_uploaded',
        description: `Uploaded image "${image.name}" to project "${image.project.title}"`,
        timestamp: image.createdAt.toISOString(),
      });
    });

    recentSegmentations.forEach((segmentation, _index) => {
      activities.push({
        id: `segmentation_${segmentation.id}`,
        type: 'segmentation_completed',
        description: `Completed segmentation for "${segmentation.image.name}" using ${segmentation.model} model`,
        timestamp: segmentation.createdAt.toISOString(),
      });
    });

    // Sort by timestamp and apply pagination
    activities.sort(
      (a, b) =>
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
    const paginatedActivities = activities.slice(offset, offset + limit);

    return {
      items: paginatedActivities,
      pagination: {
        total: activities.length,
        limit,
        offset,
        hasMore: offset + limit < activities.length,
      },
    };
  } catch (error) {
    logger.error(
      'Failed to get user activity:',
      error as Error,
      'UserService',
      { userId }
    );
    throw error;
  }
}

/**
 * Update user profile
 */
export async function updateUserProfile(
  userId: string,
  updates: Record<string, unknown>
): Promise<{ success: boolean }> {
  try {
    // Update user table if email is being changed
    if (updates.email) {
      await prisma.user.update({
        where: { id: userId },
        data: { email: updates.email },
      });
    }

    // Update or create profile
    const profileData: Record<string, unknown> = {};

    if (updates.firstName || updates.lastName) {
      profileData.title =
        `${updates.firstName || ''} ${updates.lastName || ''}`.trim();
    }

    if (updates.language) {
      profileData.preferredLang = updates.language;
    }

    if (updates.theme) {
      profileData.preferredTheme = updates.theme;
    }

    if (updates.notifications && typeof updates.notifications === 'object') {
      const notifications = updates.notifications as Record<string, unknown>;
      if (notifications.email !== undefined) {
        profileData.emailNotifications = notifications.email;
      }
    }

    if (Object.keys(profileData).length > 0) {
      await prisma.profile.upsert({
        where: { userId },
        update: profileData,
        create: {
          userId,
          ...profileData,
        },
      });
    }

    logger.info('User profile updated:', 'UserService', { userId, updates });
    return { success: true };
  } catch (error) {
    logger.error(
      'Failed to update user profile:',
      error as Error,
      'UserService',
      { userId, updates }
    );
    throw error;
  }
}
