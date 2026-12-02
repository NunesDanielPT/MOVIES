-- Referência. A API cria/atualiza estas tabelas sozinha no arranque.

CREATE TABLE IF NOT EXISTS media (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS settings (
    k VARCHAR(64) NOT NULL PRIMARY KEY,
    v TEXT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
    id            CHAR(24)     NOT NULL PRIMARY KEY,
    username      VARCHAR(64)  NOT NULL UNIQUE,
    display_name  VARCHAR(100) NULL,
    password_hash VARCHAR(255) NOT NULL,
    role          VARCHAR(16)  NOT NULL DEFAULT 'user',
    color         VARCHAR(16)  NULL,
    active        TINYINT(1)   NOT NULL DEFAULT 1,
    created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_login    DATETIME     NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS watch_progress (
    user_id    CHAR(24)  NOT NULL,
    media_id   CHAR(24)  NOT NULL,
    position   INT       NOT NULL DEFAULT 0,
    duration   INT       NOT NULL DEFAULT 0,
    updated_at DATETIME  NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, media_id),
    KEY idx_updated (updated_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS my_list (
    user_id    CHAR(24)     NOT NULL,
    item_key   VARCHAR(300) NOT NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, item_key)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS requests (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
