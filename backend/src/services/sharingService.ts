import { PROJECT_CARD_IMAGE_QUERY } from './previews/projectCardImage';
import { v4 as uuidv4 } from 'uuid';
import { prisma } from '../db';
import { logger } from '../utils/logger';
import * as EmailService from './emailService';
import { User, ProjectShare, Project } from '@prisma/client';
import { ShareByEmailData, ShareByLinkData } from '../types/validation';
import { canUseProjectType, moduleForProjectType } from './moduleAccess';
import {
  generateShareInvitationSimpleHTML,
  generateShareInvitationSimpleText,
  getShareInvitationSimpleSubject,
} from '../templates/shareInvitationEmailSimple';

export interface ShareWithDetails extends ProjectShare {
  sharedWith?: User;
  project: Project;
  sharedBy: User;
}

/**
 * Share a project via email invitation
 */
export async function shareProjectByEmail(
  projectId: string,
  sharedById: string,
  data: ShareByEmailData
): Promise<ProjectShare> {
  try {
    // Check if project exists and user owns it
    const project = await prisma.project.findFirst({
      where: {
        id: projectId,
        userId: sharedById,
      },
      include: {
        user: true,
      },
    });

    if (!project) {
      throw new Error('Project not found or access denied');
    }

    // Check if user is trying to share with themselves
    if (project.user.email === data.email) {
      throw new Error('Cannot share project with yourself');
    }

    // Check if already accepted by this email (allow resending pending invitations)
    const existingAcceptedShare = await prisma.projectShare.findFirst({
      where: {
        projectId,
        email: data.email,
        status: 'accepted',
      },
    });

    if (existingAcceptedShare) {
      throw new Error('Project is already shared with this user');
    }

    // A restricted project type (MEDUSA) can only be shared by an owner who
    // still holds the module (a revoked owner gets the missing-project answer)
    // and with a REGISTERED account that holds it. ("Cannot share" maps to 400
    // in the controller.)
    if (!(await canUseProjectType(sharedById, project.type))) {
      throw new Error('Project not found or access denied');
    }
    if (moduleForProjectType(project.type) !== null) {
      const recipient = await prisma.user.findUnique({
        where: { email: data.email },
        select: { id: true },
      });
      if (!recipient || !(await canUseProjectType(recipient.id, project.type))) {
        throw new Error(
          'Cannot share this project: the recipient has no access to this project type'
        );
      }
    }

    // Generate unique share token
    const shareToken = uuidv4();

    // Create the share record
    const share = await prisma.projectShare.create({
      data: {
        projectId,
        sharedById,
        email: data.email,
        shareToken,
        status: 'pending',
      },
      include: {
        project: true,
        sharedBy: {
          include: {
            profile: true,
          },
        },
      },
    });

    // Send email invitation (fire-and-forget to prevent blocking)
    // Email is queued for background processing to avoid UTIA SMTP delays
    // FIXED: Call EmailService directly to avoid double wrapper causing duplicate sends
    void EmailService.sendEmail({
      to: share.email,
      subject: getShareInvitationSimpleSubject(
        share.project.title,
        ((share as Record<string, unknown>).locale as string) || 'en'
      ),
      html: generateShareInvitationSimpleHTML({
        projectTitle: share.project.title,
        sharedByEmail: share.sharedBy?.email || 'Unknown',
        acceptUrl: `${process.env.FRONTEND_URL}/share/accept/${share.shareToken}`,
        expiresAt: share.tokenExpiry
          ? new Date(share.tokenExpiry)
          : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        locale: ((share as Record<string, unknown>).locale as string) || 'en',
      }),
      text: generateShareInvitationSimpleText({
        projectTitle: share.project.title,
        sharedByEmail: share.sharedBy?.email || 'Unknown',
        acceptUrl: `${process.env.FRONTEND_URL}/share/accept/${share.shareToken}`,
        expiresAt: share.tokenExpiry
          ? new Date(share.tokenExpiry)
          : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        locale: ((share as Record<string, unknown>).locale as string) || 'en',
      }),
    }).catch(emailError => {
      logger.error(
        'Failed to send/queue share invitation email:',
        emailError as Error,
        'SharingService',
        { shareId: share.id, email: share.email }
      );
      // Email failed but user already got response - share link is still valid
    });

    logger.info(
      `Project shared via email: ${projectId} with ${data.email}`,
      'SharingService',
      {
        projectId,
        sharedById,
        email: data.email,
        shareId: share.id,
      }
    );

    return share;
  } catch (error) {
    logger.error(
      'Failed to share project by email:',
      error as Error,
      'SharingService',
      {
        projectId,
        sharedById,
        email: data.email,
      }
    );
    throw error;
  }
}

