FROM node:26.11.0-bookworm
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && mkdir .data && chown node .data
COPY . .
USER node
CMD ["node","api.ts"]
