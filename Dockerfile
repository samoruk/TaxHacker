FROM node:24-slim AS base

# Default environment variables
ENV PORT=7331
ENV NODE_ENV=production
#ENV DATABASE_URL=postgresql://postgres:postgres@localhost:5432/taxhacker

# Build stage
FROM base AS builder

# Install dependencies required for Prisma
RUN apt-get update && apt-get install -y openssl

WORKDIR /app

# Copy package files
COPY package*.json ./
COPY prisma ./prisma/

# Install dependencies
RUN npm ci

# Copy source code
COPY . .

RUN chmod +x ./node_modules/.bin/prisma
RUN chmod +x node_modules/.bin/next

# shown in the sidebar; build with GIT_COMMIT=$(git rev-parse --short HEAD) podman-compose build app
ARG GIT_COMMIT=""

# migrations run at container start (entrypoint); there is no database during the image build
RUN npx prisma generate && npx next build

# Production stage
FROM base

# Install required system dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    ghostscript \
    graphicsmagick \
    openssl \
    libwebp-dev \
    postgresql-client \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Create upload directory and set permissions
# Create directory for uploads
RUN mkdir -p /app/upload /app/data

# Copy built assets from builder
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/next.config.ts ./

# Copy and set up entrypoint script
COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 7331

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["npm", "start"]
