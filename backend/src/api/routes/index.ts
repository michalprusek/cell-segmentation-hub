import {
  Express,
  Request,
  Response,
  NextFunction,
  RequestHandler,
} from 'express';
import { logger } from '../../utils/logger';
import adminRoutes from './adminRoutes';
import authRoutes from './authRoutes';
import projectRoutes from './projectRoutes';
import imageRoutes from './imageRoutes';
import imageDisplaySettingsRoutes from './imageDisplaySettingsRoutes';
import { segmentationRoutes } from './segmentationRoutes';
import { kymographRoutes } from './kymographRoutes';
import { kymographPreviewRoutes } from './kymographPreviewRoutes';
import { queueRoutes } from './queueRoutes';
import { exportRoutes } from './exportRoutes';
import sharingRoutes from './sharingRoutes';
import testEmailRoutes from './testEmailRoutes';
import mlRoutes from './mlRoutes';
import userRoutes from './userRoutes';
import healthRoutes from './healthRoutes';
import feedbackRoutes from './feedbackRoutes';
import projectFolderRoutes from './projectFolderRoutes';
import { essaysRoutes } from './essaysRoutes';
import segmenterRoutes from './segmenterRoutes';
import apiKeyRoutes from './apiKeyRoutes';
import v1Routes from '../v1';

interface RouteInfo {
  path: string;
  method: string;
  description?: string;
  authenticated?: boolean;
}

export const routeRegistry: RouteInfo[] = [];

// Global endpoint stats with memory management
const MAX_ENDPOINTS = 1000;
const ENDPOINT_TTL = 24 * 60 * 60 * 1000; // 24 hours in milliseconds

const globalEndpointStats = new Map<
  string,
  {
    calls: number;
    lastCalled: Date;
    lastSeen: number; // timestamp for eviction
    avgResponseTime: number;
    errors: number;
    totalResponseTime: number;
  }
>();

/**
 * Registruje route do centrálního registru
 */
export function registerRoute(info: RouteInfo): void {
  routeRegistry.push(info);
}

/**
 * Nastaví všechny API routes
 */
export function setupRoutes(app: Express): void {
  // Registrace routes
  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  // Admin support surface: the registered-user list plus the impersonation
  // start/stop transitions. Every route inside is behind `authenticate`, and
  // all but the stop transition behind `requireAdmin` as well.
  app.use('/api/admin', adminRoutes);

  app.use('/api/users', userRoutes);
  // API keys are MANAGED here, with the session cookie, and USED on /api/v1.
  app.use('/api/api-keys', apiKeyRoutes);
  // The public, API-key-authenticated surface. Mounted before the routers
  // below that sit on bare `/api` or apply a blanket cookie `authenticate`,
  // so a `/api/v1` request can only ever be answered by its own router.
  app.use('/api/v1', v1Routes);
  // IMPORTANT: exportRoutes and sharingRoutes must be registered BEFORE
  // projectRoutes/imageRoutes. They expose paths shaped like
  // /api/projects/:projectId/... that need a public ?token= query-auth
  // path (the export download). projectRoutes/imageRoutes apply a global
  // `router.use(authenticate)` to their entire router, so if Express
  // enters them first it 401s on any request without an Authorization
  // header — even ones that were meant for the public export download.
  // Registering exportRoutes first lets Express match the download route
  // there and run its downloadTokenAuth (which honours ?token=) before the
  // project router's blanket auth.
  app.use('/api', exportRoutes); // Export routes
  app.use('/api', sharingRoutes); // Sharing routes
  // Automated Essays (batch MT assay). Registered here (before the blanket-auth
  // project routers) so its download route's downloadTokenAuth ?token= path is
  // reached first, matching the export-download precedent above.
  app.use('/api', essaysRoutes);
  app.use('/api/projects', projectRoutes);
  app.use('/api/projects', imageRoutes);
  // Before imageRoutes, whose `router.use(authenticate)` would otherwise be
  // entered first. It authenticates per route, so the public /display and
  // /frame-data paths pass through it untouched.
  app.use('/api/images', imageDisplaySettingsRoutes);
  app.use('/api/images', imageRoutes); // Direct image routes
  app.use('/api/segmentation', segmentationRoutes);
  app.use('/api/kymographs', kymographRoutes);
  app.use('/api/kymographs', kymographPreviewRoutes);
  app.use('/api/queue', queueRoutes);
  app.use('/api/ml', mlRoutes); // ML service routes
  app.use('/api/feedback', feedbackRoutes); // User-submitted bug reports + feature requests
  app.use('/api/folders', projectFolderRoutes); // Per-user project folder hierarchy
  app.use('/api/segmenter', segmenterRoutes); // Few-shot AL polygon annotation module (P0)

  // Test email routes (enabled in all environments for debugging)
  app.use('/api/test-email', testEmailRoutes);

  // Manuální registrace známých routes
  registerKnownRoutes();

  // Endpoint pro seznam všech routes
  app.get('/api/endpoints', (req, res) => {
    res.json({
      success: true,
      data: {
        endpoints: routeRegistry,
        count: routeRegistry.length,
      },
      message: 'Seznam všech API endpoints',
    });
  });

  // Endpoint pro zdravotní stav všech endpoints
  app.get('/api/health/endpoints', async (req, res) => {
    const endpointHealth = await checkEndpointsHealth();
    res.json({
      success: true,
      data: endpointHealth,
      message: 'Zdravotní stav všech endpoints',
    });
  });

  logger.info(`📍 Registered ${routeRegistry.length} API endpoints`);

  // Výpis všech registrovaných routes při startu
  if (process.env.NODE_ENV === 'development') {
    logRegisteredRoutes();
  }
}

