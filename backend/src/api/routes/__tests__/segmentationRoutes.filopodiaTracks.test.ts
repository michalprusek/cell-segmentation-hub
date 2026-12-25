/**
 * GET /api/segmentation/videos/:videoId/filopodia-tracks over real HTTP: the
 * real router, validation chain and `ResponseHelper`. The access check and the
 * overview are stubbed; what they compute is tested beside them.
 */
import request from "supertest";
import express from "express";
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { MockedFunction } from "vitest";

vi.mock("../../../middleware/auth");
vi.mock("../../../utils/logger");
vi.mock("../../../db");
vi.mock("../../../db/prismaClient", () => ({ prisma: {} }));
vi.mock("../../../services/segmentationService", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../../services/segmentationService")
  >()),
  SegmentationService: class {},
}));
vi.mock("../../../services/imageService");
vi.mock("../../../utils/config", () => ({
  config: {
    NODE_ENV: "test",
    PORT: 3001,
    HOST: "localhost",
    DATABASE_URL: "file:./test.db",
    JWT_ACCESS_SECRET: "test-secret-at-least-32-chars-long-for-test",
    JWT_REFRESH_SECRET: "test-refresh-secret-at-least-32-chars-long",
    REDIS_URL: "redis://localhost:6379",
    ML_SERVICE_URL: "http://localhost:8000",
    SEGMENTATION_SERVICE_URL: "http://localhost:8000",
    FROM_EMAIL: "test@example.com",
    FROM_NAME: "Test",
    UPLOAD_DIR: "./uploads",
    EMAIL_SERVICE: "none",
    ALLOWED_ORIGINS: "http://localhost:3000",
    WS_ALLOWED_ORIGINS: "http://localhost:3000",
  },
}));
vi.mock("../../../services/cacheService", () => ({
  cacheService: { get: vi.fn(), set: vi.fn() },
  CacheService: { TTL_PRESETS: { MEDIUM: 1800 } },
}));
vi.mock("../../../services/kymographs/kymographAccess", () => ({
  checkContainerAccess: vi.fn(),
}));
vi.mock("../../../services/tracking/filopodiaTrackOverview", () => ({
  getFilopodiaTrackOverview: vi.fn(),
}));

import { segmentationRoutes } from "../segmentationRoutes";
import { authenticate } from "../../../middleware/auth";
import { checkContainerAccess } from "../../../services/kymographs/kymographAccess";
import {
  getFilopodiaTrackOverview,
  type FilopodiaTrackOverview,
} from "../../../services/tracking/filopodiaTrackOverview";

const access = vi.mocked(checkContainerAccess);
const overview = vi.mocked(getFilopodiaTrackOverview);

const VIDEO = "11111111-1111-4111-8111-111111111111";
const URL = `/api/segmentation/videos/${VIDEO}/filopodia-tracks`;
const CONTAINER = {
  id: VIDEO,
  projectId: "22222222-2222-4222-8222-222222222222",
  name: "video.nd2",
  channels: [{ name: "actin" }],
  pixelSizeUm: 0.097,
  frameIntervalMs: 5000,
  updatedAt: new Date("2026-12-01T10:00:00Z"),
};
const OVERVIEW: FilopodiaTrackOverview = {
  containerId: VIDEO,
  pixelSizeUm: 0.097,
  frameIntervalMs: 5000,
  frames: [0, 1],
  tracks: [{ trackId: "filo_ab12_3", rows: [[0, 10, 20, 30, 40, 55.5]] }],
  untracked: 2,
};

let app: express.Application;

beforeEach(() => {
  access.mockReset();
  overview.mockReset();
  (authenticate as MockedFunction<typeof authenticate>).mockImplementation(
    async (req, _res, next) => {
      (req as express.Request & { user?: unknown }).user = {
        id: "test-user-id",
      };
      next();
    },
  );
  app = express();
  app.use(express.json());
  app.use("/api/segmentation", segmentationRoutes);
});

describe("GET /segmentation/videos/:videoId/filopodia-tracks", () => {
  it("answers the overview of the checked container", async () => {
    access.mockResolvedValue({ status: 200, container: CONTAINER });
    overview.mockResolvedValue(OVERVIEW);

    const res = await request(app).get(URL);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(OVERVIEW);
    expect(access).toHaveBeenCalledWith("test-user-id", VIDEO);
    expect(overview).toHaveBeenCalledWith(CONTAINER);
  });

  it.each([401, 403, 404] as const)(
    "reads nothing when the access check says %i",
    async (status) => {
      access.mockResolvedValue({ status, container: null });

      const res = await request(app).get(URL);

      expect(res.status).toBe(status);
      expect(overview).not.toHaveBeenCalled();
    },
  );

  it("refuses a video of another project type", async () => {
    access.mockResolvedValue({ status: 200, container: CONTAINER });
    overview.mockResolvedValue(null);

    const res = await request(app).get(URL);

    expect(res.status).toBe(400);
  });

  it("refuses an id that is not a UUID before asking for access", async () => {
    const res = await request(app).get(
      "/api/segmentation/videos/not-a-uuid/filopodia-tracks",
    );

    expect(res.status).toBe(400);
    expect(access).not.toHaveBeenCalled();
  });

  it("answers 500 when the overview cannot be read", async () => {
    access.mockResolvedValue({ status: 200, container: CONTAINER });
    overview.mockRejectedValue(new Error("database is gone"));

    const res = await request(app).get(URL);

    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("database is gone");
  });
});
