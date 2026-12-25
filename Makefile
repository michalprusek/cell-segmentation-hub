.PHONY: help build up down restart logs logs-f logs-fe logs-be logs-ml clean status health-status health-check shell-fe shell-be shell-ml dev-setup reset start rebuild test test-py test-ml test-ui test-e2e test-e2e-ui test-coverage lint lint-fix type-check ci ci-test docs-links dev prod generate-ssl-cert metrics prometheus grafana alerts prometheus-config-check test-alerts monitor-health monitor-setup restart-grafana restart-prometheus monitor-errors export-metrics monitor-resources clean-monitoring download-weights check-weights weights-info

# Detect Docker Compose version  
DOCKER_COMPOSE := docker compose

# Environment file selection
ENV_FILE ?= .env.development

# Default target
help:
	@echo "SphereSeg Docker Environment"
	@echo ""
	@echo "📦 Environment Commands:"
	@echo "  dev         Start development environment (.env.development)"
	@echo "  prod        Start production environment (.env.production.template)"
	@echo ""
	@echo "🚀 Service Commands:"
	@echo "  build       Build all Docker images"
	@echo "  up          Start all services"
	@echo "  down        Stop all services"
	@echo "  restart     Restart all services"
	@echo ""
	@echo "📋 Monitoring Commands:"
	@echo "  logs        View logs from all services"
	@echo "  logs-f      Follow logs from all services"
	@echo "  logs-fe     View frontend logs"
	@echo "  logs-be     View backend logs"
	@echo "  logs-ml     View ML service logs"
	@echo "  status      Show container status"
	@echo "  health      Check health of all services"
	@echo ""
	@echo "📊 Advanced Monitoring:"
	@echo "  metrics     View raw metrics endpoint"
	@echo "  prometheus  Open Prometheus dashboard"
	@echo "  grafana     Open Grafana dashboard"
	@echo "  alerts      Check active alerts"
	@echo "  monitor-setup  Initialize monitoring dashboards"
	@echo ""
	@echo "🛠️  Development Commands:"
	@echo "  shell-fe    Open shell in frontend container"
	@echo "  shell-be    Open shell in backend container"
	@echo "  shell-ml    Open shell in ML container"
	@echo "  test        Run tests in containers"
	@echo "  docs-links  Check every relative link + anchor in the docs"
	@echo "  clean       Clean up Docker resources"
	@echo "  reset       Reset everything (clean + rebuild)"
	@echo ""
	@echo "🤖 Model Weights Management:"
	@echo "  download-weights  Download ML model weights (~1.8 GB)"
	@echo "  check-weights     Verify model weights are present"
	@echo "  weights-info      Show detailed weights information"
	@echo ""

# Build all services
build:
	@echo "🔨 Building Docker images with $(ENV_FILE)..."
	ENV_FILE=$(ENV_FILE) $(DOCKER_COMPOSE) build --parallel

# Start all services
up:
	@echo "🚀 Starting services with $(ENV_FILE)..."
	ENV_FILE=$(ENV_FILE) $(DOCKER_COMPOSE) up -d
	@echo "✅ Services started!"
	@echo "Frontend: http://localhost:3000"
	@echo "Backend: http://localhost:3001"
	@echo "ML Service: http://localhost:8000"

# Stop all services
down:
	@echo "🛑 Stopping services..."
	$(DOCKER_COMPOSE) down

# Restart all services
restart:
	@echo "🔄 Restarting services..."
	$(DOCKER_COMPOSE) restart

# View logs
logs:
	$(DOCKER_COMPOSE) logs

# Follow logs
logs-f:
	$(DOCKER_COMPOSE) logs -f

# Frontend logs
logs-fe:
	$(DOCKER_COMPOSE) logs -f frontend

# Backend logs
logs-be:
	$(DOCKER_COMPOSE) logs -f backend

# ML service logs
logs-ml:
	$(DOCKER_COMPOSE) logs -f ml-service

# Clean up Docker resources
clean:
	@echo "🧹 Cleaning Docker resources..."
	$(DOCKER_COMPOSE) down --volumes --remove-orphans
	docker system prune -f
	docker volume prune -f

