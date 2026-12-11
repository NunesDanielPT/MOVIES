/**
 * Cliente para a WebUI do uTorrent (versão revista do utorrent.class.js original).
 *
 * Principais melhorias em relação ao original:
 *  - Token/GUID renovados automaticamente (o token expira ~30 min e o uTorrent responde 400/401)
 *  - Pedidos concorrentes partilham a mesma renovação de token (sem "tempestade" de token.html)
 *  - Querystring construída com URLSearchParams (nomes com espaços/& já não partem o URL)
 *  - Suporta várias hashes por pedido (ações em lote)
 *  - stop/remove passam a fazer await (no original as promessas ficavam soltas e os erros perdiam-se)
 *  - getTorrents já não faz um pedido getfiles por torrent (N+1); ficheiros só quando pedidos
 *  - Estado real derivado da bitmask de estado (a descarregar, a semear, erro, pausado, a verificar…)
 *  - Novas ações: start, pause, unpause, forcestart, recheck, setprio, setprops, add-file (.torrent), list-dirs
 *  - Valores numéricos em bruto + formatados (a UI decide como mostrar)
 *  - formatBytes corrigido (1024 B passava a "1024 B" em vez de "1.00 KB")
 */
import axios from 'axios';
import { createHash } from 'node:crypto';
import FormData from 'form-data';
import path from 'node:path';
import { instrumentAxios } from './httplog.js';

export const STATUS = Object.freeze({
  STARTED: 1,
  CHECKING: 2,
  START_AFTER_CHECK: 4,
  CHECKED: 8,
  ERROR: 16,
  PAUSED: 32,
  QUEUED: 64,
  LOADED: 128,
});

const TOKEN_TTL_MS = 20 * 60 * 1000; // renova antes dos ~30 min do uTorrent
const VIDEO_EXT = new Set(['.mp4', '.mkv', '.avi', '.mov', '.m4v', '.webm', '.ts', '.wmv']);
const SUB_EXT = new Set(['.srt', '.vtt', '.ass', '.ssa', '.sub']);

export class UTorrentError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'UTorrentError';
    this.status = status;
  }
}

export class uTorrent {
  /**
   * @param {{host:string, port:number|string, user:string, pass:string, ssl?:boolean, timeout?:number}} opts
   *  (também aceita a assinatura antiga: new uTorrent(host, port, user, pass))
   */
  constructor(hostOrOpts, port, user, pass) {
    const opts = typeof hostOrOpts === 'object' && hostOrOpts !== null
      ? hostOrOpts
      : { host: hostOrOpts, port, user, pass };

    this.host = opts.host;
    this.port = opts.port;
    this.user = opts.user;
    this.pass = opts.pass;
    this.baseURL = `${opts.ssl ? 'https' : 'http'}://${this.host}:${this.port}/gui/`;

    this.http = axios.create({
      baseURL: this.baseURL,
      timeout: opts.timeout ?? 10000,
      auth: { username: this.user, password: this.pass },
    });
    instrumentAxios(this.http, 'utorrent');

    this.token = null;
    this.guid = null;
    this.tokenAt = 0;
    this._tokenPromise = null;
  }

  static fromEnv(env = process.env) {
    return new uTorrent({
      host: env.UTORRENT_HOST || '127.0.0.1',
      port: env.UTORRENT_PORT || 8080,
      user: env.UTORRENT_USER || 'admin',
      pass: env.UTORRENT_PASS || '',
      ssl: env.UTORRENT_SSL === 'true',
    });
  }

  /* ------------------------------------------------------------------ */
  /* Token / ligação                                                     */
  /* ------------------------------------------------------------------ */

  async initialize() {
    await this.refreshToken();
    return this;
  }

