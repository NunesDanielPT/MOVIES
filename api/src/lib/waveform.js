/**
 * Onda do som de um troço do vídeo (timelines de legendas e de intro/créditos).
 * → { from, dur, peaks: [0..1] } · cache em memória
 */
import { spawn } from 'node:child_process';

const cache = new Map();

export function waveParams(q) {
  return {
    from: Math.max(0, Math.floor(Number(q.from) || 0)),
    dur: Math.min(120, Math.max(5, Math.round(Number(q.dur) || 60))),
    bins: Math.min(2000, Math.max(50, Math.round(Number(q.bins) || 600))),
    track: q.track !== undefined && q.track !== '' && Number.isInteger(Number(q.track)) ? Number(q.track) : null, // faixa de áudio (índice do stream)
  };
}

export async function waveform(file, { from, dur, bins, track = null }) {
  const key = `${file}:${from}:${dur}:${bins}:${track ?? ''}`;
  if (cache.has(key)) return cache.get(key);
  const rate = 4000;
  const pcm = await new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-ss', String(from), '-t', String(dur), '-i', file, ...(track != null ? ['-map', `0:${track}`] : []), '-vn', '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1']);
    const chunks = [];
    const t = setTimeout(() => p.kill('SIGKILL'), 60000);
    p.stdout.on('data', (d) => chunks.push(d));
    p.stderr.on('data', () => {});
    p.on('error', reject);
    p.on('close', (code) => { clearTimeout(t); return code === 0 || chunks.length ? resolve(Buffer.concat(chunks)) : reject(new Error('ffmpeg não conseguiu ler o áudio')); });
  });
  const samples = Math.floor(pcm.length / 2);
  const per = Math.max(1, Math.floor((dur * rate) / bins));
  const peaks = [];
  let max = 1;
  for (let b = 0; b < bins; b++) {
    let sum = 0, n = 0;
    for (let i = b * per; i < Math.min(samples, (b + 1) * per); i++) { const v = pcm.readInt16LE(i * 2); sum += v * v; n++; }
    const rms = n ? Math.sqrt(sum / n) : 0;
    peaks.push(rms);
    if (rms > max) max = rms;
  }
  const out = { from, dur, peaks: peaks.map((v) => Math.round((v / max) * 1000) / 1000) };
  cache.set(key, out);
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return out;
}
