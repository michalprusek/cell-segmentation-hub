import type { Prisma } from '@prisma/client';

/**
 * The projects a user's project list shows: the ones they own and the ones
 * shared with them that they accepted.
 *
 * ONE definition on purpose. The dashboard's totals (`getDashboardStats`) must
 * count exactly the projects the dashboard lists (`getUserProjects`); two
 * copies of this filter would let the "Projects" tile disagree with the grid
 * beside it the first time one of them changes.
 *
 * Dependency-free (types only), so `userService` can import it without pulling
 * in `projectService` and its sharing / e-mail imports.
 */
export function userProjectListWhere(userId: string): Prisma.ProjectWhereInput {
  return {
    OR: [
      { userId },
      {
        shares: {
          some: {
            sharedWithId: userId,
            status: 'accepted',
          },
        },
      },
    ],
  };
}
