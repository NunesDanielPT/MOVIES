/**
 * Conversão para MP4 com ffmpeg, a partir das Definições → Conversão (ffmpeg).
 *
 * Aceleração por hardware:
 *  - nvidia → h264_nvenc / hevc_nvenc (+ descodificação NVDEC com -hwaccel cuda)
 *    precisa do NVIDIA Container Toolkit no servidor e da GPU passada ao contentor
 *  - intel  → h264_vaapi / hevc_vaapi (Intel Quick Sync / AMD via VAAPI), precisa de /dev/dri no contentor
 *  - auto   → usa a primeira que funcionar (testada a sério), senão CPU (libx264/libx265)
 */
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { S } from '../settings.js';

/** largura máxima do H.264 que as TVs/boxes tocam com segurança (muitas só fazem até 1920×1088) */
export const TV_H264_MAX_WIDTH = 1920;

const run = (cmd, args, timeout = 15000) => new Promise((resolve) => {
  let out = '';
  let err = '';
  let p;
  try { p = spawn(cmd, args); } catch (e) { resolve({ code: -1, out, err: e.message }); return; }
  const t = setTimeout(() => p.kill('SIGKILL'), timeout);
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out, err: e.message }); });
  p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
});

/* ---------------- deteção ---------------- */

let cache = null;
let cacheAt = 0;

async function testEncode(args) {
  const r = await run('ffmpeg', ['-hide_banner', '-v', 'error', ...args, '-f', 'null', '-'], 20000);
  return r.code === 0 ? null : (r.err || 'falhou').trim().split('\n').slice(-2).join(' ').slice(0, 300);
}

export async function detectHardware(force = false) {
  if (cache && !force && Date.now() - cacheAt < 10 * 60 * 1000) return cache;
  const out = { ffmpeg: null, encoders: [], nvidia: { available: false, gpus: [], encoders: [], error: null }, intel: { available: false, devices: [], encoders: [], error: null } };

  const v = await run('ffmpeg', ['-hide_banner', '-version']);
  if (v.code !== 0) {
    out.error = 'ffmpeg não está instalado no contentor';
    cache = out; cacheAt = Date.now();
    return out;
  }
  out.ffmpeg = v.out.split('\n')[0].replace(/^ffmpeg version\s*/, '').split(' Copyright')[0];
  const enc = await run('ffmpeg', ['-hide_banner', '-encoders']);
  out.encoders = (enc.out.match(/^\s*V\S*\s+(\S+)/gm) || []).map((l) => l.trim().split(/\s+/)[1]).filter((n) => /x264|x265|nvenc|vaapi/.test(n));

  // NVIDIA
  out.nvidia.encoders = out.encoders.filter((e) => /nvenc/.test(e));
  const smi = await run('nvidia-smi', ['--query-gpu=index,name,memory.total,driver_version', '--format=csv,noheader']);
  if (smi.code === 0) {
    out.nvidia.gpus = smi.out.trim().split('\n').filter(Boolean).map((l) => {
      const [index, name, mem, driver] = l.split(',').map((x) => x.trim());
      return { index, name, memory: mem, driver };
    });
  }
  const hasNvDevice = fs.existsSync('/dev/nvidia0') || out.nvidia.gpus.length > 0;
  if (!out.nvidia.encoders.length) out.nvidia.error = 'O ffmpeg desta imagem não tem NVENC';
  else if (!hasNvDevice) out.nvidia.error = 'Nenhuma GPU NVIDIA visível no contentor (falta o NVIDIA Container Toolkit / a GPU no stack)';
  else {
    const e = await testEncode(['-f', 'lavfi', '-i', 'testsrc2=s=320x240:d=0.2', '-c:v', 'h264_nvenc']);
    out.nvidia.available = !e;
    out.nvidia.error = e;
  }

  // Intel / AMD (VAAPI)
  out.intel.encoders = out.encoders.filter((e) => /vaapi/.test(e));
  try {
    out.intel.devices = fs.readdirSync('/dev/dri').filter((f) => f.startsWith('renderD')).map((f) => `/dev/dri/${f}`);
  } catch { /* sem /dev/dri */ }
  if (!out.intel.encoders.length) out.intel.error = 'O ffmpeg desta imagem não tem VAAPI';
  else if (!out.intel.devices.length) out.intel.error = 'Sem /dev/dri no contentor (acrescenta "devices: - /dev/dri:/dev/dri" ao stack)';
  else {
    const dev = out.intel.devices.includes(S.ffmpeg?.vaapiDevice) ? S.ffmpeg.vaapiDevice : out.intel.devices[0];
    const e = await testEncode(['-vaapi_device', dev, '-f', 'lavfi', '-i', 'testsrc2=s=320x240:d=0.2', '-vf', 'format=nv12,hwupload', '-c:v', 'h264_vaapi']);
    out.intel.available = !e;
    out.intel.error = e;
    out.intel.device = dev;
  }
  cache = out;
  cacheAt = Date.now();
  return out;
}