/**
 * Manuálně registruje známé routes
 * NOTE: Automatic route inspection would require runtime analysis of Express router
 * Current manual approach ensures accurate documentation and control
 */
function registerKnownRoutes(): void {
  // Health endpoints
  registerRoute({
    path: '/health',
    method: 'GET',
    description: 'Kontrola zdraví serveru',
    authenticated: false,
  });

  registerRoute({
    path: '/api/endpoints',
    method: 'GET',
    description: 'Seznam všech API endpoints',
    authenticated: false,
  });

  registerRoute({
    path: '/api/health/endpoints',
    method: 'GET',
    description: 'Zdravotní stav všech endpoints',
    authenticated: false,
  });

  // Auth endpoints
  registerRoute({
    path: '/api/auth/register',
    method: 'POST',
    description: 'Registrace nového uživatele',
    authenticated: false,
  });

  registerRoute({
    path: '/api/auth/login',
    method: 'POST',
    description: 'Přihlášení uživatele',
    authenticated: false,
  });

  registerRoute({
    path: '/api/auth/refresh',
    method: 'POST',
    description: 'Obnovení access tokenu',
    authenticated: false,
  });

  registerRoute({
    path: '/api/auth/logout',
    method: 'POST',
    description: 'Odhlášení uživatele',
    authenticated: true,
  });

  // Admin endpoints
  registerRoute({
    path: '/api/admin/users',
    method: 'GET',
    description: 'Seznam registrovaných uživatelů (administrátor)',
    authenticated: true,
  });

  registerRoute({
    path: '/api/admin/impersonate/:userId',
    method: 'POST',
    description: 'Přihlášení za vybraného uživatele (administrátor)',
    authenticated: true,
  });

  registerRoute({
    path: '/api/admin/impersonate/stop',
    method: 'POST',
    description: 'Ukončení impersonace a návrat k účtu administrátora',
    authenticated: true,
  });

  registerRoute({
    path: '/api/auth/request-password-reset',
    method: 'POST',
    description: 'Žádost o reset hesla',
    authenticated: false,
  });

  registerRoute({
    path: '/api/auth/forgot-password',
    method: 'POST',
    description: 'Žádost o reset hesla (alias)',
    authenticated: false,
  });

  registerRoute({
    path: '/api/auth/reset-password',
    method: 'POST',
    description: 'Reset hesla pomocí tokenu',
    authenticated: false,
  });

  // Project endpoints
  registerRoute({
    path: '/api/projects',
    method: 'GET',
    description: 'Seznam projektů uživatele',
    authenticated: true,
  });

  registerRoute({
    path: '/api/projects',
    method: 'POST',
    description: 'Vytvoření nového projektu',
    authenticated: true,
  });

  registerRoute({
    path: '/api/projects/:projectId',
    method: 'GET',
    description: 'Detail konkrétního projektu',
    authenticated: true,
  });

  registerRoute({
    path: '/api/projects/:projectId',
    method: 'PUT',
    description: 'Aktualizace projektu',
    authenticated: true,
  });

  registerRoute({
    path: '/api/projects/:projectId',
    method: 'DELETE',
    description: 'Smazání projektu',
    authenticated: true,
  });

  // Project folder endpoints
  registerRoute({
    path: '/api/folders',
    method: 'GET',
    description: 'Seznam složek uživatele (plochý strom)',
    authenticated: true,
  });
  registerRoute({
    path: '/api/folders',
    method: 'POST',
    description: 'Vytvoření nové složky',
    authenticated: true,
  });
  registerRoute({
    path: '/api/folders/:id',
    method: 'PATCH',
    description: 'Přejmenování nebo přesun složky',
    authenticated: true,
  });
  registerRoute({
    path: '/api/folders/:id',
    method: 'DELETE',
    description: 'Kaskádové smazání složky a obsahu',
    authenticated: true,
  });
  registerRoute({
    path: '/api/folders/:id/preview',
    method: 'GET',
    description: 'Náhled počtů obsahu složky pro potvrzení mazání',
    authenticated: true,
  });
  registerRoute({
    path: '/api/folders/:id/items',
    method: 'POST',
    description: 'Přesun projektů do složky',
    authenticated: true,
  });
  registerRoute({
    path: '/api/folders/root/items',
    method: 'POST',
    description: 'Přesun projektů zpět do rootu',
    authenticated: true,
  });

  // Segmenter endpoints (few-shot AL polygon annotation module, P0)
  registerRoute({
    path: '/api/segmenter/datasets',
    method: 'GET',
    description: 'Seznam datasetů uživatele (s počtem obrázků)',
    authenticated: true,
  });
  registerRoute({
    path: '/api/segmenter/datasets',
    method: 'POST',
    description: 'Vytvoření nového datasetu',
    authenticated: true,
  });
  registerRoute({
    path: '/api/segmenter/datasets/:id',
    method: 'GET',
    description: 'Detail datasetu (obrázky + třídy)',
    authenticated: true,
  });
  registerRoute({
    path: '/api/segmenter/datasets/:id',
    method: 'DELETE',
    description: 'Smazání datasetu (kaskádově)',
    authenticated: true,
  });
  registerRoute({
    path: '/api/segmenter/datasets/:id/images',
    method: 'POST',
    description: 'Nahrání obrázků do datasetu',
    authenticated: true,
  });
  registerRoute({
    path: '/api/segmenter/datasets/:id/classes',
    method: 'GET',
    description: 'Seznam tříd datasetu',
    authenticated: true,
  });
  registerRoute({
    path: '/api/segmenter/datasets/:id/classes',
    method: 'POST',
    description: 'Vytvoření nové třídy',
    authenticated: true,
  });
  registerRoute({
    path: '/api/segmenter/datasets/:id/classes/:classId',
    method: 'PUT',
    description: 'Úprava třídy (název/barva)',
    authenticated: true,
  });
  registerRoute({
    path: '/api/segmenter/datasets/:id/classes/:classId',
    method: 'DELETE',
    description: 'Smazání třídy (a vyčištění odkazů v anotacích)',
    authenticated: true,
  });
  registerRoute({
    path: '/api/segmenter/images/:imageId',
    method: 'DELETE',
    description: 'Smazání obrázku',
    authenticated: true,
  });
  registerRoute({
    path: '/api/segmenter/images/:imageId/annotations',
    method: 'GET',
    description: 'Načtení anotace obrázku',
    authenticated: true,
  });
  registerRoute({
    path: '/api/segmenter/images/:imageId/annotations',
    method: 'PUT',
    description: 'Uložení anotace obrázku (upsert)',
    authenticated: true,
  });

  // Sharing endpoints
  registerRoute({
    path: '/api/projects/:id/share/email',
    method: 'POST',
    description: 'Sdílení projektu přes email',
    authenticated: true,
  });

  registerRoute({
    path: '/api/projects/:id/share/link',
    method: 'POST',
    description: 'Generování sdíleného odkazu',
    authenticated: true,
  });

  registerRoute({
    path: '/api/projects/:id/shares',
    method: 'GET',
    description: 'Seznam sdílení projektu',
    authenticated: true,
  });

  registerRoute({
    path: '/api/projects/:id/shares/:shareId',
    method: 'DELETE',
    description: 'Zrušení sdílení projektu',
    authenticated: true,
  });

  registerRoute({
    path: '/api/shared/projects',
    method: 'GET',
    description: 'Projekty sdílené se mnou',
    authenticated: true,
  });

  registerRoute({
    path: '/api/share/validate/:token',
    method: 'GET',
    description: 'Validace tokenu sdílení',
    authenticated: false,
  });

  registerRoute({
    path: '/api/share/accept/:token',
    method: 'POST',
    description: 'Přijetí pozvánky ke sdílení',
    authenticated: false,
  });

  // Image endpoints
  registerRoute({
    path: '/api/projects/:projectId/images',
    method: 'POST',
    description: 'Upload obrázku do projektu',
    authenticated: true,
  });

  registerRoute({
    path: '/api/projects/:projectId/images/:imageId',
    method: 'GET',
    description: 'Detail obrázku',
    authenticated: true,
  });

  registerRoute({
    path: '/api/projects/:projectId/images/:imageId',
    method: 'DELETE',
    description: 'Smazání obrázku',
    authenticated: true,
  });

  registerRoute({
    path: '/api/projects/:projectId/images/:imageId/segment',
    method: 'POST',
    description: 'Spuštění segmentace obrázku',
    authenticated: true,
  });

  registerRoute({
    path: '/api/images/:imageId/display-settings',
    method: 'GET',
    description: 'Uložené nastavení zobrazení obrázku (uživatel × obrázek/video)',
    authenticated: true,
  });

  registerRoute({
    path: '/api/images/:imageId/display-settings',
    method: 'PUT',
    description: 'Uložení nastavení zobrazení obrázku',
    authenticated: true,
  });

  registerRoute({
    path: '/api/images/:imageId/display-settings',
    method: 'DELETE',
    description: 'Zapomenutí nastavení zobrazení obrázku (Reset)',
    authenticated: true,
  });

  // ML endpoints
  registerRoute({
    path: '/api/ml/status',
    method: 'GET',
    description: 'Stav ML služby',
    authenticated: false,
  });

  registerRoute({
    path: '/api/ml/health',
    method: 'GET',
    description: 'Zdravotní kontrola ML služby',
    authenticated: false,
  });

  // Documentation endpoints
  registerRoute({
    path: '/api-docs',
    method: 'GET',
    description: 'Swagger UI dokumentace',
    authenticated: false,
  });

  registerRoute({
    path: '/api-docs/openapi.json',
    method: 'GET',
    description: 'OpenAPI JSON specifikace',
    authenticated: false,
  });

  registerRoute({
    path: '/api-docs/postman.json',
    method: 'GET',
    description: 'Postman kolekce',
    authenticated: false,
  });

  // Automated Essays (batch microtubule assay)
  registerRoute({
    path: '/api/essays/upload',
    method: 'POST',
    description: 'Nahrání složky .nd2 a spuštění analýzy mikrotubulů',
    authenticated: true,
  });
  registerRoute({
    path: '/api/essays/jobs',
    method: 'GET',
    description: 'Historie úloh Automated Essays',
    authenticated: true,
  });
  registerRoute({
    path: '/api/essays/jobs/:jobId/download',
    method: 'GET',
    description: 'Stažení výsledků analýzy (token nebo cookie)',
    authenticated: false,
  });
  registerRoute({
    path: '/api/essays/jobs/:jobId/channels',
    method: 'GET',
    description: 'Otázky ke kanálům složky, na které úloha čeká',
    authenticated: true,
  });
  registerRoute({
    path: '/api/essays/jobs/:jobId/channels',
    method: 'POST',
    description: 'Odpovědi na otázky ke kanálům a spuštění úlohy',
    authenticated: true,
  });
}

