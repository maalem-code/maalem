# The Maalem hosted service (sign-in, pairing, signalling) with the web UI it serves.
# Build from the repository root:  docker build -f deploy/relay/Dockerfile -t maalem-relay .

FROM oven/bun:1 AS ui
WORKDIR /app
COPY package.json bun.lock ./
COPY packages ./packages
COPY extensions ./extensions
RUN bun install --frozen-lockfile --filter @maalem/ui
RUN bun run --cwd packages/ui build

FROM oven/bun:1 AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY packages ./packages
COPY extensions ./extensions
RUN bun install --frozen-lockfile --production --filter @maalem/relay

FROM oven/bun:1
WORKDIR /app
ENV NODE_ENV=production PORT=8080 RELAY_UI=/app/ui
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages/relay ./packages/relay
COPY --from=deps /app/packages/protocol ./packages/protocol
COPY package.json ./
COPY --from=ui /app/packages/ui/dist ./ui
USER bun
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD bun -e "const r=await fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/version');process.exit(r.ok?0:1)"
CMD ["bun", "packages/relay/src/main.ts"]
