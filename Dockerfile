# ترفند‌یار — ایمیج سبک برای هاست‌های کانتینری (Railway / Northflank / Liara / VPS)
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=4173 \
    DATA_FILE=/data/db.json

WORKDIR /app

# هیچ وابستگی خارجی ندارد؛ فقط فایل‌های لازم برای اجرا کپی می‌شوند.
COPY package.json server.js ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts

# داده روی volume می‌نشیند تا با ری‌استارت کانتینر نپرد.
RUN mkdir -p /data && chown -R node:node /app /data
VOLUME ["/data"]

USER node
EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/health" || exit 1

CMD ["node", "server.js"]
