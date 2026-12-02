# Debian (glibc) em vez de Alpine (musl): o resolver de DNS do musl dá EAI_AGAIN em várias redes Docker
FROM node:20-bookworm-slim
# ffmpeg: converte .mkv/.avi/… para .mp4 na importação · ca-certificates: HTTPS para as APIs externas
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates wget \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev
COPY src ./src
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:4000/api/health >/dev/null 2>&1 || exit 1
CMD ["node", "src/index.js"]
