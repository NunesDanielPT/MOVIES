/**
 * Vigia dos discos: avisa quando um disco desaparece (ou volta) e quando há títulos sem ficheiro.
 *
 *  - De minuto a minuto vê se a pasta de cada disco responde. Só muda de estado depois de 2 leituras iguais
 *    seguidas (um disco de rede lento não dá alertas falsos). Desligado → alerta "disk_offline" (erro);
 *    voltou → "disk_online" e confirma logo os ficheiros desse disco.
 *  - De 30 em 30 minutos confirma que o ficheiro de cada título existe (8 de cada vez, 4 s no máximo cada,
 *    só nos discos ligados) e grava o tamanho em media.file_size — é o que a Biblioteca usa no filtro
 *    "Ficheiro em falta". Títulos que deixaram de ter ficheiro → alerta "disk_missing".
 *  - Os alertas ficam em Segurança → Alertas e vão para o Telegram, se estiver configurado (lib/notify.js).
 *  - O Painel e a página Discos mostram o estado (diskHealth).
 */
import fsp from 'node:fs/promises';
import { pool } from '../db.js';
import { S, onSettingsChange } from '../settings.js';
import { resolveMediaFile } from './util.js';
import { saveSize, forgetSize } from './sizes.js';
import { raiseAlert } from './security.js';
import { bgTask } from './jobs.js';

const CHECK_MS = 60e3;
const SCAN_MS = 30 * 60e3;
const STAT_MS = 4000;
const CONFIRM = 2; // leituras iguais seguidas para mudar de estado

// nome do disco → { online, since, error, streak, pending, missing: Set(ids), scannedAt }
const state = new Map();
const scan = { running: false, timer: null, check: null, lastAt: null, queued: new Set() };

const timeout = (p, ms, v) => Promise.race([p, new Promise((r) => setTimeout(() => r(v), ms))]);

/** a pasta do disco responde? → { ok, error }   hasTitles: a base de dados tem títulos neste disco */
async function probe(root, hasTitles) {
  const r = await timeout(fsp.stat(root).then((st) => (st.isDirectory() ? { ok: true } : { ok: false, error: 'Não é uma pasta' }),
    (e) => ({ ok: false, error: e.code === 'ENOENT' ? 'A pasta não existe dentro do contentor (o disco não está montado?)' : e.message })), 10e3, null);
  if (!r) return { ok: false, error: 'O disco não respondeu em 10 s' };
  if (!r.ok || !hasTitles) return r;
  // um disco desmontado costuma deixar a pasta vazia: com títulos na biblioteca, vazia = desligado
  const any = await timeout(fsp.readdir(root).then((l) => l.length > 0, () => false), 10e3, false);
  return any ? { ok: true } : { ok: false, error: 'A pasta está vazia (o disco não está montado?)' };
}

function entry(name) {
  let e = state.get(name);
  if (!e) { e = { online: null, since: null, error: null, streak: 0, pending: null, missing: new Set(), missingSample: [], scannedAt: null }; state.set(name, e); }
  return e;
}

async function checkDisks() {
  if (!S.diskWatch) return;
  for (const name of [...state.keys()]) if (!S.disks[name]) state.delete(name);
  const [counts] = await pool.query('SELECT disk, COUNT(*) AS n FROM media GROUP BY disk');
  const titles = Object.fromEntries(counts.map((c) => [c.disk, Number(c.n)]));
  for (const [name, root] of Object.entries(S.disks)) {
    const e = entry(name);
    const r = await probe(root, titles[name] > 0);
    if (e.online === r.ok) { e.streak = 0; e.pending = null; if (!r.ok) e.error = r.error; continue; }
    // estado diferente do guardado: precisa de CONFIRM leituras seguidas (ao arrancar, a 1.ª chega para "ligado")
    if (e.pending !== r.ok) { e.pending = r.ok; e.streak = 0; }
    e.streak++;
    if (e.streak < (e.online === null && r.ok ? 1 : CONFIRM)) continue;
    const was = e.online;
    Object.assign(e, { online: r.ok, since: new Date(), error: r.ok ? null : r.error, streak: 0, pending: null });
    if (!r.ok) {
      // só avisa quando muda de estado (não precisa de dedupe)
      await raiseAlert({
        type: 'disk_offline', severity: 'error', push: true,
        message: `O disco "${name}" está indisponível — ${titles[name] || 0} título(s) não tocam. ${r.error}`,
      });
    } else if (was === false) {
      await raiseAlert({ type: 'disk_online', severity: 'info', push: true, message: `O disco "${name}" voltou a estar disponível.` });
      queueScan(name);
    }
  }
}

const label = (m) => (m.type === 'series' ? `${m.name} T${m.season}E${m.episode}` : `${m.name}${m.year ? ` (${m.year})` : ''}`);

