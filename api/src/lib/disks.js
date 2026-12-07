/**
 * Estado dos discos: espaço (statfs) + leitura/escrita em tempo real (/proc/diskstats).
 * Num contentor, /proc/diskstats mostra os discos do servidor; o dispositivo de cada pasta
 * é descoberto pelo st_dev do stat() → major:minor.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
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

/* ---- leitura/escrita medida pela própria app ----
 * Discos de rede (SSHFS, NFS, SMB…) não têm linha em /proc/diskstats (dispositivo "0:xx").
 * Para esses, conta-se o que a MOVIESFLIX lê e escreve lá (vídeos a tocar, cópias, conversões). */
const appIo = new Map(); // pasta raiz → { read, write, last, history }

function rootOf(file) {
  if (!file) return null;
  const f = path.resolve(String(file));
  let best = null;
  for (const r of [...Object.values(S.disks || {}), S.torrentDir].filter(Boolean)) {
    const root = path.resolve(r);
    if ((f === root || f.startsWith(root + path.sep)) && (!best || root.length > best.length)) best = root;
  }
  return best;
}

export function countIo(file, kind, bytes) {
  const root = rootOf(file);
  if (!root || !bytes) return;
  let e = appIo.get(root);
  if (!e) { e = { read: 0, write: 0, last: null, history: [] }; appIo.set(root, e); }
  e[kind] += bytes;
}

/** conta os bytes que passam por um stream de leitura/escrita */
export function countStream(stream, file, kind) {
  stream.on('data', (c) => countIo(file, kind, c.length));
  return stream;
}

function sampleApp(now) {
  for (const e of appIo.values()) {
    if (e.last) {
      const dt = (now - e.last.t) / 1000;
      if (dt > 0) {
        e.history.push({ t: now, read: (e.read - e.last.read) / dt, write: (e.write - e.last.write) / dt });
        if (e.history.length > HISTORY) e.history.shift();
      }
    }
    e.last = { t: now, read: e.read, write: e.write };
  }
}

/* tipo de sistema de ficheiros de cada pasta (sshfs, nfs, ext4…) — lido do mountinfo de vez em quando */
let mounts = { at: 0, list: [] };
async function fsTypeOf(root) {
  if (Date.now() - mounts.at > 60000) {
    try {
      const raw = await fsp.readFile('/proc/self/mountinfo', 'utf8');
      mounts = { at: Date.now(), list: raw.split('\n').map((line) => {
        const [left, right] = line.split(' - ');
        if (!left || !right) return null;
        return { mp: left.split(' ')[4].replace(/\\040/g, ' '), fstype: right.split(' ')[0], source: right.split(' ')[1] };
      }).filter(Boolean) };
    } catch { mounts = { at: Date.now(), list: [] }; }
  }
  const f = path.resolve(root);
  let best = null;
  for (const m of mounts.list) if ((f === m.mp || f.startsWith(m.mp.endsWith('/') ? m.mp : m.mp + '/')) && (!best || m.mp.length >= best.mp.length)) best = m;
  return best;
}

function sample() {
  const now = Date.now();
  sampleApp(now);
  const stats = readDiskstats();
  if (!stats) return;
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
    const mnt = await fsTypeOf(root);
    d.fstype = mnt?.fstype || null;
    d.source = mnt?.source || null;
    const entry = samples.get(d.device);
    const stats = entry?.last;
    if (stats) {
      d.ioSource = 'disk';
      d.deviceName = stats.name || null;
      d.history = entry.history || [];
      const lastH = d.history.at(-1);
      d.readSpeed = lastH?.read ?? null;
      d.writeSpeed = lastH?.write ?? null;
      d.busy = lastH?.busy ?? null;
      d.totalRead = stats.readSectors * SECTOR;
      d.totalWritten = stats.writeSectors * SECTOR;
    } else {
      // disco de rede/FUSE: o que a app leu e escreveu lá
      const a = appIo.get(path.resolve(root));
      d.ioSource = 'app';
      d.deviceName = d.fstype || null;
      d.history = a?.history || [];
      const lastH = d.history.at(-1);
      d.readSpeed = lastH?.read ?? 0;
      d.writeSpeed = lastH?.write ?? 0;
      d.busy = null;
      d.totalRead = a?.read ?? 0;
      d.totalWritten = a?.write ?? 0;
    }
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
