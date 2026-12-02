import mysql from 'mysql2/promise';
import { config } from './config.js';

export const pool = mysql.createPool({
  ...config.db,
  waitForConnections: true,
  connectionLimit: 10,
  timezone: 'Z', // creation_date sai como "2024-10-20T02:29:37.000Z"
  charset: 'utf8mb4',
});

const TABLES = [
  // tabela principal — campos obrigatórios + extras (season/episode/plot/genre/file_path/torrent_hash)
  `CREATE TABLE IF NOT EXISTS media (
    id             CHAR(24)      NOT NULL,
    name           VARCHAR(255)  NOT NULL,
    ext            VARCHAR(10)   NOT NULL,
    imdbid         VARCHAR(16)   NULL,
    image          LONGTEXT      NULL,
    type           VARCHAR(20)   NOT NULL DEFAULT 'movies',
    disk           VARCHAR(50)   NOT NULL,
    hits           INT UNSIGNED  NOT NULL DEFAULT 0,
    imdbrating     VARCHAR(10)   NULL,
    creation_date  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    year           SMALLINT      NULL,
    subtitle       LONGTEXT      NULL,
    season         SMALLINT      NULL,
    episode        SMALLINT      NULL,
    plot           TEXT          NULL,
    genre          VARCHAR(255)  NULL,
    file_path      VARCHAR(1024) NULL,
    torrent_hash   CHAR(40)      NULL,
    PRIMARY KEY (id),
    KEY idx_type (type),
    KEY idx_imdbid (imdbid),
    KEY idx_creation (creation_date),
    KEY idx_hits (hits),
    KEY idx_name (name),
    KEY idx_series (type, name, season, episode)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS settings (
    k VARCHAR(64) NOT NULL PRIMARY KEY,
    v TEXT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS users (
    id            CHAR(24)     NOT NULL PRIMARY KEY,
    username      VARCHAR(64)  NOT NULL UNIQUE,
    display_name  VARCHAR(100) NULL,
    password_hash VARCHAR(255) NOT NULL,
    role          VARCHAR(16)  NOT NULL DEFAULT 'user',
    color         VARCHAR(16)  NULL,
    active        TINYINT(1)   NOT NULL DEFAULT 1,
    created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_login    DATETIME     NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS watch_progress (
    user_id    CHAR(24)  NOT NULL,
    media_id   CHAR(24)  NOT NULL,
    position   INT       NOT NULL DEFAULT 0,
    duration   INT       NOT NULL DEFAULT 0,
    updated_at DATETIME  NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, media_id),
    KEY idx_updated (updated_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS my_list (
    user_id    CHAR(24)     NOT NULL,
    item_key   VARCHAR(300) NOT NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, item_key)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS requests (
    id         CHAR(24)     NOT NULL PRIMARY KEY,
    user_id    CHAR(24)     NULL,
    imdbid     VARCHAR(16)  NULL,
    title      VARCHAR(255) NOT NULL,
    year       SMALLINT     NULL,
    type       VARCHAR(20)  NOT NULL DEFAULT 'movies',
    poster     VARCHAR(500) NULL,
    note       VARCHAR(500) NULL,
    admin_note VARCHAR(500) NULL,
    status     VARCHAR(16)  NOT NULL DEFAULT 'pending',
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_status (status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // metadados de torrents adicionados a partir da pesquisa (para pré-preencher a importação)
  `CREATE TABLE IF NOT EXISTS torrent_meta (
    hash       CHAR(40)     NOT NULL PRIMARY KEY,
    type       VARCHAR(20)  NOT NULL DEFAULT 'movies',
    imdbid     VARCHAR(16)  NULL,
    title      VARCHAR(255) NULL,
    year       SMALLINT     NULL,
    imdbrating VARCHAR(10)  NULL,
    poster     VARCHAR(600) NULL,
    genre      VARCHAR(255) NULL,
    plot       TEXT         NULL,
    season     SMALLINT     NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

// colunas acrescentadas depois da 1.ª versão (para bases de dados já existentes)
const COLUMNS = [
  ['media', 'season', 'SMALLINT NULL'],
  ['media', 'episode', 'SMALLINT NULL'],
  ['media', 'plot', 'TEXT NULL'],
  ['media', 'genre', 'VARCHAR(255) NULL'],
  ['media', 'file_path', 'VARCHAR(1024) NULL'],
  ['media', 'torrent_hash', 'CHAR(40) NULL'],
];

export async function migrate(retries = 30) {
  for (let i = 1; i <= retries; i++) {
    try {
      for (const sql of TABLES) await pool.query(sql);
      for (const [table, col, def] of COLUMNS) {
        const [rows] = await pool.query(
          'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
          [table, col]
        );
        if (!rows.length) await pool.query(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
      }
      return;
    } catch (err) {
      if (i === retries) throw err;
      console.warn(`[db] MySQL ainda não disponível (${err.code || err.message}); nova tentativa ${i}/${retries}…`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
