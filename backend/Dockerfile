FROM node:24-bookworm
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
COPY backend/prisma ./prisma
RUN npm ci --no-audit --no-fund && npm run generate
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build
COPY data/demo/*.mock.json /app/data/demo/
COPY miniprogram/assets/mock/*.png /app/miniprogram/assets/mock/
RUN install -d -m 700 -o node -g node /app/uploads
USER node
EXPOSE 3100
CMD ["node", "dist/main.js"]