  async getToken() {
    try {
      const response = await this.http.get('token.html', {
        headers: { 'Content-Type': 'text/html' },
        responseType: 'text',
      });
      const setCookie = [].concat(response.headers['set-cookie'] || []);
      const guidMatch = setCookie.join(';').match(/GUID=([^;]+)/);
      const tokenMatch = String(response.data).match(/<div[^>]*id=['"]token['"][^>]*>([^<]+)<\/div>/);
      if (!tokenMatch) throw new UTorrentError('Token não encontrado na resposta do uTorrent');
      // Algumas builds não enviam GUID; o token sozinho continua a funcionar.
      return { token: tokenMatch[1], guid: guidMatch ? guidMatch[1] : null };
    } catch (err) {
      throw this._wrap(err);
    }
  }

  refreshToken() {
    if (!this._tokenPromise) {
      this._tokenPromise = this.getToken()
        .then(({ token, guid }) => {
          this.token = token;
          this.guid = guid;
          this.tokenAt = Date.now();
        })
        .finally(() => {
          this._tokenPromise = null;
        });
    }
    return this._tokenPromise;
  }

  async ensureToken() {
    if (!this.token || Date.now() - this.tokenAt > TOKEN_TTL_MS) await this.refreshToken();
  }

  /**
   * Pedido genérico à WebUI.
   * @param {Record<string, string|number|Array<string|number>>} params
   */
  async request(params = {}, { method = 'get', data, headers = {}, retry = true } = {}) {
    await this.ensureToken();

    const qs = new URLSearchParams();
    qs.append('token', this.token);
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) continue;
      for (const v of [].concat(value)) qs.append(key, String(v));
    }

    try {
      const res = await this.http.request({
        method,
        url: `?${qs.toString()}`,
        data,
        headers: {
          ...(this.guid ? { Cookie: `GUID=${this.guid}` } : {}),
          ...headers,
        },
      });
      let body = res.data;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { /* resposta não-JSON */ }
      }
      if (body && typeof body === 'object' && body.error) {
        throw new UTorrentError(String(body.error), 400);
      }
      return body;
    } catch (err) {
      const status = err.response?.status;
      if (retry && (status === 400 || status === 401)) {
        // token expirado → renova e tenta uma vez
        this.token = null;
        await this.refreshToken();
        return this.request(params, { method, data, headers, retry: false });
      }
      throw this._wrap(err);
    }
  }

  // compatibilidade com o nome antigo
  async makeRequest(endpoint) {
    const params = Object.fromEntries(new URLSearchParams(endpoint.replace(/^\?/, '')));
    return this.request(params);
  }

  _wrap(err) {
    if (err instanceof UTorrentError) return err;
    if (err.response) {
      const d = err.response.data;
      const msg = typeof d === 'string' ? d.replace(/<[^>]+>/g, '').trim() : JSON.stringify(d);
      if (err.response.status === 401) return new UTorrentError('uTorrent: utilizador ou palavra-passe do uTorrent errados (Definições → uTorrent)', 502);
      return new UTorrentError(`uTorrent respondeu ${err.response.status}: ${msg || err.message}`, 502);
    }
    if (err.code === 'ECONNREFUSED' || err.code === 'EHOSTUNREACH' || err.code === 'ENOTFOUND') {
      return new UTorrentError(`Não foi possível ligar ao uTorrent em ${this.host}:${this.port}`, 503);
    }
    if (err.code === 'ECONNABORTED') return new UTorrentError('uTorrent não respondeu a tempo', 504);
    return new UTorrentError(err.message || 'Erro desconhecido no uTorrent', 502);
  }

  /* ------------------------------------------------------------------ */
  /* Leitura                                                             */
  /* ------------------------------------------------------------------ */

  async getBuild() {
    const data = await this.request({});
    return data.build;
  }

  async list() {
    return this.request({ list: 1 });
  }

  async getTorrents({ withFiles = false } = {}) {
    const data = await this.list();
    const torrents = (data.torrents || []).map(uTorrent.parseTorrent);
    if (withFiles) {
      await Promise.all(torrents.map(async (t) => { t.files = await this.getFiles(t.hash); }));
    }
    return torrents;
  }

  async getTorrent(hash, { withFiles = true } = {}) {
    const torrents = await this.getTorrents();
    const torrent = torrents.find((t) => t.hash === String(hash).toUpperCase());
    if (!torrent) return null;
    if (withFiles) torrent.files = await this.getFiles(torrent.hash);
    return torrent;
  }

  async getLabels() {
    const data = await this.list();
    return (data.label || []).map(([name, count]) => ({ name, count }));
  }

  async getFiles(hash) {
    const data = await this.request({ action: 'getfiles', hash });
    // formato: { files: [hash, [[nome, tamanho, descarregado, prioridade, ...], ...]] }
    const list = Array.isArray(data.files) ? data.files[1] || [] : [];
    return list.map((f, index) => {
      const ext = path.extname(f[0]).toLowerCase();
      return {
        index,
        name: f[0],
        basename: path.basename(f[0]),
        ext,
        size: f[1],
        sizeFormatted: uTorrent.formatBytes(f[1]),
        downloaded: f[2],
        progress: f[1] ? Math.min(100, Math.round((f[2] / f[1]) * 1000) / 10) : 0,
        priority: f[3], // 0 não descarregar, 1 baixa, 2 normal, 3 alta
        isVideo: VIDEO_EXT.has(ext),
        isSubtitle: SUB_EXT.has(ext),
      };
    });
  }

  async getProperties(hash) {
    const data = await this.request({ action: 'getprops', hash });
    return (data.props || [])[0] || null;
  }

  async getSettings() {
    const data = await this.request({ action: 'getsettings' });
    // [[nome, tipo, valor], ...] → { nome: valor }
    return Object.fromEntries((data.settings || []).map(([name, type, value]) => {
      if (type === 0) return [name, Number(value)];
      if (type === 1) return [name, value === 'true' || value === true];
      return [name, value];
    }));
  }

  /** muda uma definição do uTorrent (ex.: dir_active_download) */
  setSetting(name, value) {
    return this.request({ action: 'setsetting', s: name, v: typeof value === 'boolean' ? String(value) : value });
  }

  async getDownloadDirs() {
    const data = await this.request({ action: 'list-dirs' });
    return (data['download-dirs'] || []).map((d, i) => ({ id: i, path: d.path, free: d.available * 1024 * 1024 }));
  }

  /* ------------------------------------------------------------------ */
  /* Ações (aceitam uma hash ou um array de hashes)                      */
  /* ------------------------------------------------------------------ */

  start(hash) { return this.request({ action: 'start', hash }); }
  stop(hash) { return this.request({ action: 'stop', hash }); }
  pause(hash) { return this.request({ action: 'pause', hash }); }
  unpause(hash) { return this.request({ action: 'unpause', hash }); }
  forceStart(hash) { return this.request({ action: 'forcestart', hash }); }
  recheck(hash) { return this.request({ action: 'recheck', hash }); }

  /**
   * O uTorrent perdeu o .torrent ("Can't open .torrent file"): tira-o da lista (sem apagar os ficheiros)
   * e volta a pô-lo na MESMA pasta, a partir do magnet/.torrent guardado (ou de um magnet com o hash e os
   * trackers). Depois verifica o que já está no disco e continua — não descarrega de novo o que já tem.
   * source: { kind: 'magnet'|'file', data } ou null
   */
  async readd(hash, source = null) {
    hash = String(hash).toUpperCase();
    const t = (await this.getTorrents()).find((x) => String(x.hash).toUpperCase() === hash);
    if (!t) throw new UTorrentError('Torrent não encontrado no uTorrent', 404);
    let trackers = [];
    try { trackers = String((await this.getProperties(hash))?.trackers || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean); } catch { /* sem props */ }
    // pasta: multi-ficheiro → caminho é <pasta>/<nome>; um ficheiro → caminho é a própria pasta
    const p = String(t.path || '').replace(/\/+$/, '');
    const base = p.split('/').pop() === t.name ? p.slice(0, p.length - t.name.length - 1) : p;
    const dirs = await this.getDownloadDirs().catch(() => []);
    const dir = dirs.filter((d) => base === d.path.replace(/\/+$/, '') || base.startsWith(`${d.path.replace(/\/+$/, '')}/`)).sort((a, b) => b.path.length - a.path.length)[0];
    const opts = dir ? { dirId: dir.id, subPath: base.slice(dir.path.replace(/\/+$/, '').length).replace(/^\/+/, '') || undefined } : {};
    await this.remove(hash, { data: false, torrent: true });
    await new Promise((r) => setTimeout(r, 1200));
    if (source?.kind === 'file') await this.addFile(Buffer.from(source.data, 'base64'), `${t.name}.torrent`, opts);
    else {
      const mag = source?.kind === 'magnet' ? source.data
        : `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(t.name)}${trackers.slice(0, 8).map((x) => `&tr=${encodeURIComponent(x)}`).join('')}`;
      await this.addUrl(mag, opts);
    }
    // espera que apareça e verifica os ficheiros que já estão no disco
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const back = (await this.getTorrents()).find((x) => String(x.hash).toUpperCase() === hash);
      if (back) {
        if (t.label) await this.setProperties(hash, { label: t.label }).catch(() => {});
        await this.recheck(hash).catch(() => {});
        await this.start(hash).catch(() => {});
        return { readded: true, path: base, from: source?.kind || 'hash' };
      }
    }
    return { readded: true, path: base, from: source?.kind || 'hash', pending: true };
  }

  /** "Retomar" robusto para o estado "Invalid download state, try resuming": stop → recheck → start */
  async resume(hash) {
    await this.stop(hash);
    await this.recheck(hash);
    return this.start(hash);
  }

  /**
   * @param {string|string[]} hash
   * @param {{data?: boolean, torrent?: boolean}} opts data=true apaga também os ficheiros
   */
  remove(hash, opts = {}) {
    const { data = false, torrent = false } = typeof opts === 'boolean' ? { data: opts } : opts;
    const action = data && torrent ? 'removedatatorrent' : data ? 'removedata' : torrent ? 'removetorrent' : 'remove';
    return this.request({ action, hash });
  }

  /** prioridade: 0 = não descarregar, 1 baixa, 2 normal, 3 alta */
  setFilePriority(hash, fileIndexes, priority) {
    return this.request({ action: 'setprio', hash, p: priority, f: [].concat(fileIndexes) });
  }

  /** ex.: setProperties(hash, { label: 'Filmes', ulrate: 0 }) */
  async setProperties(hash, props) {
    for (const [s, v] of Object.entries(props)) {
      await this.request({ action: 'setprops', hash, s, v });
    }
  }

  /* ------------------------------------------------------------------ */
  /* Adicionar torrents                                                  */
  /* ------------------------------------------------------------------ */

  /** URL http(s) ou magnet. dirId vem de getDownloadDirs(); subPath é relativo a essa pasta. */
  async addUrl(url, { dirId, subPath } = {}) {
    if (!/^(https?:|magnet:)/i.test(url)) throw new UTorrentError('Apenas links http(s) ou magnet', 400);
    // a WebUI recebe tudo no URL (GET) e o utserver recusa pedidos compridos com 400 "invalid request":
    // os magnets de alguns indexadores (ex. TorrentGalaxy) trazem dezenas de trackers → encurtados logo,
    // e se ainda assim forem recusados, tenta com menos trackers e por fim só com o hash e o nome
    const isMagnet = /^magnet:/i.test(url);
    const attempts = isMagnet ? [...new Set([8, 3, 0].map((n) => uTorrent.shortMagnet(url, n)))] : [url];
    let lastErr;
    for (const link of attempts) {
      try {
        await this.request({ action: 'add-url', s: link, download_dir: dirId, path: subPath });
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        if (!isMagnet || !(e instanceof UTorrentError) || !/400/.test(e.message)) throw e;
      }
    }
    if (lastErr) throw lastErr;
    const hash = uTorrent.hashFromMagnet(url);
    if (isMagnet && hash) uTorrent.onSource?.(hash, 'magnet', url);
    return { added: true, hash };
  }

  /** magnet só com o hash (xt), o nome (dn) e os primeiros `maxTrackers` trackers */
  static shortMagnet(url, maxTrackers = 8) {
    const q = url.replace(/^magnet:\?/i, '');
    const keep = [];
    let trackers = 0;
    for (const part of q.split('&')) {
      const key = part.split('=')[0].toLowerCase();
      if (key === 'xt' || key === 'dn') keep.push(part);
      else if (key === 'tr' && trackers < maxTrackers) { keep.push(part); trackers++; }
    }
    return `magnet:?${keep.join('&')}`;
  }

  /**
   * Link de um indexador (Jackett/Prowlarr/Torznab) ou magnet.
   * Os links http dos indexadores costumam redirecionar para um magnet ou devolver um .torrent, e o
   * uTorrent nem sempre os consegue abrir (não segue o redirecionamento para magnet, ou não chega ao
   * Jackett na rede Docker). Por isso é a API que abre o link e entrega ao uTorrent o magnet ou o ficheiro.
   */
  async addLink(url, opts = {}) {
    if (/^magnet:/i.test(url)) return this.addUrl(url, opts);
    let current = url;
    try {
      for (let hop = 0; hop < 6; hop++) {
        const r = await axios.get(current, {
          maxRedirects: 0,
          responseType: 'arraybuffer',
          timeout: 25000,
          validateStatus: () => true,
          headers: { 'User-Agent': 'Mozilla/5.0 MOVIESFLIX' },
        });
        if (r.status >= 300 && r.status < 400 && r.headers.location) {
          const next = new URL(r.headers.location, current).toString();
          if (/^magnet:/i.test(next)) return this.addUrl(next, opts);
          current = next;
          continue;
        }
        const buf = Buffer.from(r.data || []);
        if (r.status === 200 && buf[0] === 0x64 /* "d" → .torrent (bencode) */) {
          await this.addFile(buf, 'link.torrent', opts);
          return { added: true, hash: uTorrent.infoHash(buf) };
        }
        const text = buf.toString('utf8', 0, Math.min(buf.length, 4096));
        const mag = /magnet:\?xt=urn:btih:[^"'<>\s]+/i.exec(text);
        if (mag) return this.addUrl(mag[0].replace(/&amp;/g, '&'), opts);
        if (r.status >= 400) throw new UTorrentError(`O indexador recusou o link (${r.status})`, 424);
        break;
      }
    } catch (e) {
      if (e instanceof UTorrentError) throw e;
      // sem acesso ao link a partir da API → deixa o uTorrent tentar sozinho
    }
    return this.addUrl(url, opts);
  }

  /** Ficheiro .torrent (Buffer) */
  async addFile(buffer, filename = 'file.torrent', { dirId, subPath } = {}) {
    const form = new FormData();
    form.append('torrent_file', buffer, { filename, contentType: 'application/x-bittorrent' });
    const payload = form.getBuffer(); // buffer reutilizável no retry
    await this.request(
      { action: 'add-file', download_dir: dirId, path: subPath },
      { method: 'post', data: payload, headers: form.getHeaders() }
    );
    const hash = uTorrent.infoHash(buffer);
    if (hash) uTorrent.onSource?.(hash, 'file', buffer.toString('base64'));
    return { added: true, hash };
  }

  // compatibilidade com o nome antigo
  addTorrent(input) {
    return Buffer.isBuffer(input) ? this.addFile(input) : this.addUrl(input);
  }

  /* ------------------------------------------------------------------ */
  /* Utilitários                                                         */
  /* ------------------------------------------------------------------ */

  /** info hash (SHA-1 do dicionário "info") de um ficheiro .torrent */
  static infoHash(buf) {
    try {
      const skip = (i) => {
        const c = buf[i];
        if (c === 0x69) return buf.indexOf(0x65, i) + 1; // i…e
        if (c === 0x6c || c === 0x64) { // l…e / d…e
          i++;
          while (buf[i] !== 0x65) i = skip(i);
          return i + 1;
        }
        const colon = buf.indexOf(0x3a, i); // <len>:<bytes>
        return colon + 1 + Number(buf.toString('ascii', i, colon));
      };
      let i = 1; // dicionário de topo
      while (buf[i] !== 0x65) {
        const colon = buf.indexOf(0x3a, i);
        const len = Number(buf.toString('ascii', i, colon));
        const key = buf.toString('utf8', colon + 1, colon + 1 + len);
        const vStart = colon + 1 + len;
        const vEnd = skip(vStart);
        if (key === 'info') return createHash('sha1').update(buf.subarray(vStart, vEnd)).digest('hex').toUpperCase();
        i = vEnd;
      }
    } catch { /* ficheiro estranho */ }
    return null;
  }

  static hashFromMagnet(url) {
    const m = /xt=urn:btih:([a-z0-9]+)/i.exec(url || '');
    if (!m) return null;
    let h = m[1];
    if (h.length === 32) h = base32ToHex(h); // formato base32
    return h.toUpperCase();
  }

  static stateOf(code, permille) {
    const done = permille >= 1000;
    if (code & STATUS.ERROR) return 'error';
    if (code & STATUS.CHECKING) return 'checking';
    if (code & STATUS.PAUSED) return 'paused';
    if (code & STATUS.STARTED) return done ? 'seeding' : 'downloading';
    if (code & STATUS.QUEUED) return done ? 'queued_seed' : 'queued';
    return done ? 'finished' : 'stopped';
  }

  /*
    Campos de list=1:
     0 hash, 1 status, 2 nome, 3 tamanho, 4 progresso (‰), 5 descarregado, 6 enviado, 7 ratio (‰),
     8 vel. upload, 9 vel. download, 10 ETA (s), 11 label, 12 peers lig., 13 peers swarm,
     14 seeds lig., 15 seeds swarm, 16 disponibilidade (1/65536), 17 ordem fila, 18 restante,
     19 url download, 20 rss, 21 mensagem estado, 22 stream id, 23 adicionado, 24 concluído,
     25 app update url, 26 caminho
  */
  static parseTorrent(t) {
    return {
      hash: t[0],
      statusCode: t[1],
      state: uTorrent.stateOf(t[1], t[4]),
      status: t[21],
      name: t[2],
      size: t[3],
      sizeFormatted: uTorrent.formatBytes(t[3]),
      progress: t[4] / 10,
      downloaded: t[5],
      uploaded: t[6],
      ratio: t[7] / 1000,
      uploadSpeed: t[8],
      downloadSpeed: t[9],
      eta: t[10],
      label: t[11],
      peersConnected: t[12],
      peersSwarm: t[13],
      seedsConnected: t[14],
      seedsSwarm: t[15],
      availability: t[16] / 65536,
      queueOrder: t[17],
      remaining: t[18],
      addedOn: t[23] ? new Date(t[23] * 1000).toISOString() : null,
      completedOn: t[24] ? new Date(t[24] * 1000).toISOString() : null,
      path: t[26],
    };
  }

  static formatBytes(bytes, precision = 2) {
    const n = Number(bytes) || 0;
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return i === 0 ? `${v} B` : `${v.toFixed(precision)} ${units[i]}`;
  }

  formatBytes(bytes, precision) { return uTorrent.formatBytes(bytes, precision); }
}

function base32ToHex(b32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of b32.toUpperCase()) {
    const v = alphabet.indexOf(c);
    if (v < 0) return b32;
    bits += v.toString(2).padStart(5, '0');
  }
  let hex = '';
  for (let i = 0; i + 4 <= bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}

export default uTorrent;