# Deep clean - aggressive Docker cleanup
deep-clean:
	@echo "🧹💪 Deep cleaning Docker resources..."
	@scripts/docker-build-optimizer.sh --aggressive

# Optimized build for production
build-optimized:
	@echo "🚀 Building production images..."
	$(DOCKER_COMPOSE) -f docker-compose.production.yml build --parallel

# Build without cache (clean build)
build-clean:
	@echo "🔨 Clean build (no cache)..."
	$(DOCKER_COMPOSE) -f docker-compose.production.yml build --no-cache --parallel

# Build specific service
build-service:
	@echo "🔨 Building service: $(SERVICE)..."
	$(DOCKER_COMPOSE) -f docker-compose.production.yml build $(SERVICE)

# Build the Automated Essays worker from the vendored module at
# backend/essays/module. The essays image is FROM the ml image (which supplies
# the validated torch/transformers stack), but it copies the microtubule model
# code from the repo rather than inheriting it — so a stale ml image affects only
# the dependency stack, never which model code the worker runs.
build-essays:
	@docker image inspect cell-segmentation-hub-ml:latest >/dev/null 2>&1 || \
		{ echo "❌ base image cell-segmentation-hub-ml:latest missing — run 'make build-service SERVICE=ml' first"; exit 1; }
	@echo "🔨 Building Automated Essays worker..."
	@DOCKER_BUILDKIT=1 COMPOSE_DOCKER_CLI_BUILD=1 \
		$(DOCKER_COMPOSE) -f docker-compose.production.yml build essays

# Show Docker disk usage
docker-usage:
	@echo "📊 Docker Disk Usage:"
	@docker system df
	@echo ""
	@echo "📦 Image Sizes:"
	@docker images --format "table {{.Repository}}\t{{.Tag}}\t{{.Size}}" | head -20

# Optimize Docker storage
optimize-storage:
	@echo "⚡ Optimizing Docker storage..."
	@scripts/docker-build-optimizer.sh --max-cache 5 --keep-images 2

# Show container status
status:
	@echo "📊 Container Status:"
	$(DOCKER_COMPOSE) ps

# Health check status
health-status:
	@echo "🏥 Health Status:"
	@$(DOCKER_COMPOSE) ps --format "table {{.Name}}\t{{.Status}}"
	@echo ""
	@echo "Service URLs:"
	@echo "Frontend: http://localhost:3000"
	@echo "Backend: http://localhost:3001/health"
	@echo "ML Service: http://localhost:8000/health"

# Shell access
shell-fe:
	$(DOCKER_COMPOSE) exec frontend sh

shell-be:
	$(DOCKER_COMPOSE) exec backend sh

shell-ml:
	$(DOCKER_COMPOSE) exec ml-service bash

# Development commands
dev-setup: build up
	@echo "🔧 Development environment ready!"
	@make health-check

# Reset everything
reset: clean build up
	@echo "🔄 Environment reset complete!"

# Quick start
start: up
	@make health-check

# Full rebuild
rebuild: down build up
	@echo "♻️  Full rebuild complete!"

# Test services health
health-check:
	@echo "🧪 Testing services..."
	@command -v curl >/dev/null 2>&1 || { echo "❌ Error: curl is not installed. Please install curl to run health checks."; exit 1; }
	@# Each service is checked on its dev port first, then its production port.
	@# Before this the target only knew the dev ports, so it silently could not
	@# check a production stack at all — which is why the essays worker's GPU
	@# field had no reader despite being the whole point of adding it.
	@set -e; \
	probe() { \
	  name="$$1"; shift; \
	  for port in "$$@"; do \
	    code=$$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "http://localhost:$$port/health" 2>/dev/null || true); \
	    if [ "$$code" = "200" ]; then echo "✅ $$name healthy (:$$port)"; return 0; fi; \
	  done; \
	  echo "❌ $$name unhealthy on ports $$*"; return 1; \
	}; \
	probe Backend 3001 4001; \
	probe "ML Service" 8000 4008; \
	probe Frontend 3000 4000; \
	for port in 8001 4009; do \
	  body=$$(curl -sS --max-time 5 "http://localhost:$$port/health" 2>/dev/null || true); \
	  case "$$body" in \
	    "") continue;; \
	    *'"gpu":"ok"'*) echo "✅ Essays worker healthy, GPU ok (:$$port)"; break;; \
	    *) echo "⚠️  Essays worker serving but GPU degraded (:$$port): $$body"; break;; \
	  esac; \
	done

