# Debian (glibc) em vez de Alpine (musl): o resolver de DNS do musl dá EAI_AGAIN em várias redes Docker
FROM node:20-bookworm-slim
# ffmpeg: converte .mkv/.avi/… para .mp4 (traz NVENC para NVIDIA e VAAPI para Intel/AMD)
# ca-certificates: HTTPS para as APIs externas
# drivers VAAPI (só amd64): conversão com a gráfica Intel (Quick Sync) / AMD quando o /dev/dri é passado ao contentor
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates wget \
 && if [ "$(dpkg --print-architecture)" = "amd64" ]; then \
      apt-get install -y --no-install-recommends intel-media-va-driver i965-va-driver mesa-va-drivers vainfo || true; \
    fi \
 && rm -rf /var/lib/apt/lists/*
# o NVIDIA Container Toolkit injeta o driver (libnvidia-encode) quando a GPU é passada ao contentor
ENV NVIDIA_DRIVER_CAPABILITIES=compute,video,utility
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev
COPY src ./src
# versão (commit) e data — aparecem em /api/health e no painel
ARG APP_VERSION=dev
ARG BUILD_DATE=
ENV APP_VERSION=$APP_VERSION BUILD_DATE=$BUILD_DATE
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:4000/api/health >/dev/null 2>&1 || exit 1
CMD ["node", "src/index.js"]
