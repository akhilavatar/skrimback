# -----------------------------------------------------------------------------
# Stage 1: builder
# Installs full (dev + prod) dependencies and compiles TypeScript to dist/.
# -----------------------------------------------------------------------------
FROM node:20-alpine AS builder

WORKDIR /app

# Copy only the manifest files first so `npm ci` is cached as long as
# dependencies don't change, independent of source edits.
COPY package.json package-lock.json ./
RUN npm ci

# Now bring in the rest of the source and compile.
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# -----------------------------------------------------------------------------
# Stage 2: runner
# Production-only image: prod deps + compiled dist/, run as a non-root user.
# -----------------------------------------------------------------------------
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

# Minimal tool for the HEALTHCHECK below (alpine has no curl by default).
RUN apk add --no-cache wget

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Database migrations (run as a one-off ECS task with the command
# `npx node-pg-migrate up`; the normal service still starts the server).
# node-pg-migrate is a devDependency, and NODE_ENV=production makes npm skip
# devDependencies even when named explicitly, so it is installed globally
# (with its own copy of pg) where `npx node-pg-migrate` finds it.
RUN npm install -g node-pg-migrate@7.6.1 && npm cache clean --force
COPY migrations ./migrations

COPY --from=builder /app/dist ./dist

# node:20-alpine already ships an unprivileged "node" user (uid 1000);
# reuse it instead of creating a new one.
USER node

# Documented default; actual bound port is still driven by PORT at runtime.
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- "http://localhost:${PORT:-4000}/health" || exit 1

CMD ["node", "dist/server.js"]