# Run unit tests in Docker
test:
	@echo "🧪 Running unit tests in Docker..."
	@$(DOCKER_COMPOSE) exec -T frontend npm run test

# Test email configuration with MailHog
test-email-mailhog:
	@echo "📧 Testing email with MailHog..."
	@echo "1. MailHog SMTP: localhost:1025 (SMTP)"
	@echo "2. MailHog Web UI: http://localhost:8025"
	@echo "3. Configuration uses MailHog by default"
	@echo "✅ Open http://localhost:8025 to see sent emails"

# Test email configuration with UTIA SMTP
test-email-utia:
	@echo "📧 Testing email with UTIA SMTP..."
	@echo "⚠️  First, update password in .env.utia file"
	@echo "Then restart backend with: make restart-backend-utia"
	@echo "API endpoint: http://localhost:3001/api/test-email/test-connection"

# Restart backend with UTIA email config
restart-backend-utia:
	@echo "🔄 Restarting backend with UTIA email configuration..."
	$(DOCKER_COMPOSE) stop backend
	ENV_FILE=.env.utia $(DOCKER_COMPOSE) up -d backend
	@echo "✅ Backend restarted with UTIA config"
	@echo "Test connection: curl http://localhost:3001/api/test-email/test-connection"

# The Python suites that need no GPU, in the same throwaway python:3.10-slim
# CI uses. This is step 7 of `make ci`.
#
# These four paths must stay identical to the `python-tests` job in
# .github/workflows/ci.yml -- this target exists to reproduce that job locally,
# and a target that runs a SUBSET is worse than none: it reports green on a
# break CI will catch. focus_qc was missing here until 2026-09-04, and it is
# the one path that pins the focus descriptor's constants and its 1.97x IRM
# separation margin.
test-py:
	@echo "🐍 Python suites CI also runs (no GPU needed)"
	@docker run --rm -v "$$PWD":/w -w /w python:3.10-slim sh -c '\
	  pip install -q -r backend/requirements-pytest-ci.txt && \
	  python -m pytest -q -p no:cacheprovider \
	    backend/src/services/video/pythonHelpers/tests \
	    backend/essays/tests \
	    backend/essays/module/tests \
	    backend/essays/module/focus_qc/tests \
	    backend/segmentation_cpu_tests'

