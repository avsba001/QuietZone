FROM node:22-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force

COPY src ./src
COPY docker-entrypoint.sh /usr/local/bin/quietzone-ts3-entrypoint
RUN chmod 0755 /usr/local/bin/quietzone-ts3-entrypoint \
    && mkdir -p /data

ENV TS3_IDENTITY_FILE=/data/ts3-identities.json
VOLUME ["/data"]

ENTRYPOINT ["/usr/local/bin/quietzone-ts3-entrypoint"]
CMD ["node", "src/main.mjs"]
