FROM node:24-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-bookworm-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 ASSETS_DB_PATH=/tmp/assets-build.sqlite
RUN npm run build && rm -f /tmp/assets-build.sqlite*

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3210 HOSTNAME=0.0.0.0 ASSETS_DB_PATH=/app/data/assets.sqlite
RUN mkdir -p /app/data /app/backup && chown node:node /app/data /app/backup
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=deps --chown=node:node /app/node_modules/nodemailer ./node_modules/nodemailer
COPY --from=deps --chown=node:node /app/node_modules/write-excel-file ./node_modules/write-excel-file
COPY --from=deps --chown=node:node /app/node_modules/fflate ./node_modules/fflate
COPY --from=builder --chown=node:node /app/scripts/backup.mjs /app/scripts/restore.mjs /app/scripts/check-backup.mjs /app/scripts/notification-worker.mjs /app/scripts/microsoft-sync.mjs /app/scripts/apply-pending-restore.mjs /app/scripts/seed-location-drafts.mjs ./scripts/
COPY --from=builder --chown=node:node /app/src/lib/offboarding/offboarding-core.mjs ./src/lib/offboarding/
COPY --from=builder --chown=node:node /app/src/lib/onboarding/onboarding-core.mjs ./src/lib/onboarding/
COPY --from=builder --chown=node:node /app/src/lib/microsoft/microsoft-directory-core.mjs /app/src/lib/microsoft/mailbox-settings.mjs /app/src/lib/microsoft/microsoft-mail.mjs ./src/lib/microsoft/
COPY --from=builder --chown=node:node /app/src/lib/database/help-files-backup.mjs ./src/lib/database/
COPY --from=builder --chown=node:node /app/src/lib/reporting/scheduled-inventory-delivery.mjs /app/src/lib/reporting/scheduled-inventory-settings.mjs /app/src/lib/reporting/scheduled-inventory-workbook.mjs ./src/lib/reporting/
COPY --from=builder --chown=node:node /app/scripts/docker-entrypoint.mjs ./scripts/
COPY --from=builder --chown=node:node /app/scripts/worker-loop.mjs ./scripts/
USER node
EXPOSE 3210
ENTRYPOINT ["node", "scripts/docker-entrypoint.mjs"]
CMD ["node", "server.js"]