# The ML suite cannot run in CI: models/__init__ imports mamba_ssm -> Triton,
# which raises "0 active drivers" at import time without a CUDA driver. So it
# needs this box, the built ml image, and --gpus. Was 469 passed / 1 skipped on
# 2026-08-28. --asyncio-mode=auto is required; without pytest-asyncio the
# test_api_segmentation tests error on an unhandled async fixture and look
# broken when they are merely unplugged.
#
# `models/microtubule/tests` is listed EXPLICITLY because pytest is pointed at
# `tests/` and would not otherwise reach it. That directory holds the
# instancer's performance-identity proofs — every speedup compared against a
# verbatim transcription of the code it replaced — and it ran nowhere at all
# until 2026-09-04: not here, not in CI, not in the pre-commit hook. A proof
# that nothing executes is a comment.
test-ml:
	@echo "🧠 ML suite (needs a GPU and the built ml image)"
	@docker image inspect cell-segmentation-hub-ml:latest >/dev/null 2>&1 || \
	  { echo "❌ build it first: make build-service SERVICE=ml"; exit 1; }
	@# No HF_TOKEN and no HuggingFace cache mount -- nothing in this image
	@# fetches from the Hub (verified offline with `--network none`, 11/11
	@# models loaded). See the comment on the ml service in
	@# docker-compose.production.yml.
	@#
	@# `large_images.py` and `flat_field.py` are mounted separately because the
	@# mount above HIDES them. The image copies both flat onto PYTHONPATH from
	@# `backend/src/services/video/pythonHelpers/` (ml.optimized.Dockerfile),
	@# which is outside the tree we bind over /app -- and `api/main.py` imports
	@# the first at module scope, `api/tracker_kymograph.py` the second, so
	@# `conftest.py` dies on collection and the ENTIRE suite reports as one
	@# import error (rc 4). Every file the ML Dockerfile copies into the image
	@# from outside backend/segmentation needs its mount here;
	@# backend/segmentation_cpu_tests/test_ml_suite_mounts.py fails CI when one
	@# is missing.
	@#
	@# That is not hypothetical. The COPY of `large_images.py` landed 2026-09-07
	@# in #505 and this target could not run for two days without anyone
	@# noticing, which is the failure mode a test suite is least able to report
	@# about itself; `flat_field.py` (#717) did it again on 2026-12-18.
	@#
	@# They go to /opt/helpers and NOT to /app/<name>.py: the target of a
	@# bind mount has to exist, so docker would create it -- and since /app is
	@# itself bind-mounted from the repo, that means an empty root-owned
	@# `backend/segmentation/<name>.py` appearing in the working tree
	@# every time the suite runs. Prepending the directory to PYTHONPATH gets
	@# the same import with nothing written back.
	@docker run --rm --gpus all --entrypoint sh \
	  -v "$$PWD/backend/segmentation":/app -w /app \
	  -v "$$PWD/backend/src/services/video/pythonHelpers/large_images.py":/opt/helpers/large_images.py:ro \
	  -v "$$PWD/backend/src/services/video/pythonHelpers/flat_field.py":/opt/helpers/flat_field.py:ro \
	  -e PYTHONPATH=/opt/helpers:/app \
	  cell-segmentation-hub-ml:latest -c '\
	    pip install -q -r requirements-test.txt && \
	    python -m pytest tests/ models/microtubule/tests \
	      -q -p no:cacheprovider --asyncio-mode=auto \
	      --timeout=90 --timeout-method=thread'

test-ui:
	@echo "🧪 Running unit tests with UI in Docker..."
	@$(DOCKER_COMPOSE) exec frontend npm run test:ui

# Run E2E tests in Docker
test-e2e:
	@echo "🧪 Running E2E tests in Docker..."
	@$(DOCKER_COMPOSE) exec -T frontend npm run test:e2e

# Run E2E tests with UI in Docker
test-e2e-ui:
	@echo "🧪 Running E2E tests with UI in Docker..."
	@$(DOCKER_COMPOSE) exec frontend npm run test:e2e:ui

# Run test coverage in Docker
test-coverage:
	@echo "🧪 Running test coverage in Docker..."
	@$(DOCKER_COMPOSE) exec -T frontend npm run test:coverage

# Run linting in Docker
lint:
	@echo "🔍 Running linting in Docker..."
	@$(DOCKER_COMPOSE) exec -T frontend npm run lint

# Run lint fix in Docker
lint-fix:
	@echo "🔧 Running lint fix in Docker..."
	@$(DOCKER_COMPOSE) exec -T frontend npm run lint:fix

# Run type checking in Docker
type-check:
	@echo "🔍 Running type checking in Docker..."
	@$(DOCKER_COMPOSE) exec -T frontend npm run type-check

