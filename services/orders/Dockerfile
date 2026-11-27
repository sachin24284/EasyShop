FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY server.js package.json ./
USER node
EXPOSE 4003
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://localhost:4003/health || exit 1
CMD ["node", "server.js"]
