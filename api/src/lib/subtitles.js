/** Conversão de legendas para WebVTT em base64 (data:text/vtt;base64,...) */

export function decodeText(buffer) {
  // remove BOM e tenta UTF-8; legendas PT antigas vêm muitas vezes em Windows-1252
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

export function srtToVtt(srt) {
  const body = srt
    .replace(/\r\n?/g, '\n')
    .replace(/^﻿/, '')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
    .replace(/\{\\[^}]*\}/g, '') // tags ASS dentro de SRT
    .trim();
  return `WEBVTT\n\n${body}\n`;
}

export function assToVtt(ass) {
  const lines = ass.replace(/\r\n?/g, '\n').split('\n');
  const cues = [];
  let format = null;
  const t = (s) => {
    const [h, m, rest] = s.trim().split(':');
    const [sec, cs = '0'] = rest.split('.');
    return `${h.padStart(2, '0')}:${m}:${sec}.${(cs + '0').slice(0, 3).padEnd(3, '0')}`;
  };
  for (const line of lines) {
    if (line.startsWith('Format:') && !format) format = line.slice(7).split(',').map((s) => s.trim());
    if (line.startsWith('Dialogue:') && format) {
      const parts = line.slice(9).split(',');
      const text = parts.slice(format.length - 1).join(',');
      const start = parts[format.indexOf('Start')];
      const end = parts[format.indexOf('End')];
      cues.push(`${t(start)} --> ${t(end)}\n${text.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').trim()}`);
    }
  }
  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}

/** buffer + nome do ficheiro → "data:text/vtt;base64,..." */
export function toVttDataUri(buffer, filename = '') {
  const text = decodeText(buffer);
  const ext = filename.toLowerCase().split('.').pop();
  let vtt;
  if (ext === 'vtt' || text.trimStart().startsWith('WEBVTT')) vtt = text;
  else if (ext === 'ass' || ext === 'ssa') vtt = assToVtt(text);
  else vtt = srtToVtt(text);
  return `data:text/vtt;base64,${Buffer.from(vtt, 'utf8').toString('base64')}`;
}

export function dataUriToBuffer(uri) {
  const m = /^data:([^;,]*)?(;base64)?,(.*)$/s.exec(uri || '');
  if (!m) return null;
  return {
    mime: m[1] || 'application/octet-stream',
    buffer: m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3])),
  };
}

/**
 * Muda os tempos de uma legenda WebVTT: novo = tempo × scale + seconds.
 * seconds > 0 → a legenda aparece mais tarde; < 0 → mais cedo. scale ≠ 1 → corrige a velocidade
 * (ex.: legenda feita para 25 fps num vídeo a 23,976 fps). Tempos negativos ficam a 0.
 */
export function retimeVtt(vtt, seconds = 0, scale = 1) {
  const ms = Math.round(Number(seconds || 0) * 1000);
  const k = Number(scale) > 0 ? Number(scale) : 1;
  if (!ms && k === 1) return vtt;
  const toMs = (t) => {
    const p = t.split(':');
    const [s, frac = '0'] = p.pop().split('.');
    const h = p.length === 2 ? Number(p[0]) : 0;
    const m = Number(p[p.length - 1] || 0);
    return ((h * 60 + m) * 60 + Number(s)) * 1000 + Number(frac.padEnd(3, '0').slice(0, 3));
  };
  const fmt = (v) => {
    v = Math.max(0, Math.round(v));
    const h = Math.floor(v / 3600000), m = Math.floor((v % 3600000) / 60000), s = Math.floor((v % 60000) / 1000), x = v % 1000;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(x).padStart(3, '0')}`;
  };
  return vtt.replace(/^((?:\d+:)?\d{1,2}:\d{2}\.\d{1,3})(\s+-->\s+)((?:\d+:)?\d{1,2}:\d{2}\.\d{1,3})/gm,
    (_, a, arrow, b) => `${fmt(toMs(a) * k + ms)}${arrow}${fmt(toMs(b) * k + ms)}`);
}

/** desloca todos os tempos (seconds > 0 → mais tarde) */
export const shiftVtt = (vtt, seconds) => retimeVtt(vtt, seconds, 1);

/** data URI da legenda → texto WebVTT */
export function dataUriToText(uri) {
  const d = dataUriToBuffer(uri);
  return d ? decodeText(d.buffer) : null;
}

/** data URI → muda os tempos → novo data URI */
export function retimeVttDataUri(uri, seconds = 0, scale = 1) {
  const text = dataUriToText(uri);
  if (text == null) return null;
  return `data:text/vtt;base64,${Buffer.from(retimeVtt(text, seconds, scale), 'utf8').toString('base64')}`;
}

/** data URI da legenda guardada → desloca → novo data URI */
export function shiftVttDataUri(uri, seconds) {
  const d = dataUriToBuffer(uri);
  if (!d) return null;
  const vtt = shiftVtt(decodeText(d.buffer), seconds);
  return `data:text/vtt;base64,${Buffer.from(vtt, 'utf8').toString('base64')}`;
}