# Local CI equivalent — fast deterministic gate run before opening a PR.
# Covers TypeScript / ESLint / i18n: the three checks that actually catch
# real regressions in this codebase. Pre-commit hook already runs most of
# this; `make ci` is the explicit end-to-end variant.
#
# Step 3 is the FRONTEND ESLint run: the root eslint.config.js ignores
# `backend/**`, so for a long time `make ci` reported "ESLint clean" while
# backend/src had never been linted by any gate at all — a hard error there
# passed this target unnoticed. Step 4 closes that: it is a baseline gate
# (scripts/eslint-baseline.mjs) rather than a plain `--max-warnings=0`,
# because backend/src still carries pre-existing problems that would
# otherwise block every commit. Regenerate with `npm run lint:backend:update`.
#
# Steps 8 and 9 are the two cross-copy parity scripts. Until 2026-10-06 neither
# was run by this target or by CI: check-model-parity.cjs was run by nothing at
# all, and verify-shared-types.cjs only by lint-staged, and only when a file
# under src/types/ or backend/src/types/ was staged — not the two
# modelRegistry.ts files that hold most of what it compares. Both read their
# sources as TEXT (the Python files included), so they need Node and a checkout
# and nothing else. They sit after the Python suites only so that "step 4" and
# "step 7", which other documents cite by number, keep their numbers.
#
# Vitest is intentionally NOT in this target — it is minutes, not seconds,
# and `make ci` exists to be the fast pre-PR gate. That does NOT make it
# optional: .github/workflows/ci.yml runs it with a coverage floor in both
# the `frontend` and `backend` jobs, and the `main-protection` ruleset
# requires both contexts. Run `make ci-test` (frontend) and the container
# invocation in docs/testing-guide.md (backend) before pushing.
ci:
	@echo "🔍 [1/9] TypeScript (frontend — baseline gate)"
	@npm run type-check
	@echo "🔍 [2/9] TypeScript (backend)"
	@cd backend && npm run type-check
	@echo "🔍 [3/9] ESLint (frontend, strict — 0 warnings)"
	@npx eslint --max-warnings=0 src/
	@echo "🔍 [4/9] ESLint (backend — baseline gate)"
	@npm run --silent lint:backend
	@echo "🔍 [5/9] i18n completeness (6 locales)"
	@node scripts/check-i18n.cjs
	@echo "🔍 [6/9] Documentation link integrity"
	@node scripts/check-doc-links.cjs
	@echo "🔍 [7/9] Python suites (the same ones CI runs)"
	@$(MAKE) --no-print-directory test-py
	@echo "🔍 [8/9] Model-id parity (2 TS registries + Python AVAILABLE_MODELS + ModelType)"
	@node scripts/check-model-parity.cjs
	@echo "🔍 [9/9] Shared constants (frontend ↔ backend copies)"
	@node scripts/verify-shared-types.cjs
	@echo "✅ All local CI checks passed"

# Documentation link integrity on its own — every relative link under docs/
# and in the root Markdown files must resolve. Run after renaming or deleting
# a page; it is also step 6 of `make ci`.
docs-links:
	@node scripts/check-doc-links.cjs

# The frontend Vitest suite. NOT part of `make ci` (which is the ~30 s
# type/lint/i18n gate), but this is the same run the required `frontend` CI
# job performs with coverage, so a red run here blocks the merge.
ci-test:
	@echo "🧪 Vitest (frontend) — the same suite the required CI job gates on"
	@NODE_OPTIONS="--max-old-space-size=8192" npx vitest run --reporter=default --pool=forks

# Development environment
dev:
	@echo "🚀 Starting development environment..."
	@if [ ! -f .env.development ]; then \
		echo "❌ .env.development not found! Creating from template..."; \
		cp .env.example .env.development; \
		echo "📝 Please edit .env.development with your settings (especially JWT secrets)"; \
		echo "💡 Generate JWT secrets with: openssl rand -hex 32"; \
		exit 1; \
	fi
	@$(MAKE) ENV_FILE=.env.development up
	@echo "🎉 Development environment ready!"
	@echo "📝 Edit files locally - changes sync automatically"

# Production environment
# Production has run on CERIT-SC Kubernetes since 2026-12-18 (CLAUDE.md, "Production"). On cvat2 this would start the
# stopped rollback copy of the app; ALLOW_COMPOSE_PROD=1 is for a deliberate rollback or a local production-like stack.
prod:
	@if [ "$(ALLOW_COMPOSE_PROD)" != "1" ]; then \
		echo "❌ Production runs on CERIT-SC (k8s/deploy.sh), not on this compose stack."; \
		echo "   For a deliberate rollback or a local production-like stack: make prod ALLOW_COMPOSE_PROD=1"; \
		exit 1; \
	fi
	@echo "🚀 Starting production environment..."
	@if [ ! -f .env.production ]; then \
		echo "❌ .env.production not found!"; \
		exit 1; \
	fi
	$(DOCKER_COMPOSE) --env-file .env.production -f docker-compose.production.yml build --parallel
	$(DOCKER_COMPOSE) --env-file .env.production -f docker-compose.production.yml up -d
	@echo "🎉 Production environment started!"

