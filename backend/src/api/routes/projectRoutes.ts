import { Router } from 'express';
import {
  createProject,
  getProjects,
  getProject,
  updateProject,
  deleteProject,
  setProjectVerified,
  getProjectStats,
  getMtTypeLabels,
  putMtTypeLabels,
  deleteMtTypeLabel,
  getVideoTracking,
} from '../controllers/projectController';
import { authenticate } from '../../middleware/auth';
import {
  validateBody,
  validateQuery,
  validateParams,
} from '../../middleware/validation';
import {
  cacheMiddleware,
  conditionalCache,
  cacheInvalidationMiddleware,
} from '../../middleware/cache';
import { CacheService } from '../../services/cacheService';
import {
  createProjectSchema,
  updateProjectSchema,
  projectQuerySchema,
  projectIdSchema,
  projectLabelParamsSchema,
  mtTypeLabelsPutSchema,
  setProjectVerifiedSchema,
} from '../../types/validation';
import imageRoutes from './imageRoutes';

const router = Router();

// All project routes require authentication (email verification disabled for development)
router.use(authenticate);
// router.use(requireEmailVerification); // Temporarily disabled for development

/**
 * POST /api/projects
 * Create a new project
 */
router.post('/', validateBody(createProjectSchema), createProject);

/**
 * GET /api/projects
 * Get user projects with pagination and search (cached for 5 minutes)
 */
router.get(
  '/',
  validateQuery(projectQuerySchema),
  conditionalCache.userSpecific(CacheService.TTL_PRESETS.SHORT),
  getProjects
);

/**
 * GET /api/projects/:id
 * Get a specific project by ID (cached for 10 minutes)
 */
router.get(
  '/:id',
  validateParams(projectIdSchema),
  cacheMiddleware({
    ttl: CacheService.TTL_PRESETS.DATABASE_QUERY,
    namespace: 'project',
    keyGenerator: req => `${req.user?.id}:${req.params.id}`,
  }),
  getProject
);

/**
 * PUT /api/projects/:id
 * Update a project (invalidates related caches)
 */
router.put(
  '/:id',
  validateParams(projectIdSchema),
  validateBody(updateProjectSchema),
  cacheInvalidationMiddleware(req => [
    `project:${req.params.id}:*`,
    `projects:user:${req.user?.id}:*`,
    `stats:user:${req.user?.id}:*`,
  ]),
  updateProject
);

/**
 * DELETE /api/projects/:id
 * Delete a project (invalidates related caches)
 */
router.delete(
  '/:id',
  validateParams(projectIdSchema),
  cacheInvalidationMiddleware(req => [
    `project:${req.params.id}:*`,
    `projects:user:${req.user?.id}:*`,
    `stats:user:${req.user?.id}:*`,
  ]),
  deleteProject
);

/**
 * PATCH /api/projects/:id/verified
 * Toggle "all annotations reviewed and passed". Dedicated endpoint (not a
 * widened PUT /:id) so owner-only editing of title/description/type is
 * preserved: the owner AND an accepted-share annotator may both call this
 * one (see ProjectService.setVerified — gated on share access, not
 * ownership).
 */
router.patch(
  '/:id/verified',
  validateParams(projectIdSchema),
  validateBody(setProjectVerifiedSchema),
  cacheInvalidationMiddleware(req => [
    `project:${req.params.id}:*`,
    `projects:user:${req.user?.id}:*`,
  ]),
  setProjectVerified
);

/**
 * GET /api/projects/:id/stats
 * Get project statistics
 */
router.get('/:id/stats', validateParams(projectIdSchema), getProjectStats);

/**
 * GET /api/projects/:id/video-tracking
 * Videos that still owe cross-frame tracking, or whose tracking failed.
 */
router.get(
  '/:id/video-tracking',
  validateParams(projectIdSchema),
  getVideoTracking
);

/**
 * Microtubule type-label palette (SSOT for user-defined tubulin "type" labels).
 * GET reads the palette; PUT replaces it (create/rename/reorder); DELETE removes
 * one label and nulls its references across the project's frames.
 */
router.get(
  '/:id/mt-type-labels',
  validateParams(projectIdSchema),
  getMtTypeLabels
);
router.put(
  '/:id/mt-type-labels',
  validateParams(projectIdSchema),
  validateBody(mtTypeLabelsPutSchema),
  putMtTypeLabels
);
router.delete(
  '/:id/mt-type-labels/:labelId',
  // Must validate BOTH params — projectIdSchema alone would strip `labelId`
  // off req.params (validateParams replaces params with the parsed object).
  validateParams(projectLabelParamsSchema),
  deleteMtTypeLabel
);

// Mount image routes
router.use('/', imageRoutes);

export default router;
