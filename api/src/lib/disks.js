/**
 * Estado dos discos: espaço (statfs) + leitura/escrita em tempo real (/proc/diskstats).
 * Num contentor, /proc/diskstats mostra os discos do servidor; o dispositivo de cada pasta
 * é descoberto pelo st_dev do stat() → major:minor.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { S } from '../settings.js';

const SECTOR = 512;
const HISTORY = 60; // amostras (2 s cada → 2 minutos)
const samples = new Map(); // "maj:min" → { last, history: [{t, read, write}] }

function devOf(st) {
  const dev = BigInt(st.dev);
  const major = Number(((dev >> 8n) & 0xfffn) | ((dev >> 32n) & ~0xfffn));
  const minor = Number((dev & 0xffn) | ((dev >> 12n) & ~0xffn));
  return `${major}:${minor}`;
}

function readDiskstats() {
  try {
    const out = {};
    for (const line of fs.readFileSync('/proc/diskstats', 'utf8').split('\n')) {
      const f = line.trim().split(/\s+/);
      if (f.length < 14) continue;
      out[`${f[0]}:${f[1]}`] = {
        name: f[2],
        readSectors: Number(f[5]),
        writeSectors: Number(f[9]),
        readOps: Number(f[3]),
        writeOps: Number(f[7]),
        ioMs: Number(f[12]),
      };
    }
    return out;
  } catch {
    return null;
  }
}

function sample() {
  const stats = readDiskstats();
  if (!stats) return;
  const now = Date.now();
  for (const [key, s] of Object.entries(stats)) {
    let entry = samples.get(key);
    if (!entry) { entry = { last: null, history: [] }; samples.set(key, entry); }
    if (entry.last) {
      const dt = (now - entry.last.t) / 1000;
      if (dt > 0) {
        entry.history.push({
          t: now,
          read: Math.max(0, ((s.readSectors - entry.last.readSectors) * SECTOR) / dt),
          write: Math.max(0, ((s.writeSectors - entry.last.writeSectors) * SECTOR) / dt),
          busy: Math.min(100, Math.max(0, ((s.ioMs - entry.last.ioMs) / (dt * 1000)) * 100)),
        });
        if (entry.history.length > HISTORY) entry.history.shift();
      }
    }
    entry.last = { t: now, ...s };
  }
}

let timer = null;
export function startDiskSampler() {
  if (timer) return;
  sample();
  timer = setInterval(sample, 2000);
  timer.unref();
}

/** pontos de montagem do contentor que parecem dados (para ajudar a escolher pastas) */
export async function listMounts() {
  try {
    const raw = await fsp.readFile('/proc/self/mountinfo', 'utf8');
    const skipFs = /^(proc|sysfs|cgroup2?|tmpfs|devpts|mqueue|overlay|devtmpfs|securityfs|debugfs|tracefs|configfs|fusectl|pstore|bpf|hugetlbfs|autofs|binfmt_misc|nsfs)$/;
    const out = [];
    for (const line of raw.split('\n')) {
      const [left, right] = line.split(' - ');
      if (!left || !right) continue;
      const l = left.split(' ');
      const r = right.split(' ');
      const mountPoint = l[4];
      const fstype = r[0];
      if (skipFs.test(fstype) || /^\/(proc|sys|dev|etc|run)(\/|$)/.test(mountPoint)) continue;
      let usage = null;
      try {
        const st = await fsp.statfs(mountPoint);
        usage = { total: st.blocks * st.bsize, free: st.bavail * st.bsize };
      } catch { /* sem acesso */ }
      out.push({ path: mountPoint, fstype, source: r[1], usage });
    }
    return out;
  } catch {
    return [];
  }
}

/** estado de todos os discos configurados */
/** espaço + leitura/escrita de uma pasta */
export async function inspectPath(name, root) {
  const d = { name, root, online: false };
  if (!root) { d.error = 'Não configurada'; return d; }
  try {
    const st = await fsp.stat(root);
    if (!st.isDirectory()) throw Object.assign(new Error('Não é uma pasta'), { code: 'ENOTDIR' });
    const sf = await fsp.statfs(root);
    d.online = true;
    d.total = sf.blocks * sf.bsize;
    d.free = sf.bavail * sf.bsize;
    d.used = d.total - sf.bfree * sf.bsize;
    d.device = devOf(st);
    const entry = samples.get(d.device);
    const stats = entry?.last;
    d.deviceName = stats?.name || null;
    d.history = entry?.history || [];
    const lastH = d.history.at(-1);
    d.readSpeed = lastH?.read ?? null;
    d.writeSpeed = lastH?.write ?? null;
    d.busy = lastH?.busy ?? null;
    d.totalRead = stats ? stats.readSectors * SECTOR : null;
    d.totalWritten = stats ? stats.writeSectors * SECTOR : null;
    d.writable = await fsp.access(root, 2).then(() => true, () => false);
  } catch (e) {
    d.error = e.code === 'ENOENT' ? 'A pasta não existe dentro do contentor (falta o volume?)' : e.message;
  }
  return d;
}

/** estado de todos os discos configurados */
export async function diskReport() {
  const disks = await Promise.all(Object.entries(S.disks).map(([name, root]) => inspectPath(name, root)));
  const byDevice = {};
  disks.forEach((d) => { if (d.device) (byDevice[d.device] ||= []).push(d.name); });
  return disks.map((d) => ({ ...d, sharedWith: d.device ? byDevice[d.device].filter((n) => n !== d.name) : [] }));
}

/** pasta dos torrents descarregados + em que discos dá para usar hardlink (mesmo sistema de ficheiros) */
export async function torrentDirReport(disks) {
  const t = await inspectPath('torrents', S.torrentDir);
  t.clientDir = S.torrentDirClient || S.torrentDir || '';
  t.hardlinkDisks = t.device ? disks.filter((d) => d.device === t.device).map((d) => d.name) : [];
  t.copyDisks = t.device ? disks.filter((d) => d.online && d.device !== t.device).map((d) => d.name) : [];
  // quantas pastas/ficheiros lá estão
  if (t.online) {
    try { t.entries = (await fsp.readdir(t.root)).length; } catch { t.entries = null; }
  }
  return t;
}