# Generate SSL certificates for testing
generate-ssl-cert:
	@echo "🔐 Generating self-signed SSL certificates for testing..."
	@mkdir -p docker/nginx/ssl
	@openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
		-keyout docker/nginx/ssl/server.key \
		-out docker/nginx/ssl/server.crt \
		-subj "/C=US/ST=State/L=City/O=Cell Segmentation Hub/CN=localhost" \
		-addext "subjectAltName=DNS:localhost,IP:127.0.0.1"
	@chmod 600 docker/nginx/ssl/server.key
	@chmod 644 docker/nginx/ssl/server.crt
	@echo "✅ Self-signed certificates generated in docker/nginx/ssl/"
	@echo "⚠️  These are for testing only - use proper certificates in production"

# ===== MONITORING COMMANDS =====

# View raw metrics endpoint
metrics:
	@echo "📊 Fetching metrics from backend service..."
	@curl -s http://localhost:3001/metrics | head -20
	@echo ""
	@echo "Full metrics available at: http://localhost:3001/metrics"

# Open Prometheus dashboard
prometheus:
	@echo "🔍 Opening Prometheus dashboard..."
	@echo "Dashboard URL: http://localhost:9090"
	@if command -v open >/dev/null 2>&1; then \
		open http://localhost:9090; \
	elif command -v xdg-open >/dev/null 2>&1; then \
		xdg-open http://localhost:9090; \
	else \
		echo "Please manually open http://localhost:9090 in your browser"; \
	fi

# Open Grafana dashboard
grafana:
	@echo "📈 Opening Grafana dashboard..."
	@echo "Dashboard URL: http://localhost:3030"
	@echo "Default credentials: admin / admin123"
	@if command -v open >/dev/null 2>&1; then \
		open http://localhost:3030; \
	elif command -v xdg-open >/dev/null 2>&1; then \
		xdg-open http://localhost:3030; \
	else \
		echo "Please manually open http://localhost:3030 in your browser"; \
	fi

# Check active alerts
alerts:
	@echo "🚨 Checking active alerts..."
	@curl -s http://localhost:9090/api/v1/alerts | jq '.data[] | select(.state=="firing") | {alertname: .labels.alertname, severity: .labels.severity, summary: .annotations.summary}' 2>/dev/null || \
	curl -s http://localhost:9090/api/v1/alerts
	@echo ""
	@echo "Full alerts API: http://localhost:9090/api/v1/alerts"

# Validate Prometheus configuration
prometheus-config-check:
	@echo "🔧 Validating Prometheus configuration..."
	@if $(DOCKER_COMPOSE) exec prometheus promtool check config /etc/prometheus/prometheus.yml; then \
		echo "✅ Prometheus configuration is valid"; \
	else \
		echo "❌ Prometheus configuration has errors"; \
		exit 1; \
	fi
	@if $(DOCKER_COMPOSE) exec prometheus promtool check rules /etc/prometheus/alerts.yml; then \
		echo "✅ Alert rules are valid"; \
	else \
		echo "❌ Alert rules have errors"; \
		exit 1; \
	fi

# Test alert rules
test-alerts:
	@echo "🧪 Testing alert rule syntax..."
	@$(DOCKER_COMPOSE) exec prometheus promtool check rules /etc/prometheus/alerts.yml

# Monitor system health
monitor-health:
	@echo "🏥 System Health Check"
	@echo "======================="
	@echo ""
	@echo "📊 Service Status:"
	@curl -s http://localhost:3001/health | jq '.' 2>/dev/null || curl -s http://localhost:3001/health
	@echo ""
	@echo "📈 Prometheus Targets:"
	@curl -s http://localhost:9090/api/v1/targets | jq '.data.activeTargets[] | {job: .labels.job, health: .health, lastScrape: .lastScrape}' 2>/dev/null || echo "Prometheus not accessible"
	@echo ""
	@echo "🚨 Active Alerts:"
	@curl -s http://localhost:9090/api/v1/alerts | jq '.data[] | select(.state=="firing") | .labels.alertname' 2>/dev/null || echo "No alerts or Prometheus not accessible"

