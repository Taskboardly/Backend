FROM node:22-alpine AS deps

WORKDIR /app
RUN apk add --no-cache openssl
COPY package*.json ./
RUN npm ci

FROM deps AS builder

WORKDIR /app
COPY . .
RUN npx prisma generate
RUN npm run build

FROM node:22-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache openssl
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY prisma ./prisma
RUN mkdir -p uploads logs
EXPOSE 3000
# DATABASE_URL được compose truyền vào, prisma đọc trực tiếp từ schema.prisma
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