/**
 * Výpis všech registrovaných routes do konzole
 */
function logRegisteredRoutes(): void {
  logger.info('\n📍 Registered API Endpoints:');
  logger.info('=====================================');

  const groupedRoutes = routeRegistry.reduce(
    (groups, route) => {
      const group = route.path.split('/')[1] || 'root';
      if (!groups[group]) {
        groups[group] = [];
      }
      groups[group].push(route);
      return groups;
    },
    {} as Record<string, RouteInfo[]>
  );

  Object.entries(groupedRoutes).forEach(([group, routes]) => {
    logger.info(`\n🔹 ${group.toUpperCase()}:`);
    routes.forEach(route => {
      const auth = route.authenticated ? '🔒' : '🌐';
      const method = route.method.padEnd(6);
      logger.info(
        `  ${auth} ${method} ${route.path} - ${route.description || 'No description'}`
      );
    });
  });

  logger.info('\n=====================================\n');
}

/**
 * Middleware pro automatické trackování endpoint usage
 */
export function createEndpointTracker(): RequestHandler {
  // Periodic cleanup of old entries
  setInterval(
    () => {
      const now = Date.now();
      for (const [key, value] of Array.from(globalEndpointStats.entries())) {
        if (now - value.lastSeen > ENDPOINT_TTL) {
          globalEndpointStats.delete(key);
        }
      }
    },
    60 * 60 * 1000
  ); // Clean up every hour

  return (req: Request, res: Response, next: NextFunction) => {
    const startTime = Date.now();
    const endpoint = `${req.method} ${req.route?.path || req.path}`;

    // Evict oldest entries if map is too large
    if (globalEndpointStats.size >= MAX_ENDPOINTS) {
      const sortedEntries = Array.from(globalEndpointStats.entries()).sort(
        (a, b) => a[1].lastSeen - b[1].lastSeen
      );

      // Remove oldest 10% of entries
      const toRemove = Math.floor(MAX_ENDPOINTS * 0.1);
      for (let i = 0; i < toRemove; i++) {
        const entry = sortedEntries[i];
        if (entry) {
          globalEndpointStats.delete(entry[0]);
        }
      }
    }

    // Track endpoint call
    const stats = globalEndpointStats.get(endpoint) || {
      calls: 0,
      lastCalled: new Date(),
      lastSeen: Date.now(),
      avgResponseTime: 0,
      errors: 0,
      totalResponseTime: 0,
    };

    stats.calls++;
    stats.lastCalled = new Date();
    stats.lastSeen = Date.now();

    res.on('finish', () => {
      const responseTime = Date.now() - startTime;
      stats.totalResponseTime += responseTime;
      stats.avgResponseTime = stats.totalResponseTime / stats.calls;

      if (res.statusCode >= 400) {
        stats.errors++;
      }

      globalEndpointStats.set(endpoint, stats);
    });

    // Přidání stats do req objektu pro monitoring
    (req as Request & { endpointStats?: Map<string, unknown> }).endpointStats =
      globalEndpointStats;

    next();
  };
}