# Setup monitoring dashboards (provision dashboards to Grafana)
monitor-setup:
	@echo "🔧 Setting up monitoring dashboards..."
	@echo "Copying dashboard configurations to Grafana..."
	@mkdir -p docker/grafana/dashboards
	@cp monitoring/dashboards/*.json docker/grafana/dashboards/ || echo "Dashboard files copied"
	@echo "✅ Dashboard files copied to docker/grafana/dashboards/"
	@echo "📈 Restart Grafana to load new dashboards: make restart-grafana"
	@echo ""
	@echo "📋 Available Dashboards:"
	@echo "  • Business Overview: http://localhost:3030/d/business-overview"
	@echo "  • Performance: http://localhost:3030/d/performance"
	@echo "  • Alerts: http://localhost:3030/d/alerts"

# Restart specific services
restart-grafana:
	@echo "🔄 Restarting Grafana..."
	@$(DOCKER_COMPOSE) restart grafana

restart-prometheus:
	@echo "🔄 Restarting Prometheus..."
	@$(DOCKER_COMPOSE) restart prometheus

# Monitor logs for errors
monitor-errors:
	@echo "🔍 Monitoring logs for errors (press Ctrl+C to stop)..."
	@$(DOCKER_COMPOSE) logs -f | grep -i error --color=always

# Export monitoring data
export-metrics:
	@echo "💾 Exporting metrics data..."
	@mkdir -p monitoring/exports
		@curl -s "http://localhost:9090/api/v1/query_range?query=up&start=$$(shell if command -v gdate >/dev/null 2>&1 || date -d '1 hour ago' >/dev/null 2>&1; then date -d '1 hour ago' --iso-8601 2>/dev/null || gdate -d '1 hour ago' --iso-8601 2>/dev/null; else python3 -c "from datetime import datetime, timedelta; print((datetime.utcnow()-timedelta(hours=1)).isoformat()+'Z')"; fi)&end=$$(shell if command -v gdate >/dev/null 2>&1 || date --iso-8601 >/dev/null 2>&1; then date --iso-8601 2>/dev/null || gdate --iso-8601 2>/dev/null; else python3 -c "from datetime import datetime; print(datetime.utcnow().isoformat()+'Z')"; fi)&step=60s" > monitoring/exports/uptime_last_hour.json
	@curl -s "http://localhost:9090/api/v1/query?query=spheroseg_dau" > monitoring/exports/current_dau.json
	@echo "✅ Metrics exported to monitoring/exports/"

# Monitor resource usage
monitor-resources:
	@echo "💻 Current Resource Usage"
	@echo "========================="
	@$(DOCKER_COMPOSE) exec prometheus sh -c 'wget -qO- http://localhost:9090/api/v1/query?query=process_resident_memory_bytes | head -1' || echo "Memory data not available"
	@$(DOCKER_COMPOSE) exec prometheus sh -c 'wget -qO- "http://localhost:9090/api/v1/query?query=rate(process_cpu_user_seconds_total[5m])*100" | head -1' || echo "CPU data not available"
	@echo ""
	@echo "📊 Live resource monitoring: http://localhost:3030/d/performance"

# Clean monitoring data
clean-monitoring:
	@echo "🧹 Cleaning monitoring data..."
	@$(DOCKER_COMPOSE) down prometheus grafana
	@docker volume rm cell-segmentation-hub_prometheus_data cell-segmentation-hub_grafana_data 2>/dev/null || true
	@echo "✅ Monitoring data cleaned. Run 'make up' to restart with fresh data."

# ============================================
# Model Weights Management
# ============================================

# Download ML model weights
download-weights:
	@echo "📥 Downloading ML model weights..."
	@echo "This will download ~3.1 GB of model weights (incl. microtubule V16 DEB_S4 + SPARSE35 ep040 + KymoButler)"
	@if [ \! -d "backend/segmentation/weights" ]; then mkdir -p backend/segmentation/weights; fi
	@cd backend/segmentation && python scripts/download_weights.py
	@./scripts/download-microtubule-weights.sh
	@MICROTUBULE_CKPT_URL= MICROTUBULE_CKPT_SRC= ./scripts/download-microtubule-weights.sh microtubule_sparse35_ep040.pth
	@./scripts/download-kymobutler-weights.sh
	@echo "✅ Weights download complete\!"

# Check if model weights exist
check-weights:
	@echo "🔍 Checking model weights..."
	@if [ -d "backend/segmentation/weights" ] && [ -n "$$(ls -A backend/segmentation/weights/*.pth 2>/dev/null)" ]; then \
		echo "✅ Spheroid model weights (.pth) found"; \
	else \
		echo "❌ Spheroid model weights missing\!"; \
		echo "   Run: make download-weights"; \
		exit 1; \
	fi
	@if [ -f "backend/segmentation/weights/microtubule_v16_deb_s4_ep040.pth" ]; then \
		echo "✅ Microtubule V16 DEB_S4 ep040 weights found ($$(du -h backend/segmentation/weights/microtubule_v16_deb_s4_ep040.pth | cut -f1))"; \
	else \
		echo "⚠️  Microtubule V16 DEB_S4 ep040 weights missing (microtubule_v16_deb_s4_ep040.pth)"; \
		echo "   Run: ./scripts/download-microtubule-weights.sh"; \
	fi
	@if [ -f "backend/segmentation/weights/microtubule_sparse35_ep040.pth" ]; then \
		echo "✅ Microtubule SPARSE35 ep040 weights found ($$(du -h backend/segmentation/weights/microtubule_sparse35_ep040.pth | cut -f1))"; \
	else \
		echo "⚠️  Microtubule SPARSE35 ep040 weights missing (microtubule_sparse35_ep040.pth)"; \
		echo "   Run: ./scripts/download-microtubule-weights.sh microtubule_sparse35_ep040.pth"; \
	fi
	@# KymoButler backs kymograph trajectory detection. Missing weights do not
	@# break the service -- /kymograph degrades to `tracks: []` plus a
	@# velocity_error -- which is exactly why it needs saying out loud here:
	@# the symptom is "every kymograph finds nothing", not a crash.
	@if [ -f "backend/segmentation/weights/kymobutler/bidirectional_seg.onnx" ] && \
	   [ -f "backend/segmentation/weights/kymobutler/decision_module.onnx" ] && \
	   [ -f "backend/segmentation/weights/kymobutler/unidirectional_seg.onnx" ]; then \
		echo "✅ KymoButler weights found ($$(du -sh backend/segmentation/weights/kymobutler | cut -f1))"; \
	else \
		echo "⚠️  KymoButler weights missing -- kymograph velocity detection will find NO tracks"; \
		echo "   Run: ./scripts/download-kymobutler-weights.sh"; \
	fi
	@# MEDUSA (restricted module): no download script; the loader checks the
	@# sha256 of both checkpoints (models/medusa/__init__.py). Grant the module
	@# only on a host where these files are present.
	@if [ -f "backend/segmentation/weights/medusa/eomt_config.json" ] && \
	   [ -f "backend/segmentation/weights/medusa/fin24_mw_s0/last.pt" ] && \
	   [ -f "backend/segmentation/weights/medusa/fin24_mw_s0/args.json" ] && \
	   [ -f "backend/segmentation/weights/medusa/fin24_hn_s0/last.pt" ] && \
	   [ -f "backend/segmentation/weights/medusa/fin24_hn_s0/args.json" ]; then \
		echo "✅ MEDUSA weights found ($$(du -sh backend/segmentation/weights/medusa | cut -f1); sha256 checked at load)"; \
	else \
		echo "⚠️  MEDUSA weights missing -- do not grant the medusa module on this host"; \
		echo "   Copy weights/medusa/ (eomt_config.json, fin24_mw_s0/, fin24_hn_s0/) from an existing deployment"; \
	fi
	@echo ""
	@du -sh backend/segmentation/weights

# Show detailed weights information
weights-info:
	@echo "🤖 Model Weights Information"
	@echo "=============================="
	@echo ""
	@if [ -d "backend/segmentation/weights" ] && [ -n "$$(ls -A backend/segmentation/weights/*.pth 2>/dev/null)" ]; then \
		echo "Weights directory: backend/segmentation/weights"; \
		echo ""; \
		echo "Available models:"; \
		ls -lh backend/segmentation/weights/*.pth 2>/dev/null || true; \
		echo ""; \
		echo "Total size:"; \
		du -sh backend/segmentation/weights 2>/dev/null || echo "Unknown"; \
	else \
		echo "❌ No weights found in backend/segmentation/weights/"; \
		echo ""; \
		echo "To download: make download-weights"; \
	fi

