import { pool } from '../db.js';
/** instância única do uTorrent, recriada quando as definições mudam no painel */
import { uTorrent } from './utorrent.js';
import { S, onSettingsChange } from '../settings.js';

let client = null;

// guarda de onde veio cada torrent (para o poder voltar a pôr se o uTorrent perder o .torrent)
uTorrent.onSource = (hash, kind, data) => {
  pool.query('INSERT INTO torrent_sources (hash, kind, data) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE kind = VALUES(kind), data = VALUES(data)', [String(hash).toUpperCase(), kind, data])
    .catch((e) => console.warn('[torrent_sources]', e.message));
};

export function ut() {
  if (!client) client = new uTorrent({ ...S.utorrent });
  return client;
}

onSettingsChange(() => { client = null; });

export const testUTorrent = async (opts) => {
  const c = new uTorrent({ ...S.utorrent, ...opts, timeout: 6000 });
  return c.getBuild();
};