/**
 * Generate a shareable link for a project
 */
export async function shareProjectByLink(
  projectId: string,
  sharedById: string,
  data: ShareByLinkData = {}
): Promise<ProjectShare> {
  try {
    // Check if project exists and user owns it
    const project = await prisma.project.findFirst({
      where: {
        id: projectId,
        userId: sharedById,
      },
    });

    // A restricted type (MEDUSA): only an owner who still holds the module.
    if (!project || !(await canUseProjectType(sharedById, project.type))) {
      throw new Error('Project not found or access denied');
    }

    // Generate unique share token
    const shareToken = uuidv4();

    // Calculate expiry if specified
    let tokenExpiry = null;
    if (data.expiryHours) {
      tokenExpiry = new Date();
      tokenExpiry.setHours(tokenExpiry.getHours() + data.expiryHours);
    }

    // Create the share record
    const share = await prisma.projectShare.create({
      data: {
        projectId,
        sharedById,
        shareToken,
        tokenExpiry,
        status: 'pending', // Link shares start as pending until someone accepts them
      },
    });

    logger.info(`Project shared via link: ${projectId}`, 'SharingService', {
      projectId,
      sharedById,
      shareId: share.id,
      expiryHours: data.expiryHours,
    });

    return share;
  } catch (error) {
    logger.error(
      'Failed to share project by link:',
      error as Error,
      'SharingService',
      {
        projectId,
        sharedById,
      }
    );
    throw error;
  }
}

/**
 * Accept a share invitation via token
 */
export async function acceptShareInvitation(
  token: string,
  userId?: string
): Promise<{ share: unknown; needsLogin: boolean }> {
  try {
    // Find the share by token
    const share = await prisma.projectShare.findFirst({
      where: {
        shareToken: token,
        status: 'pending',
      },
      include: {
        project: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
              },
            },
          },
        },
        sharedBy: true,
      },
    });

    if (!share) {
      throw new Error('Invalid or expired share link');
    }

    // Check if token is expired
    if (share.tokenExpiry && new Date() > share.tokenExpiry) {
      await prisma.projectShare.update({
        where: { id: share.id },
        data: { status: 'expired' },
      });
      throw new Error('Share link has expired');
    }

    // If user is not logged in, return the share info but don't accept yet
    if (!userId) {
      return { share, needsLogin: true };
    }

    // A restricted project type (MEDUSA) does not exist for an account without
    // the module: answer as for an unknown link (the controller maps
    // "Invalid" to 404) rather than disclose the type. Applies to email and
    // link shares alike, and before the already-accepted shortcut below.
    if (!(await canUseProjectType(userId, share.project.type))) {
      throw new Error('Invalid or expired share link');
    }

    // Check if user already has access to this project
    const existingAcceptedShare = await prisma.projectShare.findFirst({
      where: {
        projectId: share.projectId,
        sharedWithId: userId,
        status: 'accepted',
      },
      include: {
        project: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
              },
            },
          },
        },
        sharedBy: true,
        sharedWith: true,
      },
    });

    if (existingAcceptedShare) {
      // User already has access, return the existing share with full data
      return { share: existingAcceptedShare, needsLogin: false };
    }

    // Find user by email if this was an email invitation
    let targetUser = null;
    if (share.email) {
      targetUser = await prisma.user.findUnique({
        where: { email: share.email },
      });

      if (!targetUser || targetUser.id !== userId) {
        throw new Error('This invitation is for a different email address');
      }
    }

    // Update the share to accepted and fetch complete data
    const updatedShare = await prisma.projectShare.update({
      where: { id: share.id },
      data: {
        status: 'accepted',
        sharedWithId: userId,
      },
      include: {
        project: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
              },
            },
          },
        },
        sharedBy: true,
        sharedWith: true,
      },
    });

    logger.info(`Share invitation accepted: ${share.id}`, 'SharingService', {
      shareId: share.id,
      projectId: share.projectId,
      userId,
      status: updatedShare.status,
      sharedWithId: updatedShare.sharedWithId,
    });

    return { share: updatedShare, needsLogin: false };
  } catch (error) {
    logger.error(
      'Failed to accept share invitation:',
      error as Error,
      'SharingService',
      {
        token,
      }
    );
    throw error;
  }
}

/**
 * Get all projects shared with a user
 */