/** 'nvidia' | 'intel' | 'cpu' conforme as definições e o que existe */
export async function pickBackend() {
  const want = S.ffmpeg?.hw || 'auto';
  if (want === 'none') return 'cpu';
  const hw = await detectHardware();
  if (want === 'nvidia') return hw.nvidia.available ? 'nvidia' : 'cpu';
  if (want === 'intel') return hw.intel.available ? 'intel' : 'cpu';
  if (hw.nvidia.available) return 'nvidia';
  if (hw.intel.available) return 'intel';
  return 'cpu';
}

/* ---------------- parâmetros ---------------- */

const X264_PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'];
// velocidade x264 → preset NVENC (p1 = mais rápido … p7 = melhor)
const NV_PRESET = { ultrafast: 'p1', superfast: 'p1', veryfast: 'p2', faster: 'p3', fast: 'p4', medium: 'p5', slow: 'p6', slower: 'p7', veryslow: 'p7' };

const BROWSER_VIDEO = new Set(['h264', 'vp9', 'av1']);

/**
 * Filtro para o encoder aac: o do ffmpeg 5 só aceita alguns layouts ("5.1(side)" ou "6 canais"
 * sem nome falham com "Error initializing output stream … Qavg: nan").
 * 1.º dá nome aos canais (channelmap aceita "6 canais" sem layout), depois converte se for preciso.
 */
export function aacLayoutFilter(srcChannels, want) {
  const named = { 1: 'mono', 2: 'stereo', 6: '5.1', 8: '7.1' }[srcChannels];
  const ch = want || srcChannels || 2;
  const target = ch >= 6 ? '5.1' : ch === 1 ? 'mono' : 'stereo';
  return [named && `channelmap=channel_layout=${named}`, (!named || named !== target) && `aformat=channel_layouts=${target}`].filter(Boolean).join(',');
}

/**
 * Decide o que fazer com vídeo e áudio e devolve os argumentos do ffmpeg.
 * info: resultado do ffprobe ({ video, audio[], subs[], duration })
 */
