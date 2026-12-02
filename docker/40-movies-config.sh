#!/bin/sh
# Gera a configuração do front-end a partir das variáveis do contentor (sem reconstruir a imagem).
#   API_URL   → onde está a API. Vazio = mesmo domínio (/api, via este nginx).
#               Ex.: https://api.dominio.pt  (o /api é acrescentado sozinho; sem https:// assume o protocolo do site)
#   SITE_URL  → endereço público do site (link "Abrir o site" no admin)
#   ADMIN_URL → endereço público do admin (link "Administração" no site)
set -e
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
CFG="window.__MOVIES_CONFIG__ = { apiUrl: \"$(esc "${API_URL:-}")\", siteUrl: \"$(esc "${SITE_URL:-}")\", adminUrl: \"$(esc "${ADMIN_URL:-}")\" };"
echo "$CFG" > /usr/share/nginx/html/config.js
echo "$CFG" > /usr/share/nginx/html/admin/config.js
echo "[movies] config: API_URL='${API_URL:-/api}' SITE_URL='${SITE_URL:-}' ADMIN_URL='${ADMIN_URL:-}'"
