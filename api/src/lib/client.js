/** instância única do uTorrent, recriada quando as definições mudam no painel */
import { uTorrent } from './utorrent.js';
import { S, onSettingsChange } from '../settings.js';

let client = null;

export function ut() {
  if (!client) client = new uTorrent({ ...S.utorrent });
  return client;
}

onSettingsChange(() => { client = null; });

export const testUTorrent = async (opts) => {
  const c = new uTorrent({ ...S.utorrent, ...opts, timeout: 6000 });
  return c.getBuild();
};
