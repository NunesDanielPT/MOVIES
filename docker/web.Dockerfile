# Imagem única para o site (/) e o painel de admin (/admin) servidos por nginx
FROM node:20-alpine AS web
WORKDIR /src/web
COPY web/package*.json ./
RUN npm ci || npm install
COPY web/ ./
ARG APP_VERSION=dev
ENV VITE_APP_VERSION=$APP_VERSION
RUN npm run build

FROM node:20-alpine AS admin
WORKDIR /src/admin
COPY admin/package*.json ./
RUN npm ci || npm install
COPY admin/ ./
ARG APP_VERSION=dev
ENV VITE_APP_VERSION=$APP_VERSION
RUN npm run build

FROM nginx:1.27-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web /src/web/dist /usr/share/nginx/html
COPY --from=admin /src/admin/dist /usr/share/nginx/html/admin
COPY docker/40-movies-config.sh /docker-entrypoint.d/40-movies-config.sh
RUN chmod +x /docker-entrypoint.d/40-movies-config.sh
EXPOSE 80
