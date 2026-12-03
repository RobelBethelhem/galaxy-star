# syntax=docker/dockerfile:1.7
# Galaxy Star production image: Next.js standalone server (see docs/plan.md §1 "Hosting").
#
#   docker build -t galaxy-star-app .
#
# The build has no database, so public pages are not prerendered here (PRERENDER=0): they render on their first request
# and stay cached until the CRM revalidates them. Compression is left to Caddy (NEXT_COMPRESS=false).

ARG NODE_IMAGE=node:22.23.4-alpine

# ── dependencies ────────────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
RUN npm install -g pnpm@12.16.1 && pnpm --version
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# ── build ───────────────────────────────────────────────────────────────────────
FROM deps AS builder
COPY . .
# DATABASE_URL here is a placeholder so modules that create the (lazy) connection pool can be imported while Next.js
# collects page data. Nothing connects during the build; the real URL is only set in the runtime container.
ENV NEXT_TELEMETRY_DISABLED=1 \
    PRERENDER=0 \
    NEXT_COMPRESS=false \
    DATABASE_URL=mysql://build:build@127.0.0.1:3306/build
RUN pnpm build:app

# ── migrations (one-off job: `migrate` in deploy/docker-compose.prod.yml) ──────
FROM deps AS migrator
COPY tsconfig.json package.json ./
COPY drizzle ./drizzle
COPY scripts ./scripts
COPY src ./src
CMD ["node_modules/.bin/tsx", "scripts/db/migrate.ts"]

# ── runtime ─────────────────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    MEDIA_ROOT=/data/media

RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 --ingroup nodejs nextjs \
 && mkdir -p /data/media \
 && chown nextjs:nodejs /data/media

COPY --from=builder /app/public ./public
# The standalone folder must be writable: Next.js stores pages rendered on demand (ISR) and optimised images in .next/.
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
