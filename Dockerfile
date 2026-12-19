FROM node:20-alpine

WORKDIR /app

# Install production dependencies first for optimal Docker layer caching
COPY package*.json ./
RUN npm ci --omit=dev

# Copy application source
COPY src ./src
COPY scripts ./scripts
COPY public ./public

ENV NODE_ENV=production
ENV PORT=5000

USER node

EXPOSE 5000

CMD ["node", "src/server.js"]