/** confirma os ficheiros dos discos ligados (todos, ou só os pedidos) */
async function scanFiles(only = null) {
  if (scan.running || !S.diskWatch) return;
  // só discos ligados e sem uma leitura falhada por confirmar
  const names = Object.keys(S.disks).filter((n) => (!only || only.has(n)) && state.get(n)?.online && state.get(n)?.pending !== false);
  if (!names.length) return;
  scan.running = true;
  const t = bgTask({ kind: 'disks', label: `Automático · Discos: confirmar que os ficheiros dos títulos existem (${names.join(', ')})` });
  try {
    const [rows] = await pool.query('SELECT id, name, type, disk, season, episode, year, imdbid, ext, file_path, file_size, file_size_at FROM media WHERE disk IN (?)', [names]);
    t.total(rows.length);
    const found = Object.fromEntries(names.map((n) => [n, new Set()]));
    const sizes = []; // [m, file, size] — só se gravam no fim, se o disco ainda responder
    let i = 0;
    const worker = async () => {
      while (i < rows.length) {
        const m = rows[i++];
        if (!state.get(m.disk)?.online) { t.step(); continue; } // caiu a meio: não marca nada
        const file = resolveMediaFile(m);
        const size = file ? await timeout(fsp.stat(file).then((st) => (st.isFile() ? st.size : null), () => null), STAT_MS, undefined) : null;
        if (size === undefined) { t.step(); continue; } // lento demais: fica para a próxima
        if (size === null) found[m.disk].add(m.id);
        sizes.push([m, file, size]);
        t.step(m.disk);
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    // o disco caiu durante a verificação? (todos os ficheiros "em falta" seriam um falso alarme)
    const still = {};
    for (const name of names) still[name] = (await probe(S.disks[name], true)).ok && entry(name).online && entry(name).pending !== false;
    for (const [m, file, size] of sizes) {
      if (!still[m.disk]) continue;
      if ((m.file_size == null ? null : Number(m.file_size)) !== size) { saveSize(m.id, size); forgetSize(file); }
    }
    const summary = [];
    for (const name of names) {
      const e = entry(name);
      if (!still[name]) { summary.push(`${name}: o disco deixou de responder, fica para depois`); continue; }
      const now = found[name];
      const byId = new Map(rows.map((m) => [m.id, m]));
      // novos = não estavam em falta na última verificação nem já gravados como em falta (sobrevive a reinícios)
      const knownMissing = (m) => m.file_size == null && m.file_size_at != null;
      const fresh = [...now].filter((id) => !e.missing.has(id) && !knownMissing(byId.get(id)));
      e.missing = now;
      e.missingSample = [...now].slice(0, 5).map((id) => label(byId.get(id)));
      e.scannedAt = new Date();
      if (now.size) summary.push(`${now.size} sem ficheiro em ${name}`);
      if (fresh.length) {
        const names5 = fresh.slice(0, 5).map((id) => label(byId.get(id)));
        await raiseAlert({
          type: 'disk_missing', severity: 'warn', push: true,
          message: `${fresh.length} título(s) deixaram de ter ficheiro no disco "${name}": ${names5.join(', ')}${fresh.length > 5 ? ` e mais ${fresh.length - 5}` : ''}. Vê em Biblioteca → Ficheiro em falta.`,
        });
      }
    }
    scan.lastAt = new Date();
    t.done(summary.length ? summary.join(' · ') : `${rows.length} ficheiro(s) confirmados, nenhum em falta`);
  } catch (e) {
    t.fail(e);
  } finally {
    scan.running = false;
    if (scan.queued.size) { const q = new Set(scan.queued); scan.queued.clear(); setTimeout(() => scanFiles(q), 1000).unref?.(); }
  }
}

function queueScan(name) {
  if (scan.running) scan.queued.add(name);
  else setTimeout(() => scanFiles(new Set([name])), 5000).unref?.();
}

/** estado para o painel (Painel e Discos) */
export function diskHealth() {
  const disks = Object.keys(S.disks).map((name) => {
    const e = state.get(name);
    return {
      name, online: e?.online ?? null, since: e?.since || null, error: e?.error || null,
      missing: e?.missing.size || 0, missingSample: e?.missingSample || [], scannedAt: e?.scannedAt || null,
    };
  });
  return {
    enabled: S.diskWatch,
    disks,
    offline: disks.filter((d) => d.online === false).map((d) => d.name),
    missing: disks.reduce((a, d) => a + d.missing, 0),
    scanning: scan.running,
    lastScan: scan.lastAt,
  };
}

/** "Verificar agora" na página Discos */
export async function checkNow() {
  await checkDisks();
  scanFiles();
  return diskHealth();
}

export function startDiskWatch() {
  if (scan.check) return;
  const tick = () => checkDisks().catch((e) => console.warn('[diskwatch]', e.message));
  // 1.º: estado dos discos; os ficheiros 2 min depois de arrancar (não pesa no arranque)
  tick();
  scan.check = setInterval(tick, CHECK_MS); scan.check.unref?.();
  setTimeout(() => scanFiles(), 2 * 60e3).unref?.();
  scan.timer = setInterval(() => scanFiles(), SCAN_MS); scan.timer.unref?.();
  onSettingsChange(() => { for (const n of Object.keys(S.disks)) entry(n); });
}
