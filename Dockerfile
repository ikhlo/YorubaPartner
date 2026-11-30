FROM node:24-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -o node -g node -m 0700 /data
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --chown=node:node *.mjs ./
COPY --chown=node:node public ./public
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173 PILOT_DB=/data/pilot.sqlite
USER node
EXPOSE 4173
CMD ["node","server.mjs"]