/** force = recodificar sempre vídeo e áudio com as definições atuais (reconversão) */
export function buildArgs({ src, out, info, backend, force = false }) {
  const o = S.ffmpeg || {};
  const v = info.video;
  const tenBit = /10|12/.test(v.pix_fmt || '');
  const tooTall = o.maxHeight && (v.height || 0) > o.maxHeight;
  const hevcOut = o.videoCodec === 'hevc';
  // H.264 mais largo que 1920 não toca em muitas TVs/boxes → recodifica e reduz para 1920 de largura
  const tooWide = !hevcOut && (v.width || 0) > TV_H264_MAX_WIDTH;
  const browserOk = (BROWSER_VIDEO.has(v.codec_name) && !tenBit) || v.codec_name === 'hevc';
  const copyVideo = !force && o.videoMode !== 'always' && browserOk && !tooTall && !(tooWide && v.codec_name === 'h264');

  // faixa de áudio: a da língua preferida, senão a primeira
  let a = info.audio[0];
  if (o.audioLang && o.audioLang !== 'first') {
    const want = o.audioLang === 'por' ? /^(por|pt|pob)/i : new RegExp(`^${o.audioLang}`, 'i');
    a = info.audio.find((x) => want.test(x.tags?.language || '')) || a;
  }
  const chans = o.audioChannels === 'original' ? null : Number(o.audioChannels);
  const copyAudio = !force && a && o.audioMode !== 'always' && a.codec_name === 'aac' && (!chans || chans === a.channels);
  // todas as faixas (Definições → Conversões): a preferida em 1.º, as outras a seguir
  const extra = o.audioTracks === 'all' && a ? info.audio.filter((x) => x.index !== a.index) : [];

  const args = ['-y', '-hide_banner', '-nostats', '-progress', 'pipe:1'];
  if (o.threads) args.push('-threads', String(o.threads));
  if (!copyVideo && backend === 'nvidia' && o.hwDecode) args.push('-hwaccel', 'cuda', '-hwaccel_device', String(o.gpu || 0));
  if (!copyVideo && backend === 'intel') args.push('-vaapi_device', o.vaapiDevice || '/dev/dri/renderD128');
  // +genpts: gera os tempos dos frames que faltam (MKV de HDTV) — sem isto o MP4 pode ficar com a duração errada
  args.push('-fflags', '+genpts', '-i', src, '-map', '0:v:0');
  if (a) args.push('-map', `0:${a.index}`);
  for (const x of extra) args.push('-map', `0:${x.index}`);

  let label;
  if (copyVideo) {
    args.push('-c:v', 'copy');
    if (v.codec_name === 'hevc') args.push('-tag:v', 'hvc1');
    label = `vídeo copiado (${v.codec_name})`;
  } else {
    const hevc = hevcOut;
    const crf = String(o.crf || 21);
    // tamanho final: limite de altura (Definições) e, em H.264, no máximo 1920 de largura; sempre pares
    let tw = v.width || 0, th = v.height || 0;
    if (tooTall && th) { tw = Math.round(tw * o.maxHeight / th); th = o.maxHeight; }
    if (!hevc && tw > TV_H264_MAX_WIDTH) { th = Math.round(th * TV_H264_MAX_WIDTH / tw); tw = TV_H264_MAX_WIDTH; }
    const even = (n) => Math.max(2, Math.round(n / 2) * 2);
    const resized = tw && th && (tw !== v.width || th !== v.height);
    const scale = resized ? `scale=${even(tw)}:${even(th)}` : (tooTall ? `scale=-2:${o.maxHeight}` : null);
    const preset = X264_PRESETS.includes(o.preset) ? o.preset : 'veryfast';
    if (backend === 'nvidia') {
      args.push('-c:v', hevc ? 'hevc_nvenc' : 'h264_nvenc', '-gpu', String(o.gpu || 0), '-preset', NV_PRESET[preset], '-tune', 'hq', '-rc', 'vbr', '-cq', crf, '-b:v', '0');
      args.push('-vf', [scale, 'format=yuv420p'].filter(Boolean).join(','));
      if (!hevc) args.push('-profile:v', 'high', '-level:v', '4.1');
      label = `${hevc ? 'hevc' : 'h264'}_nvenc (NVIDIA) ${NV_PRESET[preset]}, cq ${crf}`;
    } else if (backend === 'intel') {
      args.push('-vf', [scale, 'format=nv12', 'hwupload'].filter(Boolean).join(','));
      args.push('-c:v', hevc ? 'hevc_vaapi' : 'h264_vaapi', '-qp', crf);
      label = `${hevc ? 'hevc' : 'h264'}_vaapi (Intel/AMD), qp ${crf}`;
    } else {
      args.push('-c:v', hevc ? 'libx265' : 'libx264', '-preset', preset, '-crf', crf, '-pix_fmt', 'yuv420p');
      if (o.tune && o.tune !== 'none' && !hevc) args.push('-tune', o.tune);
      if (!hevc) args.push('-profile:v', 'high', '-level:v', '4.1'); // nível que as TVs aceitam (1080p)
      if (scale) args.push('-vf', scale);
      label = `${hevc ? 'libx265' : 'libx264'} (CPU) ${preset}, crf ${crf}`;
    }
    if (hevc) args.push('-tag:v', 'hvc1');
    label = `vídeo ${v.codec_name}→${label}${resized ? `, ${even(tw)}×${even(th)}` : tooTall ? `, até ${o.maxHeight}p` : ''}`;
  }

  [a, ...extra].filter(Boolean).forEach((t, i) => {
    const copy = !force && o.audioMode !== 'always' && t.codec_name === 'aac' && (!chans || chans === t.channels);
    if (copy) args.push(`-c:a:${i}`, 'copy');
    else {
      const ch = chans || t.channels || 2; // 3–5 canais → estéreo; 6+ → 5.1
      const br = o.audioBitrate && o.audioBitrate !== 'auto' ? o.audioBitrate : ch > 2 ? '384k' : '192k';
      args.push(`-c:a:${i}`, 'aac', `-b:a:${i}`, br);
      // 1.º dá nome aos canais (channelmap aceita "6 canais" sem layout), depois converte se for preciso
      args.push(`-filter:a:${i}`, aacLayoutFilter(t.channels, ch));
    }
    args.push(`-disposition:a:${i}`, i === 0 ? 'default' : '0');
  });
  // -map_chapters -1: sem capítulos no MP4 (o iPhone mostrava-os como se fossem legendas); -dn: sem faixas de dados
  args.push('-sn', '-dn', '-map_chapters', '-1', '-max_muxing_queue_size', '4096', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', out);
  return { args, label: `${label}, ${a ? (copyAudio ? 'áudio copiado' : `áudio→aac${chans ? ` ${chans}ch` : ''}`) : 'sem áudio'}${extra.length ? ` + ${extra.length} faixa(s) de áudio` : ''}`, copyVideo };
}

/** descrição das opções (para as listas no painel) */
export const OPTIONS = {
  ffmpeg_hw: [['auto', 'Automático (GPU se houver, senão CPU)'], ['nvidia', 'NVIDIA (NVENC)'], ['intel', 'Intel / AMD (VAAPI / Quick Sync)'], ['none', 'Só CPU']],
  ffmpeg_video_codec: [['h264', 'H.264 — toca em todos os browsers (recomendado)'], ['hevc', 'H.265/HEVC — ficheiros menores, só Safari/Edge/Chrome recentes']],
  ffmpeg_video_mode: [['auto', 'Copiar quando o browser já toca (rápido, sem perda)'], ['always', 'Recodificar sempre']],
  ffmpeg_preset: X264_PRESETS.map((p) => [p, { ultrafast: 'ultrafast — o mais rápido, ficheiro maior', veryfast: 'veryfast — rápido (recomendado)', medium: 'medium — equilibrado', veryslow: 'veryslow — o mais lento, melhor compressão' }[p] || p]),
  ffmpeg_crf: [16, 18, 19, 20, 21, 22, 23, 24, 26, 28, 30].map((n) => [String(n), `${n}${n === 18 ? ' — quase sem perda' : n === 21 ? ' — recomendado' : n === 23 ? ' — padrão do x264' : n === 28 ? ' — ficheiros pequenos' : ''}`]),
  ffmpeg_tune: [['none', 'Nenhum'], ['film', 'Filme'], ['animation', 'Animação'], ['grain', 'Grão de película']],
  ffmpeg_max_height: [['0', 'Manter a original'], ['2160', '4K (2160p)'], ['1440', '1440p'], ['1080', '1080p'], ['720', '720p'], ['480', '480p']],
  ffmpeg_audio_mode: [['auto', 'Copiar quando já é AAC'], ['always', 'Converter sempre para AAC']],
  ffmpeg_audio_bitrate: [['auto', 'Automático (192k estéreo, 384k 5.1)'], ['128k', '128 kbps'], ['160k', '160 kbps'], ['192k', '192 kbps'], ['256k', '256 kbps'], ['320k', '320 kbps'], ['384k', '384 kbps']],
  ffmpeg_audio_channels: [['original', 'Manter'], ['2', 'Estéreo (2.0)'], ['6', '5.1']],
  ffmpeg_audio_tracks: [['one', 'Só a faixa preferida (poupa espaço)'], ['all', 'Todas (a preferida em 1.º, dá para trocar depois)']],
  ffmpeg_audio_lang: [['first', 'A primeira faixa'], ['por', 'Português'], ['eng', 'Inglês'], ['spa', 'Espanhol'], ['fra', 'Francês'], ['ita', 'Italiano'], ['deu', 'Alemão'], ['jpn', 'Japonês']],
  ffmpeg_threads: [['0', 'Automático'], ['1', '1'], ['2', '2'], ['4', '4'], ['8', '8'], ['16', '16']],
};
