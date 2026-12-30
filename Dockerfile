FROM node:22-bookworm-slim
ENV NEXT_TELEMETRY_DISABLED=1 CONTAINER=1
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && chown -R node:node /app/.next
USER node
EXPOSE 3311
CMD ["node","--import","tsx","src/server.ts","--prod"]
