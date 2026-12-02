/** Tarefas em segundo plano (cópia/ligação de ficheiros do torrent para a biblioteca) */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const jobs = new Map();

export function listJobs() {
  return [...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50);
}

function update(job, patch) {
  Object.assign(job, patch, { updatedAt: new Date().toISOString() });
}

/**
 * mode: 'hardlink' (mantém o seed sem ocupar espaço; cai para cópia se estiver noutro disco),
 *       'copy', 'move'
 */
export function startFileJob({ src, dest, mode = 'hardlink', label }) {
  const job = {
    id: crypto.randomUUID(),
    label,
    src,
    dest,
    mode,
    state: 'running',
    progress: 0,
    error: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);

  (async () => {
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    try { await fsp.access(dest); throw new Error('O ficheiro de destino já existe'); } catch (e) { if (e.code !== 'ENOENT') throw e; }

    if (mode === 'move') {
      try {
        await fsp.rename(src, dest);
        return update(job, { state: 'done', progress: 100, method: 'rename' });
      } catch (e) { if (e.code !== 'EXDEV') throw e; }
    }
    if (mode === 'hardlink') {
      try {
        await fsp.link(src, dest);
        return update(job, { state: 'done', progress: 100, method: 'hardlink' });
      } catch (e) { if (!['EXDEV', 'EPERM', 'ENOTSUP'].includes(e.code)) throw e; }
    }

    const { size } = await fsp.stat(src);
    let copied = 0;
    await new Promise((resolve, reject) => {
      const rs = fs.createReadStream(src);
      const ws = fs.createWriteStream(dest);
      rs.on('data', (chunk) => {
        copied += chunk.length;
        job.progress = size ? Math.round((copied / size) * 1000) / 10 : 100;
      });
      rs.on('error', reject);
      ws.on('error', reject);
      ws.on('finish', resolve);
      rs.pipe(ws);
    });
    if (mode === 'move') await fsp.unlink(src);
    update(job, { state: 'done', progress: 100, method: 'copy' });
  })().catch((err) => update(job, { state: 'error', error: err.message }));

  return job;
}
