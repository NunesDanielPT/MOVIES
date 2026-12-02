FROM node:20-alpine
# ffmpeg: converte .mkv/.avi/… para .mp4 na importação
RUN apk add --no-cache ffmpeg
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev
COPY src ./src
EXPOSE 4000
CMD ["node", "src/index.js"]