/**
 * Kontrola zdraví všech endpoints
 */
async function checkEndpointsHealth(): Promise<Record<string, unknown>> {
  // Simulace kontroly každého endpointu
  const healthChecks = routeRegistry.map(async route => {
    try {
      // Pro základní endpoints vracíme vždy healthy, pro parametrické endpointy použij deterministickou kontrolu
      const isHealthy =
        !route.path.includes('/:') ||
        (process.env.NODE_ENV !== 'production' &&
        process.env.HEALTH_SIMULATE_FAILURES === 'true'
          ? Math.random() > 0.1
          : true);

      return {
        endpoint: route.path,
        method: route.method,
        status: isHealthy ? 'healthy' : 'unhealthy',
        authenticated: route.authenticated,
        description: route.description,
        lastChecked: new Date().toISOString(),
        responseTime:
          globalEndpointStats.get(`${route.method.toUpperCase()} ${route.path}`)
            ?.avgResponseTime || 0,
      };
    } catch (error) {
      return {
        endpoint: route.path,
        method: route.method,
        status: 'error',
        authenticated: route.authenticated,
        description: route.description,
        error: error instanceof Error ? error.message : 'Unknown error',
        lastChecked: new Date().toISOString(),
      };
    }
  });

  const results = await Promise.all(healthChecks);

  const summary = {
    total: results.length,
    healthy: results.filter(r => r.status === 'healthy').length,
    unhealthy: results.filter(r => r.status === 'unhealthy').length,
    errors: results.filter(r => r.status === 'error').length,
  };

  return {
    summary,
    endpoints: results,
    lastUpdated: new Date().toISOString(),
  };
}

export { routeRegistry as routes, checkEndpointsHealth };