export async function getSharedProjects(
  userId: string
): Promise<ShareWithDetails[]> {
  try {
    // Fetch user email once. `select` matters for the same reason it does in
    // hasProjectAccess below: the only consumer is `userEmail` in the debug
    // line, and the default shape ships the whole User row — password hash
    // included — on every dashboard load.
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });

    // Only fetch ACCEPTED shares where the user is the recipient
    // Removed the email condition as it was causing confusion
    const whereConditions = {
      sharedWithId: userId,
      status: 'accepted',
    };

    logger.debug(
      `Fetching shared projects for user ${userId}`,
      'SharingService',
      {
        userId,
        userEmail: user?.email,
        conditions: whereConditions,
      }
    );

    const shares = await prisma.projectShare.findMany({
      where: whereConditions,
      include: {
        project: {
          include: {
            _count: {
              select: { images: true },
            },
            images: PROJECT_CARD_IMAGE_QUERY,
            user: {
              select: {
                id: true,
                email: true,
              },
            },
          },
        },
        sharedBy: true,
        sharedWith: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    logger.debug(`Found ${shares.length} shares for user`, 'SharingService', {
      userId,
      shareCount: shares.length,
      shares: shares.map(s => ({
        id: s.id,
        projectId: s.projectId,
        hasProject: !!s.project,
        projectTitle: s.project?.title,
        sharedById: s.sharedById,
        sharedWithId: s.sharedWithId,
        status: s.status,
      })),
    });

    return shares as ShareWithDetails[];
  } catch (error) {
    logger.error(
      'Failed to get shared projects:',
      error as Error,
      'SharingService',
      {
        userId,
      }
    );
    throw error;
  }
}

/**
 * Get all shares for a specific project with enhanced details
 */
export async function getProjectShares(
  projectId: string,
  ownerId: string
): Promise<ShareWithDetails[]> {
  try {
    // Verify the user owns the project
    const project = await prisma.project.findFirst({
      where: {
        id: projectId,
        userId: ownerId,
      },
    });

    if (!project) {
      throw new Error('Project not found or access denied');
    }

    const shares = await prisma.projectShare.findMany({
      where: {
        projectId,
        status: { in: ['pending', 'accepted'] },
      },
      include: {
        project: true,
        sharedBy: true,
        sharedWith: true,
      },
      orderBy: [
        { status: 'asc' }, // accepted first, then pending
        { createdAt: 'desc' },
      ],
    });

    // Add share URL to each share for frontend display
    const sharesWithUrls = shares.map(share => ({
      ...share,
      shareUrl: `${process.env.FRONTEND_URL}/share/accept/${share.shareToken}`,
    }));

    return sharesWithUrls as ShareWithDetails[];
  } catch (error) {
    logger.error(
      'Failed to get project shares:',
      error as Error,
      'SharingService',
      {
        projectId,
        ownerId,
      }
    );
    throw error;
  }
}

/**
 * Revoke a project share (called by project owner)
 */
export async function revokeShare(
  shareId: string,
  ownerId: string
): Promise<void> {
  try {
    // Check if this is actually a request from the shared user to remove the project
    // First, try to find if the user is the one the project is shared with
    const shareAsRecipient = await prisma.projectShare.findFirst({
      where: {
        id: shareId,
        sharedWithId: ownerId,
        status: 'accepted',
      },
    });

    if (shareAsRecipient) {
      // User wants to remove a shared project from their list
      // Mark it as removed/declined by the recipient
      await prisma.projectShare.update({
        where: { id: shareId },
        data: { status: 'revoked' },
      });

      logger.info(
        `User removed shared project from their list: ${shareId}`,
        'SharingService',
        {
          shareId,
          userId: ownerId,
        }
      );
      return;
    }

    // Otherwise, verify the user owns the project (original revoke logic)
    const share = await prisma.projectShare.findFirst({
      where: {
        id: shareId,
        project: {
          userId: ownerId,
        },
      },
    });

    if (!share) {
      throw new Error('Share not found or access denied');
    }

    // Update share status to revoked
    await prisma.projectShare.update({
      where: { id: shareId },
      data: { status: 'revoked' },
    });

    logger.info(`Share revoked by owner: ${shareId}`, 'SharingService', {
      shareId,
      ownerId,
    });
  } catch (error) {
    logger.error('Failed to revoke share:', error as Error, 'SharingService', {
      shareId,
      ownerId,
    });
    throw error;
  }
}

/**
 * Whether the user may use the project: its owner, or a user it is shared
 * with by an accepted share (by user id or by e-mail). A database failure is
 * thrown, so a caller can answer it as the server error it is; use this one
 * where telling the owner "access denied" during an outage would mislead.
 */
export async function getProjectAccess(
  projectId: string,
  userId: string
): Promise<{ hasAccess: boolean; isOwner: boolean; shareId?: string }> {
  logger.debug('Project access check', 'SharingService', {
    projectId,
    userId,
  });

  // Check if user is the owner. `select` matters here: this runs on
  // effectively every authorized request and the row is only used as a
  // boolean, so there is no reason to pull title, description and the rest
  // of the metadata across the wire.
  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      userId,
    },
    select: { id: true },
  });

  logger.debug('Owner check result', 'SharingService', {
    projectId,
    userId,
    isOwner: !!project,
  });

  if (project) {
    logger.debug(
      'User is project owner - granting access',
      'SharingService',
      {
        projectId,
        userId,
      }
    );
    return { hasAccess: true, isOwner: true };
  }

  // Check if project is shared with user. `select` matters: only `email` is
  // read below, and this runs on effectively every authorized request, so
  // the default would ship the whole User row -- passwordHash included --
  // across the wire each time.
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true },
  });
  logger.debug('User lookup result', 'SharingService', {
    projectId,
    userId,
    foundUser: !!user,
  });

  if (!user) {
    logger.debug('User not found in database', 'SharingService', {
      projectId,
      userId,
    });
    return { hasAccess: false, isOwner: false };
  }

  // Check direct shares first
  logger.debug('Checking for project shares', 'SharingService', {
    projectId,
    userId,
    userEmail: user.email,
  });

  const share = await prisma.projectShare.findFirst({
    where: {
      projectId,
      status: 'accepted',
      OR: [{ sharedWithId: userId }, { email: user.email }],
    },
  });

  logger.debug('Share lookup result', 'SharingService', {
    projectId,
    userId,
    foundShare: !!share,
    shareId: share?.id,
  });

  if (share) {
    logger.debug('Found accepted share - granting access', 'SharingService', {
      projectId,
      userId,
      shareId: share.id,
    });
    return { hasAccess: true, isOwner: false, shareId: share.id };
  }

  // Diagnostic only: the sole consumer is `totalShares` in the debug line
  // below, and this runs on the access-denied path of every request. `count`
  // gives the identical number without materialising every share row.
  const totalShares = await prisma.projectShare.count({
    where: {
      projectId,
    },
  });

  logger.debug('All shares for this project', 'SharingService', {
    projectId,
    totalShares,
  });

  // No need for separate ShareLink check - all accepted shares are already checked above
  logger.debug(
    'No access granted - no ownership or accepted shares found',
    'SharingService',
    {
      projectId,
      userId,
    }
  );

  return { hasAccess: false, isOwner: false };
}

