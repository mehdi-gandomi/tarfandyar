# ترفند‌یار — پنل + TinyASR محلی برای رونویسی فارسی/انگلیسی روی CPU
# TinyASR و مدل‌هایش GPL-3.0-or-later هستند؛ سورس آداپتور در tinyasr/ همین ریپوست.

FROM rust:1-bookworm AS tinyasr-builder
ARG TINYASR_REV=39021c5372df3d311c9968583c60331e03ab097b
WORKDIR /build
# فقط سورس موتور را می‌گیریم، نه همهٔ مدل‌های ریپوی upstream را.
RUN git clone --filter=blob:none --sparse https://github.com/dkaraush/tinyasr.git tinyasr-src \
 && cd tinyasr-src \
 && git checkout "$TINYASR_REV" \
 && git sparse-checkout set src include
COPY tinyasr ./adapter
RUN sed -i 's#tinyasr = { git = "https://github.com/dkaraush/tinyasr.git", rev = "39021c5372df3d311c9968583c60331e03ab097b" }#tinyasr = { path = "/build/tinyasr-src" }#' adapter/Cargo.toml \
 && cd adapter \
 && cargo build --release \
 && cp target/release/tarfandyar-tinyasr /usr/local/bin/tarfandyar-tinyasr

FROM node:22-bookworm-slim AS models
ARG TINYASR_REV=39021c5372df3d311c9968583c60331e03ab097b
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /opt/tinyasr/models \
 && cd /opt/tinyasr/models \
 && curl -fL --retry 3 -o fa.tzf.gz "https://raw.githubusercontent.com/dkaraush/tinyasr/${TINYASR_REV}/models/fa.tzf.gz" \
 && curl -fL --retry 3 -o en-ru-uk.tzf.gz "https://raw.githubusercontent.com/dkaraush/tinyasr/${TINYASR_REV}/models/en-ru-uk.tzf.gz" \
 && curl -fL --retry 3 -o silero_vad.onnx.gz "https://raw.githubusercontent.com/dkaraush/tinyasr/${TINYASR_REV}/models/silero_vad.onnx.gz" \
 && echo "aaec798b1752cac92070a21f76ade1eb5773d118990345006f92891978a81514  fa.tzf.gz" | sha256sum -c - \
 && echo "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53  en-ru-uk.tzf.gz" | sha256sum -c - \
 && echo "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13  silero_vad.onnx.gz" | sha256sum -c - \
 && gzip -d fa.tzf.gz en-ru-uk.tzf.gz silero_vad.onnx.gz

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    PORT=4173 \
    DATA_FILE=/data/db.json \
    TRANSCRIBE_PROVIDER=tinyasr \
    TRANSCRIBE_LANGUAGE=fa \
    TINYASR_BIN=/usr/local/bin/tarfandyar-tinyasr \
    TINYASR_MODEL=/opt/tinyasr/models/fa.tzf \
    TINYASR_MODEL_EN=/opt/tinyasr/models/en-ru-uk.tzf \
    TINYASR_VAD=/opt/tinyasr/models/silero_vad.onnx \
    TINYASR_THREADS=4 \
    MEDIA_DIR=/data/media

WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates ffmpeg yt-dlp \
 && rm -rf /var/lib/apt/lists/*

COPY --from=tinyasr-builder /usr/local/bin/tarfandyar-tinyasr /usr/local/bin/tarfandyar-tinyasr
COPY --from=models /opt/tinyasr/models /opt/tinyasr/models
COPY package.json server.js ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts

RUN mkdir -p /data/media && chown -R node:node /app /data /opt/tinyasr
VOLUME ["/data"]

USER node
EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4173)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
