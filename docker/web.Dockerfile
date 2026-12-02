# Imagem única para o site (/) e o painel de admin (/admin) servidos por nginx
FROM node:20-alpine AS web
WORKDIR /src/web
COPY web/package*.json ./
RUN npm ci || npm install
COPY web/ ./
RUN npm run build

FROM node:20-alpine AS admin
WORKDIR /src/admin
COPY admin/package*.json ./
RUN npm ci || npm install
COPY admin/ ./
RUN npm run build

FROM nginx:1.27-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web /src/web/dist /usr/share/nginx/html
COPY --from=admin /src/admin/dist /usr/share/nginx/html/admin
EXPOSE 80