/**
 * Check if user has access to a project (owner or shared with). A database
 * failure is logged and answered as no access; see getProjectAccess.
 */
export async function hasProjectAccess(
  projectId: string,
  userId: string
): Promise<{ hasAccess: boolean; isOwner: boolean; shareId?: string }> {
  try {
    return await getProjectAccess(projectId, userId);
  } catch (error) {
    logger.error(
      'Exception in hasProjectAccess:',
      error as Error,
      'SharingService',
      {
        projectId,
        userId,
      }
    );
    return { hasAccess: false, isOwner: false };
  }
}

/**
 * Validate a share token and return share info
 */
export async function validateShareToken(
  token: string
): Promise<unknown | null> {
  try {
    const share = await prisma.projectShare.findFirst({
      where: {
        shareToken: token,
        status: { in: ['pending', 'accepted'] },
      },
      include: {
        project: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
              },
            },
          },
        },
        sharedBy: true,
      },
    });

    if (!share) {
      return null;
    }

    // Check if token is expired
    if (share.tokenExpiry && new Date() > share.tokenExpiry) {
      await prisma.projectShare.update({
        where: { id: share.id },
        data: { status: 'expired' },
      });
      return null;
    }

    return share;
  } catch (error) {
    logger.error(
      'Failed to validate share token:',
      error as Error,
      'SharingService',
      {
        token,
      }
    );
    return null;
  }
}

/**
 * REMOVED: sendShareInvitationEmail() helper function
 *
 * This function was causing duplicate emails due to double promise chain wrapper:
 * 1. Outer call: sendShareInvitationEmail().then().catch() (line 85)
 * 2. Inner call: EmailService.sendEmail().then().catch() (line 789)
 *
 * Combined with auto-queue for UTIA SMTP, this created a scenario where emails
 * could be queued and sent multiple times, especially if SMTP timeouts occurred.
 *
 * FIX: Call EmailService.sendEmail() directly from shareProjectByEmail() (line 86)
 * EmailService handles all queueing, retries, logging, and deduplication internally.
 */
