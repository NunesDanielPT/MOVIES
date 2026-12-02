import 'dotenv/config';

/**
 * Configuração de arranque (variáveis de ambiente).
 * Tudo o que é "de negócio" (uTorrent, OMDb, discos, acesso…) é editável no painel
 * de admin → Definições; as variáveis abaixo só servem de valor inicial.
 */
export const config = {
  port: Number(process.env.PORT || 4000),
  // aceita "https://site.pt", "site.pt" ou "https://site.pt/" (normaliza para a origem exata)
  corsOrigins: (process.env.CORS_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean)
    .map((o) => (o === '*' ? o : (/^https?:\/\//i.test(o) ? o : `https://${o}`).replace(/\/+$/, '').toLowerCase())),
  jwtSecret: process.env.JWT_SECRET || 'muda-isto-por-uma-string-longa',
  adminUser: process.env.ADMIN_USER || 'admin',
  adminPass: process.env.ADMIN_PASS || 'admin',
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'movies',
    password: process.env.DB_PASS || 'movies',
    database: process.env.DB_NAME || 'movies',
  },
  // ligação ao MySQL:
  //   DB_SSL=true    → TLS sem verificar o certificado (MySQL 8 traz certificados próprios por defeito)
  //   DB_SSL=verify  → TLS com verificação do certificado
  //   DB_SSL=false   → nunca TLS
  //   (vazio)        → sem TLS; passa sozinho a TLS se o MySQL exigir (caching_sha2_password)
  dbSsl: (process.env.DB_SSL || '').trim().toLowerCase(),
  // alternativa a TLS: deixa o mysql2 pedir a chave pública ao servidor (só em redes de confiança)
  dbAllowPublicKeyRetrieval: process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true',
  // nome da tabela de filmes/séries numa base de dados já existente (por defeito "media").
  // Se for outro, a API cria uma VIEW "media" que aponta para ela — os dados ficam na tua tabela.
  mediaTable: (process.env.MEDIA_TABLE || 'media').trim(),
};

export function parseDisks(raw) {
  // '{"earth":"/media/earth"}'  ou  'earth:/media/earth,jupiter:/media/jupiter'
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return Object.fromEntries(
      String(raw).split(',').map((p) => p.trim()).filter(Boolean).map((p) => {
        const i = p.indexOf(':');
        return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
      })
    );
  }
}

export function parsePathMap(raw) {
  // "D:\Torrents=>/media/torrents;/downloads=>/data/dl"
  if (!raw) return [];
  return String(raw).split(';').map((p) => p.split('=>').map((s) => s.trim())).filter((p) => p.length === 2 && p[0]);
}
