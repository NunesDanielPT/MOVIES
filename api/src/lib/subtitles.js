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
