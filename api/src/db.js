import mysql from 'mysql2/promise';
import { config } from './config.js';

function sslOption(mode) {
  if (mode === 'true' || mode === '1' || mode === 'on') return { rejectUnauthorized: false };
  if (mode === 'verify') return { rejectUnauthorized: true };
  return undefined;
}

let useSsl = sslOption(config.dbSsl);

function connOptions() {
  return {
    ...config.db,
    ssl: useSsl,
    allowPublicKeyRetrieval: config.dbAllowPublicKeyRetrieval,
    charset: 'utf8mb4',
  };
}

function makePool() {
  return mysql.createPool({
    ...connOptions(),
    waitForConnections: true,
    connectionLimit: 10,
    timezone: 'Z', // creation_date sai como "2024-10-20T02:29:37.000Z"
  });
}

// "let" → os outros módulos veem o pool novo se a ligação passar a TLS
export let pool = makePool();

/** MySQL 8 com caching_sha2_password sem TLS → tenta outra vez com TLS (a não ser que DB_SSL=false) */
async function upgradeToTlsIfNeeded(err) {
  if (err?.code !== 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' || useSsl || config.dbSsl === 'false') return false;
  console.warn('[db] o MySQL exige TLS para este utilizador (caching_sha2_password) — a ligar com TLS');
  useSsl = { rejectUnauthorized: false };
  const old = pool;
  pool = makePool();
  old.end().catch(() => {});
  return true;
}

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

  // logs detalhados dos pedidos recebidos e feitos pela API
  `CREATE TABLE IF NOT EXISTS api_logs (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    ts            DATETIME(3)  NOT NULL,
    direction     VARCHAR(4)   NOT NULL,
    source        VARCHAR(60)  NULL,
    method        VARCHAR(10)  NULL,
    url           TEXT         NULL,
    host          VARCHAR(255) NULL,
    port          INT          NULL,
    path          VARCHAR(1000) NULL,
    status        INT          NULL,
    ok            TINYINT(1)   NOT NULL DEFAULT 1,
    duration_ms   INT          NULL,
    user_id       CHAR(24)     NULL,
    username      VARCHAR(100) NULL,
    ip            VARCHAR(64)  NULL,
    error_code    VARCHAR(64)  NULL,
    error_message TEXT         NULL,
    details       LONGTEXT     NULL,
    KEY idx_ts (ts),
    KEY idx_ok (ok, ts),
    KEY idx_source (source, ts)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // auditoria das ações dos administradores
  `CREATE TABLE IF NOT EXISTS mesh_tokens (
    id           CHAR(24)     NOT NULL PRIMARY KEY,
    label        VARCHAR(120) NOT NULL,
    token_hash   CHAR(64)     NOT NULL,
    token_prefix VARCHAR(16)  NOT NULL,
    allow_stream TINYINT(1)   NOT NULL DEFAULT 1,
    created_by   VARCHAR(100) NULL,
    created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at DATETIME     NULL,
    last_ip      VARCHAR(64)  NULL,
    last_server  VARCHAR(255) NULL,
    uses         INT UNSIGNED NOT NULL DEFAULT 0,
    revoked      TINYINT(1)   NOT NULL DEFAULT 0,
    UNIQUE KEY uq_hash (token_hash)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS mesh_peers (
    id           CHAR(8)      NOT NULL PRIMARY KEY,
    name         VARCHAR(120) NOT NULL,
    url          VARCHAR(500) NOT NULL,
    token        VARCHAR(255) NOT NULL,
    enabled      TINYINT(1)   NOT NULL DEFAULT 1,
    remote_name  VARCHAR(255) NULL,
    remote_version VARCHAR(32) NULL,
    status       VARCHAR(16)  NULL,
    last_error   VARCHAR(1000) NULL,
    last_checked DATETIME     NULL,
    latency_ms   INT          NULL,
    movies       INT          NULL,
    series       INT          NULL,
    episodes     INT          NULL,
    created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS audit_log (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    ts          DATETIME(3)  NOT NULL,
    user_id     CHAR(24)     NULL,
    username    VARCHAR(100) NULL,
    ip          VARCHAR(64)  NULL,
    action      VARCHAR(64)  NOT NULL,
    label       VARCHAR(255) NULL,
    entity_type VARCHAR(32)  NULL,
    entity_id   VARCHAR(255) NULL,
    entity_name VARCHAR(255) NULL,
    summary     VARCHAR(1000) NULL,
    ok          TINYINT(1)   NOT NULL DEFAULT 1,
    status      INT          NULL,
    changes     LONGTEXT     NULL,
    meta        LONGTEXT     NULL,
    KEY idx_ts (ts),
    KEY idx_action (action),
    KEY idx_user (username)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // últimas pesquisas em Admin → Procurar
  `CREATE TABLE IF NOT EXISTS discover_searches (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    q          VARCHAR(200) NOT NULL,
    type       VARCHAR(10)  NULL,
    results    INT          NOT NULL DEFAULT 0,
    user_id    CHAR(24)     NULL,
    created_at DATETIME     NOT NULL,
    KEY idx_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // segurança: um registo por dispositivo com sessão (site, APK telemóvel, APK TV, painel)
  `CREATE TABLE IF NOT EXISTS devices (
    id          CHAR(24)     NOT NULL PRIMARY KEY,
    user_id     CHAR(24)     NOT NULL,
    client_id   VARCHAR(64)  NULL,
    name        VARCHAR(120) NULL,
    kind        VARCHAR(16)  NOT NULL DEFAULT 'web',
    user_agent  VARCHAR(300) NULL,
    status      VARCHAR(16)  NOT NULL DEFAULT 'active',
    ip          VARCHAR(64)  NULL,
    location    VARCHAR(120) NULL,
    created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    approved_at DATETIME     NULL,
    last_seen   DATETIME     NULL,
    KEY idx_user (user_id),
    KEY idx_client (user_id, client_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // IPs de onde cada conta entrou (para o alerta "demasiados IPs")
  `CREATE TABLE IF NOT EXISTS user_ips (
    user_id    CHAR(24)     NOT NULL,
    ip         VARCHAR(64)  NOT NULL,
    location   VARCHAR(120) NULL,
    first_seen DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, ip),
    KEY idx_seen (last_seen)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // sessões de visualização (tráfego por utilizador/dispositivo/título)
  `CREATE TABLE IF NOT EXISTS play_sessions (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id     CHAR(24)     NULL,
    username    VARCHAR(100) NULL,
    device_id   CHAR(24)     NULL,
    device_name VARCHAR(120) NULL,
    kind        VARCHAR(16)  NOT NULL DEFAULT 'web',
    media_id    VARCHAR(96)  NULL,
    title       VARCHAR(300) NULL,
    ip          VARCHAR(64)  NULL,
    location    VARCHAR(120) NULL,
    started_at  DATETIME     NOT NULL,
    last_at     DATETIME     NOT NULL,
    bytes       BIGINT UNSIGNED NOT NULL DEFAULT 0,
    KEY idx_started (started_at),
    KEY idx_user (user_id, started_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS security_alerts (
    id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    ts        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    type      VARCHAR(32)  NOT NULL,
    severity  VARCHAR(12)  NOT NULL DEFAULT 'warn',
    user_id   CHAR(24)     NULL,
    username  VARCHAR(100) NULL,
    device_id CHAR(24)     NULL,
    ip        VARCHAR(64)  NULL,
    message   VARCHAR(500) NOT NULL,
    action    VARCHAR(32)  NULL,
    seen      TINYINT(1)   NOT NULL DEFAULT 0,
    KEY idx_ts (ts)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // metadados de torrents adicionados a partir da pesquisa (para pré-preencher a importação)
  // de onde veio cada torrent (magnet ou o próprio .torrent): para o voltar a pôr no uTorrent se ele o perder
  // ("Can't open .torrent file"), sem descarregar outra vez
  // legendas noutras línguas (a padrão fica em media.subtitle, que é a que as apps usam)
  `CREATE TABLE IF NOT EXISTS media_subtitles (
    id         CHAR(24)     NOT NULL PRIMARY KEY,
    media_id   CHAR(24)     NOT NULL,
    lang       VARCHAR(8)   NULL,
    data       MEDIUMTEXT   NOT NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_media (media_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS torrent_sources (
    hash       CHAR(40)     NOT NULL PRIMARY KEY,
    kind       VARCHAR(10)  NOT NULL,
    data       MEDIUMTEXT   NOT NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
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
  // fotografias de perfil (fora da tabela users para não pesar nas consultas)
  // perfis dentro de uma conta ("Quem está a ver?"). O perfil principal é a própria conta (id do utilizador);
  // os outros têm id próprio, que é usado no lugar do user_id em watch_progress / my_list
  `CREATE TABLE IF NOT EXISTS profiles (
    id         CHAR(24)    NOT NULL PRIMARY KEY,
    user_id    CHAR(24)    NOT NULL,
    name       VARCHAR(40) NOT NULL,
    color      VARCHAR(16) NULL,
    icon       VARCHAR(16) NULL,
    kids       TINYINT(1)  NOT NULL DEFAULT 0,
    created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_user (user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS user_avatars (
    user_id    CHAR(24)    NOT NULL PRIMARY KEY,
    mime       VARCHAR(40) NOT NULL,
    image      MEDIUMBLOB  NOT NULL,
    updated_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  // novidades (página Novidades do painel): cópia dos pull requests do GitHub, para funcionar sem rede (lib/changelog.js)
  `CREATE TABLE IF NOT EXISTS changelog (
    number      INT          NOT NULL PRIMARY KEY,
    title       VARCHAR(300) NOT NULL,
    body        MEDIUMTEXT   NULL,
    state       VARCHAR(10)  NOT NULL,
    merged_at   DATETIME     NULL,
    created_at  DATETIME     NULL,
    updated_at  DATETIME     NULL,
    url         VARCHAR(300) NULL,
    author      VARCHAR(100) NULL,
    merge_sha   CHAR(40)     NULL,
    KEY idx_merged (merged_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  // testes de rede feitos pelos utilizadores (sem IP)
  `CREATE TABLE IF NOT EXISTS net_tests (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id         CHAR(24)     NULL,
    username        VARCHAR(100) NULL,
    device_name     VARCHAR(120) NULL,
    kind            VARCHAR(16)  NOT NULL DEFAULT 'web',
    client          VARCHAR(80)  NULL,
    conn            VARCHAR(40)  NULL,
    ping_ms         FLOAT NULL,
    jitter_ms       FLOAT NULL,
    loss_pct        FLOAT NULL,
    down_mbps       FLOAT NULL,
    up_mbps         FLOAT NULL,
    inet_ping_ms    FLOAT NULL,
    inet_down_mbps  FLOAT NULL,
    server_load     FLOAT NULL,
    server_out_mbps FLOAT NULL,
    server_streams  INT NULL,
    verdict         VARCHAR(32)  NULL,
    created_at      DATETIME     NOT NULL,
    KEY idx_created (created_at),
    KEY idx_user (user_id)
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
  // compatibilidade com o browser (lib/compat.js): NULL = por analisar, '' = ok, 'audio:ac3,…' = problemas
  ['media', 'compat', 'VARCHAR(120) NULL'],
  // tamanho do ficheiro de vídeo (lib/sizes.js): file_size_at NULL = por medir; file_size NULL com data = ficheiro em falta
  ['media', 'file_size', 'BIGINT NULL'],
  ['media', 'file_size_at', 'DATETIME NULL'],
  // séries: intro (segundos desde o início) e créditos (duração em segundos, contada a partir do fim)
  ['media', 'intro_start', 'FLOAT NULL'],
  ['media', 'intro_end', 'FLOAT NULL'],
  ['media', 'credits_len', 'FLOAT NULL'],
  // de onde vêm as marcas: NULL = nunca analisado · 'manual' · 'auto' (lib/detect.js) · 'none' (analisado, nada fiável)
  ['media', 'markers_src', 'VARCHAR(8) NULL'],
  ['media', 'markers_conf', 'FLOAT NULL'],      // confiança da deteção automática (0..1)
  ['media', 'markers_at', 'DATETIME NULL'],
  // há uma cena depois dos créditos: o leitor mostra "Próximo episódio", mas não passa sozinho
  ['media', 'post_credits', 'TINYINT(1) NULL'],
  // sincronização da legenda padrão (lib/subalign.js): NULL = por verificar · 'ok' · 'auto' (corrigida) · 'manual'
  // · 'unsure' (sem confiança) · 'mismatch' (parece de outra versão) — e o resumo em texto
  ['media', 'subtitle_sync', 'VARCHAR(12) NULL'],
  ['media', 'subtitle_sync_info', 'VARCHAR(255) NULL'],
  // hash do OpenSubtitles e nome do ficheiro ORIGINAL (do torrent, antes de converter): encontram a legenda
  // feita para esse release mesmo depois de o ficheiro passar a MP4
  ['media', 'os_hash', 'CHAR(16) NULL'],
  ['media', 'os_size', 'BIGINT NULL'],
  ['media', 'source_name', 'VARCHAR(255) NULL'],
  // de onde veio a legenda padrão (ex.: 'os:1955483') e a troca automática: quando e o que já se tentou
  ['media', 'subtitle_src', 'VARCHAR(40) NULL'],
  ['media', 'subtitle_fix_at', 'DATETIME NULL'],
  ['media', 'subtitle_fix_tried', 'VARCHAR(600) NULL'],
  ['media', 'whisper_at', 'DATETIME NULL'],          // quando o Whisper gerou (ou tentou gerar) uma legenda
  // onde o vídeo começa a sério (segundos): salta publicidade/lixo do início sem mexer no ficheiro
  ['media', 'start_at', 'FLOAT NULL'],
  // língua da legenda padrão (a de media.subtitle), ex.: por, eng
  ['media', 'subtitle_lang', 'VARCHAR(8) NULL'],
  // língua original do título (ISO 639-1, ex.: fr) e de onde veio: imdb · whisper · manual (lib/lang.js)
  ['media', 'lang', 'VARCHAR(8) NULL'],
  ['media', 'lang_src', 'VARCHAR(8) NULL'],
  ['media', 'lang_at', 'DATETIME NULL'],         // quando se perguntou ao IMDb (só títulos novos)
  ['media', 'lang_detect_at', 'DATETIME NULL'],  // quando o Whisper tentou detetar a língua (verificação em massa)
  // línguas das faixas de áudio do ficheiro, pela ordem (ex.: "pt,fr"; "" = sem indicação) — lib/compat.js
  ['media', 'audio_langs', 'VARCHAR(120) NULL'],
];

const q = (name) => `\`${String(name).replace(/`/g, '')}\``;

async function tableInfo(name) {
  const [rows] = await pool.query(
    'SELECT TABLE_TYPE AS type, TABLE_COLLATION AS collation FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [name]
  );
  return rows[0] || null;
}

const USER_COLUMNS = [
  ['users', 'sessions_valid_after', 'DATETIME NULL'], // sessões criadas antes disto deixam de valer
  ['users', 'max_devices', 'INT NULL'],               // NULL = valor global
  ['users', 'avatar_at', 'DATETIME NULL'],            // quando mudou a fotografia de perfil
  ['users', 'max_streams', 'INT NULL'],
  ['users', 'traffic_cap_gb', 'INT NULL'],            // NULL = global, 0 = sem limite
  ['users', 'stream_mbps', 'INT NULL'],               // NULL = global, 0 = sem limite
];

// APIMesh: tokens que dou a outros servidores e servidores a que estou ligado
const MESH_TOKEN_COLUMNS = [
  ['mesh_tokens', 'allow_download', 'TINYINT(1) NOT NULL DEFAULT 0'], // quem tem este token pode pôr downloads no meu uTorrent
  ['mesh_tokens', 'allow_edit', 'TINYINT(1) NOT NULL DEFAULT 0'], // quem tem este token pode editar informação/capa/legendas/intro (nunca ficheiros)
];
const MESH_PEER_COLUMNS = [
  ['mesh_peers', 'can_download', 'TINYINT(1) NOT NULL DEFAULT 0'], // o dono deixa-me pôr downloads no uTorrent dele
  ['mesh_peers', 'can_edit', 'TINYINT(1) NOT NULL DEFAULT 0'],    // o dono deu-me permissão para editar os títulos dele
];
const REQUEST_COLUMNS = [
  ['requests', 'imdbrating', 'VARCHAR(16) NULL'],
  ['requests', 'genre', 'VARCHAR(255) NULL'],
  ['requests', 'plot', 'TEXT NULL'],
  ['requests', 'stars', 'VARCHAR(500) NULL'],
  ['requests', 'years', 'VARCHAR(32) NULL'],
  ['requests', 'imdb_checked_at', 'DATETIME NULL'],
];

async function addMissingColumns(table, list = COLUMNS) {
  for (const [, col, def] of list) {
    const [rows] = await pool.query(
      'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
      [table, col]
    );
    if (!rows.length) {
      await pool.query(`ALTER TABLE ${q(table)} ADD COLUMN ${col} ${def}`);
      console.log(`[db] coluna "${col}" acrescentada a ${table}`);
    }
  }
}

/**
 * Cria/atualiza as tabelas. Funciona com:
 *  - base de dados nova (cria tudo)
 *  - base de dados tua já existente: usa a tua tabela (MEDIA_TABLE), só ACRESCENTA colunas opcionais
 *    (season, episode, plot, genre, file_path, torrent_hash — todas NULL) e nunca apaga nem altera dados.
 *    As tabelas novas (users, settings, …) usam o mesmo charset/collation da tua tabela.
 */
async function migrateOnce() {
  const base = config.mediaTable;
  if (base === 'media') {
    await pool.query(TABLES[0]);
  } else {
    const info = await tableInfo(base);
    if (!info) throw Object.assign(new Error(`A tabela "${base}" (MEDIA_TABLE) não existe na base de dados "${config.db.database}"`), { noRetry: true });
    const media = await tableInfo('media');
    if (media && media.type !== 'VIEW') {
      throw Object.assign(new Error(`Já existe uma tabela "media" na base de dados — não posso criar a view para "${base}". Usa MEDIA_TABLE=media ou renomeia uma delas.`), { noRetry: true });
    }
  }
  await addMissingColumns(base);

  // tabelas auxiliares com a mesma collation da tabela de média (evita "Illegal mix of collations")
  const coll = (await tableInfo(base))?.collation || 'utf8mb4_unicode_ci';
  const charset = coll.split('_')[0];
  for (const sql of TABLES.slice(1)) {
    await pool.query(sql.replace(/DEFAULT CHARSET=\w+ COLLATE=\w+/, `DEFAULT CHARSET=${charset} COLLATE=${coll}`));
  }
  await addMissingColumns('requests', REQUEST_COLUMNS);
  await addMissingColumns('users', USER_COLUMNS);
  await addMissingColumns('mesh_tokens', MESH_TOKEN_COLUMNS);
  await addMissingColumns('mesh_peers', MESH_PEER_COLUMNS);
  // ids remotos do APIMesh (r.<servidor>.<id>) não cabem em CHAR(24)
  const [[wp]] = await pool.query("SELECT CHARACTER_MAXIMUM_LENGTH AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'watch_progress' AND COLUMN_NAME = 'media_id'");
  if (wp && Number(wp.n) < 96) await pool.query('ALTER TABLE watch_progress MODIFY media_id VARCHAR(96) NOT NULL');

  if (base !== 'media') {
    // recriada a cada arranque para incluir colunas novas
    await pool.query(`CREATE OR REPLACE SQL SECURITY INVOKER VIEW media AS SELECT * FROM ${q(base)}`);
    console.log(`[db] a usar a tabela existente "${base}" (através da view "media")`);
  }
}

/** cria a base de dados DB_NAME no teu MySQL se ainda não existir */
async function ensureDatabase() {
  const { database, ...conn } = connOptions();
  const c = await mysql.createConnection(conn);
  try {
    const [rows] = await c.query('SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [database]);
    if (!rows.length) {
      await c.query(`CREATE DATABASE ${q(database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      console.log(`[db] base de dados "${database}" criada em ${conn.host}`);
    }
  } finally {
    await c.end().catch(() => {});
  }
}

export async function migrate(retries = 30) {
  for (let i = 1; i <= retries; i++) {
    try {
      await ensureDatabase();
      await migrateOnce();
      return;
    } catch (err) {
      if (await upgradeToTlsIfNeeded(err)) { i--; continue; }
      if (err?.code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED') {
        err.message = 'O MySQL exige TLS ou chave pública para este utilizador (caching_sha2_password). Põe DB_SSL=true, ou DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true se a ligação for numa rede de confiança.';
        err.noRetry = true;
      }
      if (err?.code === 'HANDSHAKE_NO_SSL_SUPPORT' || /does not support secure connection/i.test(err?.message || '')) {
        err.message = 'O MySQL não aceita TLS. Põe DB_SSL=false e DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true, ou muda o utilizador para mysql_native_password.';
      }
      if (err.noRetry || i === retries || ['ER_ACCESS_DENIED_ERROR', 'ER_DBACCESS_DENIED_ERROR', 'ER_TABLEACCESS_DENIED_ERROR', 'ER_SPECIFIC_ACCESS_DENIED_ERROR'].includes(err.code)) {
        if (err.code === 'ER_DBACCESS_DENIED_ERROR') {
          err.message += ` — dá acesso ao utilizador: GRANT ALL ON \`${config.db.database}\`.* TO '${config.db.user}'@'%'; (a base de dados é criada sozinha)`;
        } else if (err.code === 'ER_TABLEACCESS_DENIED_ERROR') {
          err.message += ' — o utilizador da BD precisa de SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX e CREATE VIEW';
        }
        throw err;
      }
      console.warn(`[db] MySQL ainda não disponível (${err.code || err.message}); nova tentativa ${i}/${retries}…`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
