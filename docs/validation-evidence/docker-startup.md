# Docker startup and health evidence

## Startup attempt

Command rerun from the repository root:

```powershell
docker compose up -d --build
```

The command completed with `DOCKER_COMPOSE_EXIT_CODE=0`. There was no Docker
build or startup failure in this rerun, so there is no reproduced failing
service and no failure-specific fix to apply. PowerShell rendered a Docker
progress line on its native-command error stream, but the Compose process
returned zero and reported the images built and the database healthy.

The captured build/startup output included:

```text
Image aiops-project-frontend Building
Image aiops-project-backend Building
#4 load metadata for node:22-alpine ... DONE
#5 load metadata for nginx:alpine ... DONE
#14 [backend 4/5] RUN npm ci --omit=dev ... CACHED
#21 [frontend build 6/6] RUN npm run build
✓ 592 modules transformed.
✓ built in 18.02s
#21 DONE 58.9s
Image aiops-project-backend Built
Image aiops-project-frontend Built
Container aiops-project-backend-1 Running
Container aiops-project-frontend-1 Running
Container aiops-project-database-1 Running
Container aiops-project-database-1 Healthy
DOCKER_COMPOSE_EXIT_CODE=0
```

The previous failed invocation's full Docker stderr was not available in this
rerun. The earlier session summary described a Docker Hub timeout while
fetching PostgreSQL, but its exact error text cannot be verified here. This
rerun did not reproduce that timeout. No `docker compose down` was needed and
the PostgreSQL volume was not removed.

## Configuration inspected

- Services in the Compose configuration: `database`, `backend`, and
  `frontend`; there is no separate analytics service configured.
- Database: `postgres:16-alpine`, health-checked with `pg_isready`, published
  on port 5432, with named volume `aiops-postgres`.
- Backend: built from `backend/Dockerfile` using `node:22-alpine`, installs
  production dependencies with `npm ci --omit=dev`, starts with
  `node server.js`, and publishes port 3001. It waits for the database
  healthcheck.
- Frontend: built from `frontend/Dockerfile` using Node 22, runs `npm ci` and
  `npm run build`, then serves the output with Nginx on host port 5173.
- Compose explicitly supplies `DATABASE_URL`, `PORT`, `CORS_ORIGIN`,
  `DB_POOL_MAX=20`, and `DB_CONNECTION_TIMEOUT_MS=15000` to the backend. The
  local backend `.env` is not listed as a Compose `env_file`; Compose's
  service environment is what the container receives.

No Dockerfile, environment, port, volume, dependency-install, or startup
command change was justified by this successful rerun.

## Health checks

| Check | Observed result |
|---|---|
| `docker compose config --services` | `database`, `backend`, `frontend` |
| `docker compose ps` | All three containers running; database healthy |
| `docker compose exec -T database pg_isready -U postgres -d aiops` | `/run/postgresql:5432 - accepting connections` |
| `GET http://localhost:3001/api/health` | `status: ok`, `storage: postgres`, `database: connected` |
| `GET http://localhost:5173/` | HTTP 200; 458 response bytes |
| Analytics service | Not applicable; no analytics container is configured |

After the backend restart later in this verification, the same health endpoint
again returned PostgreSQL-connected status and the refreshed dashboard
reported `Dashboard data loaded`.
