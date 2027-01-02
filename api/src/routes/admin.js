/** Rotas de administração (protegidas por JWT) */
import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import os from 'node:os';
import { pool } from '../db.js';
import { S, publicSettings, saveSettings, SECRET_MASK } from '../settings.js';
import { requireAdmin } from '../middleware/auth.js';
import { asyncHandler, HttpError, mapTorrentPath, parseReleaseName, parseEpisode, safeFileName, resolveMediaFile, libraryRelPath } from '../lib/util.js';
import { listMedia, getMedia, createMedia, updateMedia, deleteMedia, toPublic, listSeries, getSeries } from '../lib/media.js';
import { toVttDataUri, retimeVttDataUri } from '../lib/subtitles.js';
import { queueAlign, queueAlignMany, queueReplace, queueGenerate } from '../lib/subalign.js';
import { whisperOn, whisperHealth } from '../lib/whisper.js';
import { connectionsStatus } from '../lib/connections.js';
import { imageUrlToDataUri } from '../lib/omdb.js';
import { testTmdb } from '../lib/tmdb.js';
import { searchTitles, getTitle, imdbSuggest, imdbTrending } from '../lib/imdb.js';
import { ytsSearch, torznabSearch, torrentsForTitle, mapLimit, ytsConfigured, torznabConfigured, torznabKey, jackettAutoKey } from '../lib/providers.js';
import { diskReport, listMounts, torrentDirReport } from '../lib/disks.js';
import { searchSubtitles, fetchSubtitle, bestSubtitle, bestSubtitleFor, langName, releaseTokens, movieHash, downloadBudget } from '../lib/opensubs.js';
import { detectHardware, pickBackend, OPTIONS as FFMPEG_OPTIONS } from '../lib/ffmpeg.js';
import { titleDetails } from '../lib/imdbDetails.js';
import { listTokens, createToken, updateToken, deleteToken, listPeers, addPeer, updatePeer, deletePeer, checkPeer, testPeer, refreshPeerCatalog, meshOverview, networkCounts, makeInvite, parseInvite, localInfo, networkLibrary, networkAvailability, isRemoteId, peerEdit, peerDownload, toRemoteId, peersDisks } from '../lib/mesh.js';
import { addDownload } from '../lib/downloads.js';
import { startImdbBulk, imdbBulkStatus, cancelImdbBulk } from '../lib/imdbBulk.js';
import { DRIVERS, browseSource, sourceFields, listTargets, previewMigration, startMigration, migrationStatus, cancelMigration } from '../lib/migration/index.js';
import { queryLogs, getLog, logStats, clearLogs } from '../lib/httplog.js';
import { auditMiddleware, queryAudit, auditFacets } from '../lib/audit.js';
import { diagnoseHost, fallbackServers } from '../lib/netfix.js';
import axios from 'axios';
import { sizesFor, fileSize, forgetSize, saveSize } from '../lib/sizes.js';
import { libraryStats } from '../lib/libstats.js';
import { changelog } from '../lib/changelog.js';
import { waveform, waveParams } from '../lib/waveform.js';
import { saveMarkers, saveStart } from '../lib/markers.js';
import { queueDetect } from '../lib/detect.js';
import { listTracks, addTrack, setMainLang, setTrackLang, makeDefault, removeTrack, trackData } from '../lib/subtracks.js';
import { listJobs, startFileJob, startConvertJob, probe, cancelJob, activeJobFor, startSubtitleJob, pump as pumpConvert, pumpFiles, audioTracks, startAudioJob, audioPreview, startSubsTask, stopWhisperJobs } from '../lib/jobs.js';
import { analyzeMedia, resetCompat, compatSummary, compatPending, rescanAll, isFixable } from '../lib/compat.js';
import { createUpload, writeChunk, finishUpload, cancelUpload, getUpload, CHUNK as UPLOAD_CHUNK } from '../lib/uploads.js';
import express from 'express';
import { ut, testUTorrent } from '../lib/client.js';
import { listUsers, createUser, updateUser, deleteUser, publicUser } from '../lib/users.js';
import { newId } from '../lib/util.js';
import { cached, cacheGet, cacheSet, invalidateCatalog } from '../lib/cache.js';
import { diskHealth, checkNow } from '../lib/diskwatch.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

const r = Router();

r.use('/admin', requireAdmin, auditMiddleware);

// qualquer alteração feita no painel (guardar, apagar, importar…) limpa a cache do catálogo (30 min)
r.use('/admin', (req, res, next) => {
  if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400) invalidateCatalog(); });
  next();
});

/* ---------------- Sistema ---------------- */

r.get('/admin/system', asyncHandler(async (req, res) => {
  const disks = await Promise.all(Object.entries(S.disks).map(async ([name, root]) => {
    try {
      const s = await fsp.statfs(root);
      return { name, root, online: true, total: s.blocks * s.bsize, free: s.bavail * s.bsize };
    } catch {
      return { name, root, online: false };
    }
  }));
  let utorrentStatus;
  try {
    utorrentStatus = { online: true, build: await ut().getBuild(), host: `${S.utorrent.host}:${S.utorrent.port}` };
  } catch (e) {
    utorrentStatus = { online: false, error: e.message, host: `${S.utorrent.host}:${S.utorrent.port}` };
  }
  let dbStatus;
  try {
    const [[row]] = await pool.query('SELECT COUNT(*) AS total, COALESCE(SUM(hits),0) AS hits FROM media');
    dbStatus = { online: true, total: row.total, hits: Number(row.hits) };
  } catch (e) {
    dbStatus = { online: false, error: e.message };
  }
  res.json({ disks, defaultDisk: S.defaultDisk, utorrent: utorrentStatus, db: dbStatus, omdb: !!S.omdbKey });
}));

r.get('/admin/jobs', (req, res) => res.json(listJobs()));

// parar uma tarefa (conversão em curso ou em fila, cópia)
r.post('/admin/jobs/:id/cancel', (req, res) => {
  const out = cancelJob(req.params.id);
  if (!out.ok) return res.status(400).json({ error: out.error });
  res.locals.audit = { entityId: req.params.id };
  res.json(out);
});

/* ---------------- IMDb (OMDb) ---------------- */

r.get('/admin/imdb/search', asyncHandler(async (req, res) => {
  const { q, year, type } = req.query;
  if (!q) throw new HttpError(400, 'Parâmetro q em falta');
  res.json(await searchTitles(q, { year, type }));
}));

r.get('/admin/imdb/:imdbid', asyncHandler(async (req, res) => {
  res.json(await getTitle(req.params.imdbid));
}));

r.get('/admin/parse-name', (req, res) => res.json(parseReleaseName(req.query.name)));

/* ---------------- títulos de outro servidor do APIMesh (editar, se o dono deixar) ---------------- */
// Só informação, capa, legendas e intro/créditos. Apagar, converter, mover, ficheiros: nunca.
const REMOTE_DENIED = 'Num título de outro servidor do APIMesh só podes editar a informação, a capa, as legendas e a intro/créditos (apagar, converter, mover e ficheiros ficam com o dono).';
const REMOTE_FIELDS = ['name', 'imdbrating', 'year', 'plot', 'genre', 'image', 'imageUrl'];
const pickRemote = (b) => Object.fromEntries(Object.entries(b || {}).filter(([k]) => REMOTE_FIELDS.includes(k)));
const runUpload = (req, res) => new Promise((ok, ko) => upload.single('file')(req, res, (e) => (e ? ko(e) : ok())));

r.all(['/admin/media/:id', '/admin/media/:id/*'], asyncHandler(async (req, res, next) => {
  const rid = req.params.id;
  if (!isRemoteId(rid) || rid.startsWith('rs.')) return next();
  const sub = req.params[0] ? `/${req.params[0]}` : '';
  const M = req.method;
  const done = (summary, entityName) => { res.locals.audit = { entityId: rid, entityName, summary: `[APIMesh] ${summary}` }; };
  const subsFor = (m) => searchSubtitles({ imdbid: m.imdbid, season: m.type === 'series' ? m.season : null, episode: m.type === 'series' ? m.episode : null });

  if (M === 'GET' && !sub) {
    const { data, peer } = await peerEdit(rid, 'GET');
    return res.json({ ...data, id: rid, remote: true, peer_name: peer.name, subtitle: data.has_subtitle ? 'remote' : null, file_exists: true, resolved_file: null, file_size: null, convert_job: null });
  }
  if (M === 'PUT' && !sub) {
    const { data, peer } = await peerEdit(rid, 'PUT', '', pickRemote(req.body));
    done(`${peer.name}: informação`, data.name);
    return res.json({ ...data, id: rid, remote: true });
  }
  if (M === 'GET' && sub === '/waveform') return res.json((await peerEdit(rid, 'GET', '/waveform', undefined, req.query)).data);
  if (M === 'PUT' && sub === '/start') {
    const { data, peer } = await peerEdit(rid, 'PUT', '/start', req.body);
    done(`${peer.name}: início do vídeo`);
    return res.json(data);
  }
  if (M === 'PUT' && sub === '/markers') {
    const { data, peer } = await peerEdit(rid, 'PUT', '/markers', req.body);
    done(`${peer.name}: intro/créditos`);
    return res.json(data);
  }
  if (M === 'POST' && sub === '/subtitle/shift') {
    const { data, peer } = await peerEdit(rid, 'POST', '/subtitle/shift', req.body);
    done(`${peer.name}: legenda ${req.body?.seconds} s`);
    return res.json(data);
  }
  if (M === 'POST' && sub === '/subtitle') {
    // .srt/.vtt/.ass → WebVTT aqui; vai já convertido para o dono
    await runUpload(req, res);
    if (!req.file) throw new HttpError(400, 'Ficheiro em falta');
    const { data, peer } = await peerEdit(rid, 'PUT', '', { subtitle: toVttDataUri(req.file.buffer, req.file.originalname) });
    done(`${peer.name}: legenda nova`, data.name);
    return res.json({ ...data, id: rid, remote: true });
  }
  if (M === 'POST' && sub === '/image') {
    await runUpload(req, res);
    const body = req.file ? { image: `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}` } : req.body?.url ? { imageUrl: req.body.url } : null;
    if (!body) throw new HttpError(400, 'Envia um ficheiro ou um url');
    const { data, peer } = await peerEdit(rid, 'PUT', '', body);
    done(`${peer.name}: capa`, data.name);
    return res.json({ ...data, id: rid, remote: true });
  }
  if (M === 'GET' && sub === '/opensubtitles') {
    const { data: m } = await peerEdit(rid, 'GET');
    return res.json((await subsFor(m)).map(({ link: _l, ...x }) => x));
  }
  const os = sub.match(/^\/opensubtitles\/([^/]+)$/);
  if (os && M === 'POST') {
    // descarregada aqui (com a minha conta do OpenSubtitles) e enviada ao dono já em WebVTT
    const { data: m } = await peerEdit(rid, 'GET');
    const item = (await subsFor(m)).find((x) => x.id === os[1]);
    if (!item) throw new HttpError(404, 'Legenda não encontrada');
    const { dataUri } = await fetchSubtitle(item);
    const shift = Number(req.body?.shift) || 0;
    const scale = readScale(req.body?.scale);
    const { peer } = await peerEdit(rid, 'PUT', '', { subtitle: shift || scale !== 1 ? retimeVttDataUri(dataUri, shift, scale) : dataUri });
    done(`${peer.name}: legenda do OpenSubtitles`, m.name);
    return res.json({ ok: true, language: item.language, shift });
  }
  if (M === 'POST' && sub === '/refresh-imdb') {
    const { data: m } = await peerEdit(rid, 'GET');
    if (!m.imdbid) throw new HttpError(400, 'Sem imdbid');
    const t = await getTitle(m.imdbid);
    const body = {};
    for (const k of ['imdbrating', 'year', 'plot', 'genre']) if (t[k] != null && t[k] !== '') body[k] = t[k];
    if (t.poster && req.body?.poster !== false) body.imageUrl = t.poster;
    const { data, peer } = await peerEdit(rid, 'PUT', '', body);
    done(`${peer.name}: atualizado do IMDb`, data.name);
    return res.json({ ...data, id: rid, remote: true });
  }
  throw new HttpError(403, REMOTE_DENIED);
}));

r.all('/admin/series/:key', asyncHandler(async (req, res, next) => {
  const key = req.params.key;
  if (!key.startsWith('rs.')) return next();
  if (req.method === 'GET') {
    const { data: s, peer } = await peerEdit(key, 'GET');
    const pid = key.split('.')[1];
    for (const season of s.seasons || []) for (const e of season.episodes) e.id = toRemoteId(pid, e.id);
    return res.json({ ...s, key, remote: true, peer_name: peer.name });
  }
  if (req.method === 'PUT') {
    const { data, peer } = await peerEdit(key, 'PUT', '', pickRemote(req.body));
    res.locals.audit = { entityName: key, summary: `[APIMesh] ${peer.name}: série (${data.updated} episódio(s))` };
    return res.json(data);
  }
  throw new HttpError(403, REMOTE_DENIED);
}));

/* ---------------- Biblioteca (media) ---------------- */

// atualizar do IMDb todos os títulos (em segundo plano)
r.post('/admin/media/refresh-imdb-all', asyncHandler(async (req, res) => {
  const b = req.body || {};
  const opts = { fields: b.fields === 'all' ? 'all' : 'missing', posters: ['all', 'none'].includes(b.posters) ? b.posters : 'missing', type: ['movies', 'series'].includes(b.type) ? b.type : 'all' };
  const job = await startImdbBulk(opts).catch((e) => { throw new HttpError(e.status || 500, e.message); });
  res.locals.audit = { summary: `${job.total} título(s) · campos: ${opts.fields === 'all' ? 'todos' : 'só os vazios'} · posters: ${{ all: 'todos', missing: 'só os que faltam', none: 'não' }[opts.posters]}` };
  res.status(202).json(job);
}));
r.get('/admin/media/refresh-imdb-all', (req, res) => res.json(imdbBulkStatus()));
r.post('/admin/media/refresh-imdb-all/cancel', (req, res) => res.json(cancelImdbBulk()));

// resumo da biblioteca: contagens, espaço e problemas (topo da Biblioteca)
r.get('/admin/library/stats', asyncHandler(async (req, res) => {
  const [s, network] = await Promise.all([libraryStats(), networkCounts()]);
  res.json({ ...s, network });
}));

r.get('/admin/media', asyncHandler(async (req, res) => {
  const { q, type, disk, sort, page, limit, compat, issue, lang } = req.query;
  const out = await listMedia({ q, type, disk, sort, page, limit, compat, issue, lang, lite: true, admin: true });
  // tamanho de cada ficheiro (Biblioteca → Tabela)
  // (o que os discos não devolverem em ~1,5 s fica sem "size" e chega num pedido seguinte)
  const { sizes, pending } = await sizesFor(out.items).catch(() => ({ sizes: {}, pending: out.items.length }));
  out.items = out.items.map((x) => (x.id in sizes ? { ...x, size: sizes[x.id] } : x));
  out.sizes_pending = pending;
  res.json(out);
}));

r.get('/admin/media/:id', asyncHandler(async (req, res) => {
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  let fileExists = false;
  const file = resolveMediaFile(m);
  const size = file ? await fileSize(file) : null;
  if (file && size != null && Number(m.file_size) !== size) saveSize(m.id, size); // aproveita para guardar
  if (file) fileExists = size != null || await fsp.access(file).then(() => true, () => false);
  res.json({ ...toPublic(m), plot: m.plot, genre: m.genre, file_path: m.file_path, torrent_hash: m.torrent_hash, resolved_file: file, file_exists: fileExists, file_size: size, convert_job: activeJobFor(m.id), compat: m.compat ?? null, intro_start: m.intro_start ?? null, intro_end: m.intro_end ?? null, credits_len: m.credits_len ?? null, start_at: m.start_at ?? null, post_credits: m.post_credits ?? null, markers_src: m.markers_src ?? null, markers_conf: m.markers_conf ?? null, subtitle_sync: m.subtitle_sync ?? null, subtitle_sync_info: m.subtitle_sync_info ?? null, subtitle_src: m.subtitle_src ?? null, subtitle_fix_at: m.subtitle_fix_at ?? null, has_os_hash: !!m.os_hash, whisper_enabled: whisperOn(), whisper_at: m.whisper_at ?? null, lang: m.lang ?? null, lang_src: m.lang_src ?? null, audio_langs: m.audio_langs ?? null });
}));

r.post('/admin/media', asyncHandler(async (req, res) => {
  const b = req.body || {};
  b.ext = (b.ext || 'mp4').replace(/^\./, '').toLowerCase();
  if (!b.name || !b.disk) throw new HttpError(400, 'name e disk são obrigatórios');
  if (!b.file_path && !/^tt\d{5,}$/.test(String(b.imdbid || ''))) throw new HttpError(400, 'IMDb ID obrigatório — o ficheiro é procurado como <imdbid>.mp4');
  if (b.imageUrl && !b.image) b.image = await imageUrlToDataUri(b.imageUrl);
  const created = await createMedia(b);
  res.locals.audit = { entityId: created.id, entityName: created.name, summary: `${created.type} · disco ${created.disk} · ${created.imdbid || ''}` };
  res.status(201).json(toPublic(created));
}));

/* ---------------- envio de vídeo (por partes) ---------------- */

/** legenda embutida (.mkv…) → fila das legendas; só grava se o título continuar sem legenda */
function queueEmbeddedSub(m, file) {
  return startSubtitleJob({
    src: file,
    forMedia: m.id,
    label: `Legenda embutida: ${m.name}${m.season != null ? ` T${m.season}E${m.episode}` : ''}`,
    onVtt: async (vtt) => {
      const [[row]] = await pool.query('SELECT subtitle IS NULL AS none FROM media WHERE id = ?', [m.id]);
      if (row?.none) await updateMedia(m.id, { subtitle: toVttDataUri(Buffer.from(vtt, 'utf8'), 'x.vtt'), subtitle_src: 'embedded' });
    },
  });
}

/** destino do vídeo de um título, com a extensão do ficheiro enviado ({imdbid}.mkv …); a conversão para MP4 é feita depois, na fila */
function uploadDest(m, filename) {
  const ext = path.extname(String(filename || '')).replace('.', '').toLowerCase() || 'mp4';
  if (!/^[a-z0-9]{2,5}$/.test(ext)) throw new HttpError(400, `Extensão inválida: .${ext}`);
  return resolveMediaFile({ ...m, file_path: null, ext });
}

r.post('/admin/uploads', asyncHandler(async (req, res) => {
  const b = req.body || {};
  const m = await getMedia(String(b.mediaId || ''));
  if (!m) throw new HttpError(404, 'Título não encontrado');
  if (!m.imdbid) throw new HttpError(400, 'O título precisa de IMDb ID — o ficheiro fica com o nome {imdbid}.mp4');
  const dest = uploadDest(m, b.filename);
  if (!dest) throw new HttpError(400, `O disco "${m.disk}" não existe em Discos`);
  if (!b.replace && (await exists(dest))) throw new HttpError(409, `Já existe ${path.basename(dest)} — escolhe substituir`);
  const out = await createUpload({ mediaId: m.id, filename: b.filename, size: b.size, destFile: dest, convert: !!b.convert });
  res.locals.audit = { entityId: m.id, entityName: m.name, summary: `Começou a enviar ${b.filename} (${(Number(b.size) / 1e9).toFixed(2)} GB) → ${path.basename(dest)}${b.convert ? ' (fila de conversão)' : ''}` };
  res.status(201).json({ ...out, dest });
}));

r.put('/admin/uploads/:id', express.raw({ type: () => true, limit: UPLOAD_CHUNK + 1024 * 1024 }), asyncHandler(async (req, res) => {
  res.json(await writeChunk(req.params.id, req.query.offset, req.body));
}));

r.delete('/admin/uploads/:id', asyncHandler(async (req, res) => {
  res.json({ ok: await cancelUpload(req.params.id) });
}));

r.post('/admin/uploads/:id/complete', asyncHandler(async (req, res) => {
  const pending = getUpload(req.params.id);
  const m = await getMedia(pending.mediaId);
  if (!m) { await cancelUpload(req.params.id); throw new HttpError(404, 'O título foi apagado entretanto'); }
  const up = await finishUpload(req.params.id);
  const dest = up.destFile;

  let info = null;
  try { info = await probe(up.tmp); } catch { /* não é vídeo? */ }
  if (!info?.video) { await fsp.unlink(up.tmp).catch(() => {}); throw new HttpError(400, 'O ficheiro enviado não tem vídeo (ou o ffprobe não o conseguiu ler)'); }

  // o ficheiro antigo do título (outra extensão) é substituído pelo novo
  const old = resolveMediaFile(m);
  if (await exists(dest)) await fsp.unlink(dest);
  await fsp.rename(up.tmp, dest);
  forgetSize(dest); forgetSize(old);
  if (old && path.resolve(old) !== path.resolve(dest) && (await exists(old))) await fsp.unlink(old).catch(() => {});
  const patch = { ext: up.ext };
  if (m.file_path) patch.file_path = null;
  const fresh = await updateMedia(m.id, patch);
  resetCompat(m.id).catch(() => {});

  // conversão só se foi pedida (switch) — e sempre pela fila
  let job = null;
  if (up.convert) {
    const vOk = ['h264', 'hevc'].includes(info.video.codec_name) && !/10|12/.test(info.video.pix_fmt || '');
    const aOk = !info.audio[0] || info.audio[0].codec_name === 'aac' || info.audio[0].codec_name === 'mp3';
    const needs = up.ext !== 'mp4' || !vOk || !aOk || S.ffmpeg?.videoMode === 'always';
    if (needs) job = await startLibraryConvert(fresh || { ...m, ...patch }, { force: up.ext === 'mp4' });
  }
  // sem conversão: a legenda embutida (.mkv) é tirada na fila das legendas (a conversão já a tira sozinha)
  if (!job && !m.subtitle && up.ext !== 'mp4' && S.ffmpeg?.extractSubs !== false) queueEmbeddedSub({ ...m, ...patch }, dest);
  res.locals.audit = { entityId: m.id, entityName: m.name, summary: `Vídeo enviado (${up.filename}) → ${dest}${job ? ' · na fila de conversão' : ''}` };
  res.json({ done: true, path: dest, converted: false, queued: !!job, job });
}));

/* ---------------- converter vídeos da biblioteca para MP4 ---------------- */

const PLAYABLE_EXT = new Set(['mp4']);

/**
 * põe na fila a conversão de um título da biblioteca (o original só é apagado no fim, se correr bem)
 * fix = corrigir só o que o browser não toca (ex.: MP4 com áudio AC3 → áudio para AAC, vídeo copiado tal como está)
 */
async function startLibraryConvert(m, { force = false, fix = false } = {}) {
  const mp4 = PLAYABLE_EXT.has(String(m.ext || '').toLowerCase());
  if (mp4 && !force && !fix) throw new HttpError(400, 'Já está em MP4 (usa "Reconverter" para voltar a converter com as definições atuais do ffmpeg)');
  const busy = activeJobFor(m.id);
  if (busy) throw new HttpError(409, busy.state === 'queued' ? 'Já está na fila de conversão' : 'Já está a ser convertido');
  const src = resolveMediaFile(m);
  if (!src) throw new HttpError(400, `O disco "${m.disk}" não existe em Discos`);
  if (!(await exists(src))) throw new HttpError(404, `O ficheiro ${path.basename(src)} não existe no disco "${m.disk}"`);
  // destino: mesmo nome com .mp4 (caminho personalizado → troca só a extensão); MP4 → o próprio ficheiro
  const newFilePath = m.file_path ? m.file_path.replace(/\.[^./\\]+$/, '') + '.mp4' : null;
  const dest = mp4 ? src : (newFilePath ? resolveMediaFile({ ...m, file_path: newFilePath }) : resolveMediaFile({ ...m, file_path: null, ext: 'mp4' }));
  if (!dest) throw new HttpError(400, 'Caminho de destino inválido');
  if (!mp4 && await exists(dest)) throw new HttpError(409, `Já existe ${path.basename(dest)} — apaga-o ou renomeia-o primeiro`);
  const label = `${m.name}${m.season != null ? ` T${m.season}E${m.episode}` : ''}: ${mp4 ? `${path.basename(src)} (${fix && !force ? `correção: ${String(m.compat || '').replace(/,/g, ', ')}` : 'reconversão'})` : `${path.basename(src)} → ${path.basename(dest)}`}`;
  // antes de converter: hash do ficheiro original (o MP4 novo terá outro) — para procurar legendas por hash depois
  if (!m.os_hash) movieHash(src).then((h) => pool.query('UPDATE media SET os_hash = ?, os_size = ? WHERE id = ? AND os_hash IS NULL', [h.hash, h.size, m.id])).catch(() => {});
  return startConvertJob({
    src, dest, mode: 'move', label, mediaId: m.id, force: force || (mp4 && !fix),
    onDone: async ({ subtitleVtt }) => {
      const patch = { ext: 'mp4', file_path: newFilePath };
      const [[row]] = await pool.query('SELECT subtitle IS NULL AS none FROM media WHERE id = ?', [m.id]);
      if (subtitleVtt && row?.none) { patch.subtitle = toVttDataUri(Buffer.from(subtitleVtt, 'utf8'), 'x.vtt'); patch.subtitle_src = 'embedded'; }
      const after = await updateMedia(m.id, patch);
      await analyzeMedia(after).catch(() => {});
    },
  });
}

/**
 * Mover títulos para outro disco: o ficheiro passa para o disco escolhido (mesmo caminho relativo)
 * e o registo só muda de disco quando a cópia acaba. POST /admin/media/move { ids, disk }
 */
r.post('/admin/media/move', asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 2000) : [];
  // séries inteiras (pelo nome): todos os episódios
  const series = Array.isArray(req.body?.series) ? req.body.series.map(String).slice(0, 200) : [];
  if (series.length) {
    const [eps] = await pool.query("SELECT id FROM media WHERE type = 'series' AND name IN (?) ORDER BY name, season, episode", [series]);
    for (const e of eps) if (!ids.includes(e.id)) ids.push(e.id);
  }
  const disk = String(req.body?.disk || '');
  if (!ids.length) throw new HttpError(400, 'Nenhum título escolhido');
  if (!S.disks[disk]) throw new HttpError(400, `O disco "${disk}" não está configurado`);
  if (!(await exists(S.disks[disk]))) throw new HttpError(400, `A pasta do disco "${disk}" (${S.disks[disk]}) não existe no contentor`);
  await assertWritableDisk(disk);
  const jobs = [];
  const skipped = [];
  for (const id of ids) {
    const m = await getMedia(id);
    if (!m) { skipped.push({ id, error: 'não encontrado' }); continue; }
    const why = (msg) => skipped.push({ id, name: m.name, error: msg });
    if (m.disk === disk) { why('já está neste disco'); continue; }
    if (activeJobFor(m.id)) { why('tem uma tarefa a decorrer'); continue; }
    const src = resolveMediaFile(m);
    if (!src || !(await exists(src))) { why('o ficheiro não existe no disco atual'); continue; }
    const dest = resolveMediaFile({ ...m, disk });
    if (!dest) { why('caminho de destino inválido'); continue; }
    if (await exists(dest)) { why(`já existe ${path.basename(dest)} no disco ${disk}`); continue; }
    try {
      jobs.push(startFileJob({
        src, dest, mode: 'move', mediaId: m.id, purpose: 'disk-move',
        label: `${m.name}${m.season != null ? ` T${m.season}E${m.episode}` : ''}: ${m.disk} → ${disk}`,
        onDone: () => updateMedia(m.id, { disk }),
      }));
    } catch (e) { why(e.message); }
  }
  res.locals.audit = { summary: `${jobs.length} para o disco ${disk}${skipped.length ? ` · ${skipped.length} ignorado(s)` : ''}` };
  res.json({ started: jobs.length, jobs, skipped });
}));

// converter vários (ex.: episódios de uma série, filmes selecionados) — entram na fila
r.post('/admin/media/convert', asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 2000) : [];
  if (!ids.length) throw new HttpError(400, 'Nenhum título escolhido');
  const jobs = [];
  const skipped = [];
  for (const id of ids) {
    const m = await getMedia(id);
    if (!m) { skipped.push({ id, error: 'não encontrado' }); continue; }
    try { jobs.push(await startLibraryConvert(m, { force: !!req.body?.force })); } catch (e) { skipped.push({ id, name: m.name, error: e.message }); }
  }
  res.locals.audit = { summary: `${jobs.length} na fila de conversão${skipped.length ? ` · ${skipped.length} ignorado(s)` : ''}` };
  res.json({ queued: jobs.length, jobs, skipped });
}));

/* ---------------- compatibilidade com o browser (lib/compat.js) ---------------- */

// contagens para o aviso na Biblioteca
r.get('/admin/compat', asyncHandler(async (req, res) => res.json(await compatSummary())));

// os que ainda faltam analisar e porquê (ficheiro inacessível ou na fila)
r.get('/admin/compat/pending', asyncHandler(async (req, res) => res.json({ items: await compatPending(req.query.limit) })));

// volta a analisar tudo (devagar, em segundo plano)
r.post('/admin/compat/rescan', asyncHandler(async (req, res) => {
  await rescanAll();
  res.locals.audit = { summary: 'Nova análise de compatibilidade da biblioteca' };
  res.json(await compatSummary());
}));

// analisa já um título (ex.: botão "analisar" no editor)
r.post('/admin/media/:id/compat', asyncHandler(async (req, res) => {
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  const compat = await analyzeMedia(m);
  if (compat === null) throw new HttpError(404, `O ficheiro não está acessível no disco "${m.disk}"`);
  res.json({ id: m.id, compat });
}));

/**
 * Corrigir o que não toca no browser — tudo entra na fila de conversão (uma de cada vez por defeito,
 * Definições → Conversão → "conversões ao mesmo tempo"), por isso o disco e o CPU não vão ao máximo.
 * Corpo: { ids: [...] } | { series: ['Nome', …] } | { all: true }
 * Só o que falha é convertido: áudio AC3/DTS → AAC com o vídeo copiado (rápido); vídeo só se for preciso.
 */
r.post('/admin/compat/fix', asyncHandler(async (req, res) => {
  const b = req.body || {};
  let rows = [];
  if (b.all) {
    [rows] = await pool.query("SELECT * FROM media WHERE compat IS NOT NULL AND compat <> '' AND compat NOT LIKE 'erro:%' ORDER BY type, name, season, episode");
  } else if (Array.isArray(b.series) && b.series.length) {
    const names = b.series.map(String).slice(0, 500);
    [rows] = await pool.query(`SELECT * FROM media WHERE type = 'series' AND name IN (${names.map(() => '?').join(',')}) ORDER BY name, season, episode`, names);
  } else {
    const ids = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 2000) : [];
    if (!ids.length) throw new HttpError(400, 'Nenhum título escolhido');
    [rows] = await pool.query(`SELECT * FROM media WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY type, name, season, episode`, ids);
  }
  const jobs = [];
  const skipped = [];
  for (const m of rows) {
    if (m.compat === null) { skipped.push({ id: m.id, name: m.name, error: 'ainda não foi analisado' }); continue; }
    if (!isFixable(m.compat)) continue; // já toca bem
    try { jobs.push(await startLibraryConvert(m, { fix: true })); } catch (e) { skipped.push({ id: m.id, name: m.name, error: e.message }); }
  }
  res.locals.audit = { summary: `${jobs.length} na fila para corrigir (som/vídeo)${skipped.length ? ` · ${skipped.length} ignorado(s)` : ''}` };
  res.json({ queued: jobs.length, jobs, skipped });
}));

r.post('/admin/media/:id/convert', asyncHandler(async (req, res) => {
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  const job = await startLibraryConvert(m, { force: !!req.body?.force });
  res.locals.audit = { entityId: m.id, entityName: m.name, summary: job.label };
  res.json({ job });
}));

// PUT: se mudar name/type/disk/season/episode e o ficheiro seguir a convenção, renomeia-o no disco
// (envia renameFile:false para só alterar a base de dados)
async function updateWithRename(id, b) {
  const before = await getMedia(id);
  if (!before) throw new HttpError(404, 'Não encontrado');
  const after = await updateMedia(id, b);
  // outro ficheiro/disco/extensão → volta a ver se toca no browser
  if (['ext', 'disk', 'file_path'].some((k) => k in b && String(b[k] ?? '') !== String(before[k] ?? ''))) resetCompat(id).catch(() => {});
  let renamed = null;
  if (b.renameFile !== false && !before.file_path) {
    const from = resolveMediaFile(before);
    const to = resolveMediaFile(after);
    if (from && to && from !== to && (await exists(from)) && !(await exists(to))) {
      await fsp.mkdir(path.dirname(to), { recursive: true });
      try {
        await fsp.rename(from, to);
      } catch (e) {
        if (e.code !== 'EXDEV') throw e;
        startFileJob({ src: from, dest: to, mode: 'move', label: `${path.basename(to)} → ${after.disk}` });
      }
      renamed = { from, to };
    }
  }
  return { after, renamed };
}

r.put('/admin/media/:id', asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (b.imageUrl) b.image = await imageUrlToDataUri(b.imageUrl);
  const before = await getMedia(req.params.id);
  const { after, renamed } = await updateWithRename(req.params.id, b);
  const strip = (m) => m && Object.fromEntries(Object.entries(m).filter(([k]) => !['image', 'subtitle'].includes(k)));
  res.locals.audit = {
    entityName: after.type === 'series' ? `${after.name} S${String(after.season).padStart(2, '0')}E${String(after.episode).padStart(2, '0')}` : after.name,
    before: { ...strip(before), image: before?.image ? '(imagem)' : null }, after: { ...strip(after), image: b.image || b.imageUrl ? '(nova imagem)' : (after.image ? '(imagem)' : null) },
    summary: [before && before.disk !== after.disk ? `disco ${before.disk} → ${after.disk}` : null, renamed ? `ficheiro ${renamed.from} → ${renamed.to}` : null].filter(Boolean).join(' · ') || null,
  };
  res.json({ ...toPublic(after), renamed });
}));

// edita todos os episódios de uma série de uma vez (nome, IMDb, poster, géneros…)
r.put('/admin/series/:name', asyncHandler(async (req, res) => {
  const b = { ...(req.body || {}) };
  const allowed = ['name', 'imdbid', 'imdbrating', 'year', 'plot', 'genre', 'disk', 'image', 'lang'];
  if (b.imageUrl) b.image = await imageUrlToDataUri(b.imageUrl);
  const patch = Object.fromEntries(Object.entries(b).filter(([k]) => allowed.includes(k)));
  const [rows] = await pool.query("SELECT id FROM media WHERE type = 'series' AND name = ?", [req.params.name]);
  if (!rows.length) throw new HttpError(404, 'Série não encontrada');
  for (const row of rows) await updateWithRename(row.id, patch);
  res.locals.audit = { entityName: req.params.name, summary: `${rows.length} episódio(s)`, before: {}, after: { ...patch, image: patch.image ? '(nova imagem)' : undefined } };
  res.json({ updated: rows.length });
}));

// apaga a série inteira (?file=1 apaga também os ficheiros de vídeo)
r.delete('/admin/series/:name', asyncHandler(async (req, res) => {
  const [rows] = await pool.query("SELECT * FROM media WHERE type = 'series' AND name = ?", [req.params.name]);
  if (!rows.length) throw new HttpError(404, 'Série não encontrada');
  for (const m of rows) {
    if (req.query.file === '1') await removeMediaFile(m);
    await deleteMedia(m.id);
  }
  res.json({ deleted: rows.length });
}));

async function removeMediaFile(m) {
  const f = resolveMediaFile(m);
  if (f) await fsp.unlink(f).catch(() => {});
}

const exists = (p) => fsp.access(p).then(() => true, () => false);

/**
 * Antes de copiar/mover para um disco: cria as pastas e escreve um ficheiro de teste.
 * Falhar aqui dá uma explicação útil em vez de N tarefas com "EPERM".
 */
async function assertWritableDisk(disk) {
  const root = S.disks[disk];
  const probe = path.join(root, `.moviesflix-teste-${process.pid}`);
  try {
    for (const sub of ['movies', 'series']) await fsp.mkdir(path.join(root, sub), { recursive: true });
    await fsp.writeFile(probe, 'ok');
    await fsp.unlink(probe);
  } catch (e) {
    await fsp.unlink(probe).catch(() => {});
    const why = {
      EPERM: 'o sistema de ficheiros do disco não deixa escrever (comum em discos NTFS/exFAT montados sem permissões, ou HFS+/APFS do Mac, que o Linux só lê)',
      EACCES: 'sem permissão na pasta (dono/permissões no servidor, ou disco FUSE montado sem allow_other)',
      EROFS: 'o disco está montado só de leitura',
      ENOSPC: 'o disco está cheio',
    }[e.code] || e.message;
    throw new HttpError(400, `Não é possível escrever no disco "${disk}" (${root}): ${why}. No servidor vê com: findmnt -T <pasta do disco>  (${e.code || 'erro'})`);
  }
}

r.get('/admin/series', asyncHandler(async (req, res) => {
  const list = await listSeries({ q: req.query.q, sort: req.query.sort, issue: req.query.issue, lang: req.query.lang });
  // quanto ocupa cada série (soma dos episódios)
  try {
    if (list.length) {
      const [eps] = await pool.query("SELECT id, name, disk, type, imdbid, season, episode, ext, file_path FROM media WHERE type = 'series' AND name IN (?)", [list.map((x) => x.name)]);
      const { sizes } = await sizesFor(eps);
      const tot = {};
      const missing = new Set();
      for (const e of eps) {
        if (!(e.id in sizes)) missing.add(e.name);
        tot[e.name] = (tot[e.name] || 0) + (sizes[e.id] || 0);
      }
      // série com episódios ainda por medir fica sem "size" (o painel volta a pedir)
      list.forEach((x) => { if (!missing.has(x.name)) x.size = tot[x.name] || null; });
    }
  } catch { /* sem tamanhos */ }
  res.json(list);
}));
r.get('/admin/series/:key', asyncHandler(async (req, res) => {
  const s = await getSeries(req.params.key);
  if (!s) throw new HttpError(404, 'Série não encontrada');
  // tamanho de cada episódio, de cada temporada e da série toda
  const all = s.seasons.flatMap((x) => x.episodes);
  const { sizes } = await sizesFor(all, 4000).catch(() => ({ sizes: {} }));
  let total = 0;
  for (const season of s.seasons) {
    season.size = 0;
    for (const e of season.episodes) { e.size = sizes[e.id] ?? null; season.size += e.size || 0; }
    total += season.size;
  }
  res.json({ ...s, size: total });
}));

// DELETE /admin/media/:id?file=1 → apaga também o ficheiro de vídeo do disco
r.delete('/admin/media/:id', asyncHandler(async (req, res) => {
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  if (req.query.file === '1') await removeMediaFile(m);
  await deleteMedia(m.id);
  res.locals.audit = { entityName: m.name, summary: `${req.query.file === '1' ? 'registo e ficheiro' : 'só o registo'} · ${resolveMediaFile(m) || ''}`, before: { name: m.name, type: m.type, disk: m.disk, imdbid: m.imdbid, season: m.season, episode: m.episode } };
  res.json({ ok: true });
}));

// língua pelo nome do ficheiro (ex.: Filme.por.srt, x.en.srt, "Português.srt")
const LANG_GUESS = [[/\b(por|pt-?pt|pt|portugu[eê]s)\b/i, 'por'], [/\b(pob|pt-?br|brazil|brasil)\b/i, 'pob'], [/\b(eng|en|english|ingl[eê]s)\b/i, 'eng'], [/\b(spa|es|spanish|espanhol)\b/i, 'spa'], [/\b(fre|fra|fr|french|franc[eê]s)\b/i, 'fre'], [/\b(ita|it|italian|italiano)\b/i, 'ita'], [/\b(ger|deu|de|german|alem[aã]o)\b/i, 'ger']];
function guessLang(name) {
  const n = String(name || '').replace(/\.[a-z0-9]+$/i, '');
  // pt-BR primeiro (senão "pt" ganhava)
  for (const [re, code] of [LANG_GUESS[1], LANG_GUESS[0], ...LANG_GUESS.slice(2)]) if (re.test(n.replace(/[._]/g, ' '))) return code;
  return null;
}

// legenda: multipart "file" (.srt/.vtt/.ass) → data:text/vtt;base64
r.post('/admin/media/:id/subtitle', upload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Ficheiro em falta');
  const subtitle = toVttDataUri(req.file.buffer, req.file.originalname);
  const lang = req.body?.lang || guessLang(req.file.originalname);
  // subtitle_src 'upload': escolhida por ti → a troca automática nunca lhe mexe
  res.json(toPublic(await updateMedia(req.params.id, { subtitle, subtitle_src: 'upload', ...(lang ? { subtitle_lang: lang } : {}) })));
}));

/* ---- legendas em várias línguas: a padrão (aparece ligada) + outras ---- */
r.get('/admin/media/:id/subtitles', asyncHandler(async (req, res) => res.json(await listTracks(req.params.id))));
// acrescentar uma língua: multipart "file" + lang (sem legenda nenhuma → fica a padrão)
r.post('/admin/media/:id/subtitles', upload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Ficheiro em falta');
  const lang = req.body?.lang || guessLang(req.file.originalname);
  const out = await addTrack(req.params.id, toVttDataUri(req.file.buffer, req.file.originalname), lang);
  res.locals.audit = { entityId: req.params.id, summary: `Legenda ${langName(lang || '') || ''} ${out.main ? '(padrão)' : '(outra língua)'}` };
  res.json(out);
}));
r.put('/admin/media/:id/subtitles/:sid', asyncHandler(async (req, res) => {
  res.json(req.params.sid === 'main' ? await setMainLang(req.params.id, req.body?.lang) : await setTrackLang(req.params.id, req.params.sid, req.body?.lang));
}));
r.post('/admin/media/:id/subtitles/:sid/default', asyncHandler(async (req, res) => res.json(await makeDefault(req.params.id, req.params.sid))));
r.delete('/admin/media/:id/subtitles/:sid', asyncHandler(async (req, res) => res.json(await removeTrack(req.params.id, req.params.sid))));
r.get('/admin/media/:id/subtitles/:sid.vtt', asyncHandler(async (req, res) => {
  const d = req.params.sid === 'main' ? (await getMedia(req.params.id))?.subtitle : await trackData(req.params.id, req.params.sid);
  if (!d) throw new HttpError(404, 'Sem legenda');
  res.type('text/vtt; charset=utf-8').send(Buffer.from(String(d).split(',')[1] || '', 'base64'));
}));

// legendas online para o editor
r.get('/admin/media/:id/opensubtitles', asyncHandler(async (req, res) => {
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  // ?lang=por → só essa língua (senão as línguas das Definições)
  const lang = /^[a-z]{3}$/.test(String(req.query.lang || '')) ? req.query.lang : null;
  const list = await searchSubtitles({ imdbid: m.imdbid, season: m.type === 'series' ? m.season : null, episode: m.type === 'series' ? m.episode : null, lang });
  res.json(list.map(({ link: _l, ...x }) => x));
}));

// guarda uma legenda do OpenSubtitles na base de dados (base64)
r.post('/admin/media/:id/opensubtitles/:subId', asyncHandler(async (req, res) => {
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  const lang = /^[a-z]{3}$/.test(String(req.body?.lang || req.query.lang || '')) ? (req.body?.lang || req.query.lang) : null;
  let list = await searchSubtitles({ imdbid: m.imdbid, season: m.type === 'series' ? m.season : null, episode: m.type === 'series' ? m.episode : null, lang });
  if (!list.some((x) => x.id === req.params.subId) && lang) list = await searchSubtitles({ imdbid: m.imdbid, season: m.type === 'series' ? m.season : null, episode: m.type === 'series' ? m.episode : null });
  const item = list.find((x) => x.id === req.params.subId);
  if (!item) throw new HttpError(404, 'Legenda não encontrada');
  const { dataUri } = await fetchSubtitle(item);
  // { shift, scale } opcionais: guarda já com a sincronização corrigida
  const shift = Number(req.body?.shift) || 0;
  const scale = readScale(req.body?.scale);
  const data = shift || scale !== 1 ? retimeVttDataUri(dataUri, shift, scale) : dataUri;
  // { as: 'extra' } → junta como outra língua; por omissão substitui a padrão
  if (req.body?.as === 'extra') {
    const out = await addTrack(m.id, data, item.lang);
    return res.json({ ok: true, language: item.language, shift, track: out });
  }
  const synced = shift || scale !== 1 ? { subtitle_sync: 'manual', subtitle_sync_info: `acertada antes de guardar (${shift > 0 ? '+' : ''}${shift} s${scale !== 1 ? ` · ×${scale.toFixed(4)}` : ''})` } : {};
  await updateMedia(m.id, { subtitle: data, subtitle_lang: item.lang || null, subtitle_src: `os:${item.id}`, ...synced });
  res.json({ ok: true, language: item.language, shift, scale });
}));

// procura legendas automaticamente para todos os títulos sem legenda (com IMDb)
const releaseTokensEq = (a, b) => {
  const x = releaseTokens(a), y = releaseTokens(b);
  let n = 0; for (const w of x) if (y.has(w)) n++;
  return n >= Math.max(2, Math.min(x.size, y.size) * 0.6);
};

// legendas online para os episódios de uma série (temporada ou toda): { lang, season?, overwrite }
// corre em segundo plano (Tarefas) e tenta o mesmo release em todos os episódios (tempos iguais)
r.post('/admin/series/:key/subtitles', asyncHandler(async (req, res) => {
  const s = await getSeries(req.params.key);
  if (!s) throw new HttpError(404, 'Série não encontrada');
  const lang = /^[a-z]{3}$/.test(String(req.body?.lang || '')) ? req.body.lang : S.subtitleLanguages[0] || 'por';
  const season = req.body?.season != null && req.body.season !== '' ? Number(req.body.season) : null;
  const overwrite = !!req.body?.overwrite;
  const eps = s.seasons.filter((x) => season == null || Number(x.season) === season).flatMap((x) => x.episodes)
    .filter((e) => overwrite || !e.has_subtitle);
  if (!eps.length) throw new HttpError(400, overwrite ? 'Não há episódios' : 'Todos os episódios já têm legenda');
  const imdbid = eps.find((e) => e.imdbid)?.imdbid || s.imdbid;
  if (!imdbid) throw new HttpError(400, 'A série não tem IMDb ID (preciso dele para procurar legendas)');
  const name = langName(lang);
  const label = `Legendas (${name}): ${s.name}${season != null ? ` T${season}` : ''} — ${eps.length} episódio(s)`;
  startSubsTask({
    label,
    run: async ({ progress, stopped, done }) => {
      let like = req.body?.like || null; // release de referência (o 1.º que se encontrar)
      let added = 0, same = 0;
      const missing = [];
      for (let i = 0; i < eps.length && !stopped(); i++) {
        const e = eps[i];
        progress((i / eps.length) * 100, `T${e.season}:E${e.episode}`);
        try {
          const best = await bestSubtitleFor({ imdbid, season: e.season, episode: e.episode, lang, like });
          if (!best) { missing.push(`T${e.season}E${e.episode}`); continue; }
          await updateMedia(e.id, { subtitle: best.dataUri, subtitle_lang: lang });
          if (like && releaseTokensEq(like, best.item.release || best.item.name)) same++;
          like ||= best.item.release || best.item.name;
          added++;
        } catch { missing.push(`T${e.season}E${e.episode}`); }
        await new Promise((r) => setTimeout(r, 400)); // sem martelar o OpenSubtitles
      }
      done(`${added} legenda(s) em ${name}${like ? ` · release ${String(like).slice(0, 60)} (${same + (added ? 1 : 0)}/${added} iguais)` : ''}${missing.length ? ` · sem legenda: ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''}` : ''}`);
    },
  });
  res.locals.audit = { entityId: req.params.key, entityName: s.name, summary: `Legendas ${name} automáticas (${eps.length} episódio(s)${season != null ? `, T${season}` : ''})` };
  res.status(202).json({ queued: eps.length, lang, language: name });
}));

r.post('/admin/subtitles/auto', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT id, imdbid, type, season, episode FROM media WHERE subtitle IS NULL AND imdbid IS NOT NULL LIMIT 200');
  let done = 0;
  const errors = [];
  for (const m of rows) {
    try {
      const best = await bestSubtitle({ imdbid: m.imdbid, season: m.type === 'series' ? m.season : null, episode: m.type === 'series' ? m.episode : null });
      if (best) { await updateMedia(m.id, { subtitle: best.dataUri, subtitle_lang: best.item?.lang || null }); done++; }
    } catch (e) { errors.push(e.message); if (errors.length > 5) break; }
  }
  res.json({ checked: rows.length, added: done, errors: [...new Set(errors)] });
}));

/**
 * Onda do som de um troço do vídeo (para a timeline de sincronização de legendas).
 * GET /admin/media/:id/waveform?from=120&dur=60&bins=600 → { from, dur, peaks: [0..1] }
 */
r.get('/admin/media/:id/waveform', asyncHandler(async (req, res) => {
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  const file = resolveMediaFile(m);
  if (!file || !(await exists(file))) throw new HttpError(404, 'O ficheiro de vídeo não existe');
  res.json(await waveform(file, waveParams(req.query)));
}));

// corrige a sincronização da legenda guardada (para toda a gente): { seconds } > 0 = mais tarde
// intro e créditos (séries): neste episódio, na temporada ou na série toda
// { intro_start, intro_end, credits_len, scope: 'episode' | 'season' | 'series' } — null apaga a marca
r.put('/admin/media/:id/markers', asyncHandler(async (req, res) => {
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Título não encontrado');
  const { where, ...out } = await saveMarkers(m, req.body);
  res.locals.audit = { entityId: m.id, entityName: m.name, summary: `Marcas de intro/créditos (${where}, ${out.updated} episódio(s))`, result: out };
  res.json(out);
}));

// deteção automática da intro e dos créditos (lib/detect.js): { scope: 'season' | 'series', force }
// corre na fila de Tarefas; as marcas feitas à mão só são substituídas com force
r.post('/admin/media/:id/markers/detect', asyncHandler(async (req, res) => {
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Título não encontrado');
  if (m.type !== 'series') throw new HttpError(400, 'A deteção automática é só para séries (compara os episódios entre si)');
  const scope = req.body?.scope === 'series' ? 'series' : 'season';
  const out = await queueDetect(m, { scope, force: !!req.body?.force });
  if (!out.jobs.length) throw new HttpError(409, 'Esta temporada já está na fila da deteção');
  res.locals.audit = { entityId: m.id, entityName: m.name, summary: `Deteção de intro/créditos (${scope === 'series' ? 'série toda' : `temporada ${m.season}`}, ${out.episodes} episódio(s)${req.body?.force ? ', substitui as marcas à mão' : ''})` };
  res.json(out);
}));

/* ---- faixas de áudio (ex.: série que veio com italiano em 1.º e inglês em 2.º) ---- */
async function mediaFile(id) {
  const m = await getMedia(id);
  if (!m) throw new HttpError(404, 'Título não encontrado');
  const file = resolveMediaFile(m);
  if (!file) throw new HttpError(400, 'Sem ficheiro');
  try { await fsp.access(file); } catch { throw new HttpError(404, 'O ficheiro não está no disco'); }
  return { m, file };
}

// fps e tamanho do vídeo (editor de legendas: avisar quando a legenda foi feita para outra velocidade)
r.get('/admin/media/:id/video-info', asyncHandler(async (req, res) => {
  const { file } = await mediaFile(req.params.id);
  const info = await probe(file);
  const v = info.video || {};
  const rate = (r) => { const [a, b] = String(r || '').split('/').map(Number); return a && b ? a / b : Number(a) || null; };
  const fps = rate(v.avg_frame_rate) || rate(v.r_frame_rate);
  res.json({ fps: fps ? Math.round(fps * 1000) / 1000 : null, width: v.width || null, height: v.height || null, duration: info.duration || null });
}));

r.get('/admin/media/:id/audio', asyncHandler(async (req, res) => {
  const { file } = await mediaFile(req.params.id);
  res.json(await audioTracks(file));
}));

r.get('/admin/media/:id/audio/:index/preview.mp3', asyncHandler(async (req, res) => {
  const { file } = await mediaFile(req.params.id);
  audioPreview(file, Number(req.params.index), Number(req.query.at) || 0, res, Number(req.query.dur) || 20);
}));

// { index, keepOthers, scope: episode|season|series } — na temporada/série procura a mesma língua em cada episódio
r.post('/admin/media/:id/audio', asyncHandler(async (req, res) => {
  const { m, file } = await mediaFile(req.params.id);
  const index = Number(req.body?.index);
  const keepOthers = req.body?.keepOthers !== false;
  // keep: faixas a manter (índices deste ficheiro); nos outros episódios usa as mesmas línguas
  const keepIdx = Array.isArray(req.body?.keep) ? req.body.keep.map(Number) : null;
  const scope = m.type === 'series' && ['season', 'series'].includes(req.body?.scope) ? req.body.scope : 'episode';
  const base = await audioTracks(file);
  const chosen = base.tracks.find((t) => t.index === index);
  if (!chosen) throw new HttpError(400, 'Essa faixa não existe');
  const lang = (chosen.language || '').toLowerCase();
  const keepLangs = keepIdx ? base.tracks.filter((t) => keepIdx.includes(t.index)).map((t) => (t.language || '').toLowerCase()) : null;
  const keepFor = (tracks, hitIdx) => (keepIdx ? tracks.filter((x) => x.index !== hitIdx && (keepLangs.includes((x.language || '').toLowerCase()) && x.language && x.language !== 'und')).map((x) => x.index) : null);
  const willDrop = (tracks, hitIdx) => (keepIdx ? tracks.length - 1 - keepFor(tracks, hitIdx).length : keepOthers ? 0 : tracks.length - 1);
  const label = (x) => (x.type === 'series' ? `${x.name} T${x.season}:E${x.episode}` : x.name);

  let targets = [{ m, file, index, keep: keepIdx ? keepIdx.filter((i) => i !== index) : null }];
  const skipped = [];
  if (scope !== 'episode') {
    const key = m.imdbid ? ['imdbid = ?', m.imdbid] : ['name = ?', m.name];
    const [eps] = await pool.query(`SELECT * FROM media WHERE type = 'series' AND ${key[0]}${scope === 'season' ? ' AND season <=> ?' : ''} ORDER BY season, episode`, scope === 'season' ? [key[1], m.season] : [key[1]]);
    targets = [];
    for (const e of eps) {
      const f = resolveMediaFile(e);
      try {
        await fsp.access(f);
        const t = e.id === m.id ? { tracks: base.tracks } : await audioTracks(f);
        // mesma língua; sem língua marcada → a mesma posição
        const hit = (lang && lang !== 'und' ? t.tracks.find((x) => (x.language || '').toLowerCase() === lang) : null) || (!lang || lang === 'und' ? t.tracks[chosen.n - 1] : null);
        if (!hit) skipped.push(`${label(e)}: sem ${chosen.languageName || lang}`);
        else if (hit.n === 1 && !willDrop(t.tracks, hit.index)) skipped.push(`${label(e)}: já está`);
        else targets.push({ m: e, file: f, index: hit.index, keep: e.id === m.id && keepIdx ? keepIdx.filter((i) => i !== hit.index) : keepFor(t.tracks, hit.index) });
      } catch { skipped.push(`${label(e)}: ficheiro em falta`); }
    }
  } else if (chosen.n === 1 && !willDrop(base.tracks, index)) {
    throw new HttpError(400, 'Não há nada para mudar: essa já é a faixa que toca e nenhuma é apagada');
  }
  for (const t of targets) {
    if (activeJobFor(t.m.id)) { skipped.push(`${label(t.m)}: já tem uma tarefa a correr`); continue; }
    startAudioJob({ file: t.file, index: t.index, keepOthers, keep: t.keep, label: `Áudio: ${label(t.m)}`, mediaId: t.m.id });
  }
  const queued = targets.length - skipped.filter((x) => x.endsWith('tarefa a correr')).length;
  res.locals.audit = { entityId: m.id, entityName: m.name, summary: `Áudio ${chosen.languageName || lang || `faixa ${chosen.n}`} em 1.º (${queued} ficheiro(s)${keepOthers ? '' : ', outras apagadas'})` };
  res.json({ queued, skipped });
}));

// início do vídeo (cortar publicidade): { start_at, scope } — guardado à parte da intro/créditos
r.put('/admin/media/:id/start', asyncHandler(async (req, res) => {
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Título não encontrado');
  const { where, ...out } = await saveStart(m, req.body);
  res.locals.audit = { entityId: m.id, entityName: m.name, summary: out.start_at ? `Início do vídeo em ${out.start_at} s (${where}, ${out.updated})` : `Sem corte no início (${where}, ${out.updated})`, result: out };
  res.json(out);
}));

// { seconds, scale? } — scale corrige a velocidade (ex.: 1.0427 = legenda de 25 fps num vídeo a 23,976)
const readScale = (v) => {
  if (v === undefined || v === null || v === '') return 1;
  const k = Number(v);
  if (!Number.isFinite(k) || k < 0.9 || k > 1.1) throw new HttpError(400, 'Velocidade inválida (0,9 a 1,1)');
  return k;
};
r.post('/admin/media/:id/subtitle/shift', asyncHandler(async (req, res) => {
  const seconds = Number(req.body?.seconds || 0);
  const scale = readScale(req.body?.scale);
  if (!Number.isFinite(seconds) || Math.abs(seconds) > 600 || (!seconds && scale === 1)) throw new HttpError(400, 'Indica os segundos a ajustar (ex.: 1.5 ou -0.8)');
  const [[row]] = await pool.query('SELECT subtitle FROM media WHERE id = ?', [req.params.id]);
  if (!row) throw new HttpError(404, 'Não encontrado');
  if (!row.subtitle) throw new HttpError(400, 'Este título não tem legenda guardada');
  const subtitle = retimeVttDataUri(row.subtitle, seconds, scale);
  if (!subtitle) throw new HttpError(400, 'Não foi possível ler a legenda guardada');
  const summary = `${seconds > 0 ? '+' : ''}${seconds} s${scale !== 1 ? ` · velocidade ×${scale.toFixed(4)}` : ''}`;
  await updateMedia(req.params.id, { subtitle, subtitle_sync: 'manual', subtitle_sync_info: `acertada à mão (${summary})` });
  res.locals.audit = { entityId: req.params.id, summary };
  res.json({ ok: true, seconds, scale });
}));

// acertar automaticamente (lib/subalign.js): { source: 'main' | id de outra língua | { online, lang }, apply }
// corre na fila das legendas; o resultado fica em job.result (GET /admin/jobs)
r.post('/admin/media/:id/subtitle/align', asyncHandler(async (req, res) => {
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  const src = req.body?.source;
  const source = src && typeof src === 'object' && src.online ? { online: String(src.online), lang: /^[a-z]{3}$/.test(String(src.lang || '')) ? src.lang : null } : src && src !== 'main' ? String(src) : 'main';
  if (source === 'main' && !m.subtitle) throw new HttpError(400, 'Este título não tem legenda guardada');
  const job = queueAlign(m, { source, apply: !!req.body?.apply });
  res.status(202).json({ job: job.id });
}));

// procurar no OpenSubtitles uma legenda que bata certo (hash do ficheiro primeiro) e trocar a padrão
// gasta downloads (limite diário em Definições → Legendas); o resultado fica em job.result
r.post('/admin/media/:id/subtitle/replace', asyncHandler(async (req, res) => {
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  if (!m.imdbid) throw new HttpError(400, 'Este título não tem IMDb ID (preciso dele para procurar legendas)');
  const b = await downloadBudget();
  if (!b.left) throw new HttpError(429, `Limite diário de downloads do OpenSubtitles atingido (${b.used}/${b.limit})`);
  const job = queueReplace(m);
  res.locals.audit = { entityId: m.id, entityName: m.name, summary: 'Procurar legenda que bata certo (OpenSubtitles)' };
  res.status(202).json({ job: job.id });
}));

// gerar a legenda com o Whisper (na língua falada, ou traduzida para inglês ou português) → 202 { job }; resultado em job.result
r.post('/admin/media/:id/subtitle/whisper', asyncHandler(async (req, res) => {
  if (!whisperOn()) throw new HttpError(400, 'O Whisper está desligado (Definições → Legendas)');
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  const task = ['transcribe', 'translate', 'pt'].includes(req.body?.task) ? req.body.task : undefined;
  const job = queueGenerate(m, { task });
  res.locals.audit = { entityId: m.id, entityName: m.name, summary: `Gerar legenda com o Whisper${task === 'translate' ? ' (inglês)' : task === 'pt' ? ' (português)' : ''}` };
  res.status(202).json({ job: job.id });
}));

// testar o contentor do Whisper (url = o que está escrito no painel, ainda por guardar)
r.get('/admin/whisper/test', asyncHandler(async (req, res) => {
  const url = String(req.query.url || '').trim().replace(/\/+$/, '') || undefined;
  if (url && !/^https?:\/\//i.test(url)) throw new HttpError(400, 'O URL tem de começar por http:// ou https://');
  res.json(await whisperHealth({ url, force: true }));
}));

// downloads do OpenSubtitles hoje (para o painel)
r.get('/admin/opensubtitles/usage', asyncHandler(async (req, res) => {
  const b = await downloadBudget();
  res.json({ used: b.used, limit: b.limit, left: Number.isFinite(b.left) ? b.left : null, autoLeft: Number.isFinite(b.autoLeft) ? b.autoLeft : null, blocked: !!b.blocked });
}));

// acertar as legendas padrão de vários títulos (ex.: uma temporada): { ids, name }
r.post('/admin/subtitles/align', asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 2000) : [];
  if (!ids.length) throw new HttpError(400, 'Escolhe os títulos');
  const [rows] = await pool.query(`SELECT id FROM media WHERE subtitle IS NOT NULL AND id IN (${ids.map(() => '?').join(',')})`, ids);
  if (!rows.length) throw new HttpError(400, 'Nenhum destes títulos tem legenda guardada');
  const job = queueAlignMany(rows.map((x) => x.id), { name: String(req.body?.name || 'vários títulos').slice(0, 80) });
  res.locals.audit = { summary: `Acertar legendas (${rows.length} título(s))` };
  res.status(202).json({ job: job.id, queued: rows.length });
}));

r.delete('/admin/media/:id/subtitle', asyncHandler(async (req, res) => {
  await removeTrack(req.params.id, 'main');
  res.json(toPublic(await getMedia(req.params.id)));
}));

// imagem: multipart "file" ou JSON { url }
r.post('/admin/media/:id/image', upload.single('file'), asyncHandler(async (req, res) => {
  let image;
  if (req.file) image = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
  else if (req.body?.url) image = await imageUrlToDataUri(req.body.url);
  else throw new HttpError(400, 'Envia um ficheiro ou um url');
  res.json(toPublic(await updateMedia(req.params.id, { image })));
}));

// atualiza rating/ano/poster a partir do IMDb
r.post('/admin/media/:id/refresh-imdb', asyncHandler(async (req, res) => {
  const m = await getMedia(req.params.id);
  if (!m) throw new HttpError(404, 'Não encontrado');
  const imdbid = req.body?.imdbid || m.imdbid;
  if (!imdbid) throw new HttpError(400, 'Sem imdbid');
  const t = await getTitle(imdbid);
  // só muda o que o IMDb devolveu (não apaga o que já existe)
  const patch = { imdbid };
  for (const k of ['imdbrating', 'year', 'plot', 'genre']) if (t[k] != null && t[k] !== '') patch[k] = t[k];
  if (t.poster && (req.body?.poster !== false)) patch.image = await imageUrlToDataUri(t.poster);
  const after = await updateMedia(m.id, patch);
  res.json({ ...toPublic(after), plot: after.plot, genre: after.genre });
}));


/* ---------------- apagar em lote ---------------- */

async function expandSelection({ ids = [], series = [] }) {
  const rows = [];
  if (ids.length) {
    const [r1] = await pool.query('SELECT id, name, type, season, episode, disk, imdbid, ext, year, file_path FROM media WHERE id IN (?)', [ids.slice(0, 2000)]);
    rows.push(...r1);
  }
  if (series.length) {
    const [r2] = await pool.query("SELECT id, name, type, season, episode, disk, imdbid, ext, year, file_path FROM media WHERE type = 'series' AND name IN (?) ORDER BY name, season, episode", [series.slice(0, 500)]);
    rows.push(...r2.filter((r) => !rows.some((x) => x.id === r.id)));
  }
  return rows;
}

// pré-visualização: o que vai ser apagado, com os caminhos e se o ficheiro existe
r.post('/admin/media/delete-preview', asyncHandler(async (req, res) => {
  const rows = await expandSelection(req.body || {});
  const items = await Promise.all(rows.map(async (m) => {
    const file = resolveMediaFile(m);
    const st = file ? await fsp.stat(file).catch(() => null) : null;
    return { id: m.id, name: m.name, type: m.type, season: m.season, episode: m.episode, disk: m.disk, imdbid: m.imdbid, year: m.year, path: file, exists: !!st, size: st?.size || 0 };
  }));
  res.json({
    items,
    total: items.length,
    files: items.filter((i) => i.exists).length,
    bytes: items.reduce((a, i) => a + i.size, 0),
  });
}));

// apaga os registos (e, se files=true, os ficheiros de vídeo)
r.post('/admin/media/delete', asyncHandler(async (req, res) => {
  const { files = false } = req.body || {};
  const rows = await expandSelection(req.body || {});
  if (!rows.length) throw new HttpError(400, 'Nada selecionado');
  let filesDeleted = 0;
  const errors = [];
  for (const m of rows) {
    if (files) {
      const f = resolveMediaFile(m);
      if (f) {
        try { await fsp.unlink(f); filesDeleted++; } catch (e) { if (e.code !== 'ENOENT') errors.push(`${path.basename(f)}: ${e.message}`); }
      }
    }
    await deleteMedia(m.id);
    await pool.query('DELETE FROM watch_progress WHERE media_id = ?', [m.id]).catch(() => {});
    await pool.query('DELETE FROM my_list WHERE item_key = ?', [`m:${m.id}`]).catch(() => {});
  }
  // séries que ficaram sem episódios saem também das listas
  const names = [...new Set(rows.filter((m) => m.type === 'series').map((m) => m.name))];
  for (const n of names) {
    const [[{ c }]] = await pool.query("SELECT COUNT(*) AS c FROM media WHERE type = 'series' AND name = ?", [n]);
    if (!Number(c)) await pool.query('DELETE FROM my_list WHERE item_key = ?', [`s:${n}`]).catch(() => {});
  }
  res.locals.audit = {
    summary: `${rows.length} registo(s)${files ? `, ${filesDeleted} ficheiro(s) apagados do disco` : ' (ficheiros mantidos)'}`,
    result: rows.map((m) => ({ id: m.id, name: m.name, season: m.season, episode: m.episode, path: resolveMediaFile(m) })),
  };
  res.json({ deleted: rows.length, filesDeleted, errors });
}));

/* ---------------- Torrents ---------------- */

r.get('/admin/torrents', asyncHandler(async (req, res) => {
  const torrents = await ut().getTorrents();
  // liga torrents já importados à biblioteca
  const hashes = torrents.map((t) => t.hash);
  const imported = new Map();
  if (hashes.length) {
    const [rows] = await pool.query('SELECT id, torrent_hash FROM media WHERE torrent_hash IN (?)', [hashes]).catch(() => [[]]);
    rows.forEach((row) => imported.set(row.torrent_hash, row.id));
  }
  const items = torrents.map((t) => ({ ...t, mediaId: imported.get(t.hash) || null, parsed: parseReleaseName(t.name) }));
  const summary = items.reduce((s, t) => {
    s.downloadSpeed += t.downloadSpeed;
    s.uploadSpeed += t.uploadSpeed;
    s.count[t.state] = (s.count[t.state] || 0) + 1;
    return s;
  }, { downloadSpeed: 0, uploadSpeed: 0, total: items.length, count: {} });
  res.json({ items, summary });
}));

r.get('/admin/torrents/labels', asyncHandler(async (req, res) => res.json(await ut().getLabels())));
r.get('/admin/torrents/settings', asyncHandler(async (req, res) => res.json(await ut().getSettings())));
r.get('/admin/torrents/dirs', asyncHandler(async (req, res) => res.json(await ut().getDownloadDirs().catch(() => []))));

r.get('/admin/torrents/:hash', asyncHandler(async (req, res) => {
  const t = await ut().getTorrent(req.params.hash, { withFiles: true });
  if (!t) throw new HttpError(404, 'Torrent não encontrado');
  const props = await ut().getProperties(t.hash).catch(() => null);
  t.files = t.files.map((f) => ({ ...f, ...parseEpisode(f.name) }));
  const videos = t.files.filter((f) => f.isVideo);
  const looksLikeSeries = videos.filter((f) => f.episode != null).length >= 1 && (videos.length > 1 || /S\d{1,2}E\d{1,3}|season|temporada|complete/i.test(t.name));
  const [metaRows] = await pool.query('SELECT * FROM torrent_meta WHERE hash = ?', [t.hash]).catch(() => [[]]);
  const meta = metaRows[0] || null;
  const parsed = parseReleaseName(t.name);
  const suggestedType = meta?.type || (looksLikeSeries ? 'series' : 'movies');
  // episódios desta série que já estão na biblioteca (para "Só os que me faltam")
  let library = [];
  if (suggestedType === 'series') {
    const [have] = meta?.imdbid
      ? await pool.query("SELECT season, episode FROM media WHERE type = 'series' AND imdbid = ?", [meta.imdbid]).catch(() => [[]])
      : parsed.title ? await pool.query("SELECT season, episode FROM media WHERE type = 'series' AND name = ?", [parsed.title]).catch(() => [[]]) : [[]];
    library = have.filter((x) => x.episode != null).map((x) => `${Number(x.season) || 0}x${Number(x.episode)}`);
  }
  res.json({ ...t, props, meta, parsed, suggestedType, library });
}));

// { url: "magnet:?..." | "https://...torrent", label?, dirId?, subPath? }
r.post('/admin/torrents/add-url', asyncHandler(async (req, res) => {
  const { url, label, dirId, subPath } = req.body || {};
  if (!url) throw new HttpError(400, 'url em falta');
  // vários links: um por linha ou separados por espaço antes de "magnet:"/"http"
  const urls = String(url).split(/\r?\n|\s+(?=magnet:|https?:)/i).map((s) => s.trim()).filter(Boolean);
  const results = [];
  for (const u of urls) {
    const r1 = await ut().addLink(u, { dirId, subPath });
    if (label && r1.hash) {
      await new Promise((ok) => setTimeout(ok, 800));
      await ut().setProperties(r1.hash, { label }).catch(() => {});
    }
    results.push(r1);
  }
  res.status(201).json({ added: results.length, results });
}));

// multipart "files" (um ou vários .torrent)
r.post('/admin/torrents/add-file', upload.array('files', 20), asyncHandler(async (req, res) => {
  if (!req.files?.length) throw new HttpError(400, 'Nenhum ficheiro .torrent');
  for (const f of req.files) await ut().addFile(f.buffer, f.originalname, { dirId: req.body.dirId, subPath: req.body.subPath });
  res.status(201).json({ added: req.files.length });
}));

// o uTorrent perdeu o .torrent → volta a pô-lo (mesma pasta, verifica o que já está descarregado)
const LOST_TORRENT = /can.?t open \.?torrent|torrent file|no such file/i;
async function readdTorrent(hash) {
  const [[src]] = await pool.query('SELECT kind, data FROM torrent_sources WHERE hash = ?', [String(hash).toUpperCase()]);
  return ut().readd(hash, src || null);
}
async function smartResume(hashes) {
  const list = [].concat(hashes);
  const all = await ut().getTorrents().catch(() => []);
  for (const h of list) {
    const t = all.find((x) => String(x.hash).toUpperCase() === String(h).toUpperCase());
    if (t && t.state === 'error' && LOST_TORRENT.test(t.status || '')) await readdTorrent(h);
    else await ut().resume(h);
  }
}

const ACTIONS = {
  readd: (h) => Promise.all([].concat(h).map(readdTorrent)),
  start: (h) => ut().start(h),
  stop: (h) => ut().stop(h),
  pause: (h) => ut().pause(h),
  unpause: (h) => ut().unpause(h),
  forcestart: (h) => ut().forceStart(h),
  recheck: (h) => ut().recheck(h),
  resume: (h) => smartResume(h),
};

// { action, hashes: [] }
r.post('/admin/torrents/bulk', asyncHandler(async (req, res) => {
  const { action, hashes, data } = req.body || {};
  if (!Array.isArray(hashes) || !hashes.length) throw new HttpError(400, 'hashes em falta');
  if (action === 'remove') await ut().remove(hashes, { data: !!data });
  else if (ACTIONS[action]) await ACTIONS[action](hashes);
  else throw new HttpError(400, 'Ação inválida');
  res.json({ ok: true });
}));

r.post('/admin/torrents/:hash/:action(start|stop|pause|unpause|forcestart|recheck|resume|readd)', asyncHandler(async (req, res) => {
  const fn = ACTIONS[req.params.action];
  await fn(req.params.hash);
  res.json({ ok: true });
}));

// { files: [índices], priority: 0 (não descarregar) | 1 baixa | 2 normal | 3 alta } — ou { set: { índice: prioridade } }
r.put('/admin/torrents/:hash/files/priority', asyncHandler(async (req, res) => {
  const { files, priority, set } = req.body || {};
  const groups = {};
  if (set && typeof set === 'object') for (const [i, p] of Object.entries(set)) (groups[Number(p)] ||= []).push(Number(i));
  else if (Array.isArray(files)) groups[Number(priority)] = files.map(Number);
  for (const [p, idx] of Object.entries(groups)) {
    if (![0, 1, 2, 3].includes(Number(p))) throw new HttpError(400, 'Prioridade inválida');
    if (idx.length) await ut().setFilePriority(req.params.hash, idx, Number(p));
  }
  const skipped = (groups[0] || []).length;
  res.locals.audit = { summary: `${skipped} ficheiro(s) a não descarregar · ${Object.entries(groups).filter(([p]) => p !== '0').reduce((a, [, v]) => a + v.length, 0)} a descarregar` };
  res.json({ ok: true });
}));

r.put('/admin/torrents/:hash/label', asyncHandler(async (req, res) => {
  await ut().setProperties(req.params.hash, { label: req.body?.label || '' });
  res.json({ ok: true });
}));

// DELETE /admin/torrents/:hash?data=1
r.delete('/admin/torrents/:hash', asyncHandler(async (req, res) => {
  await ut().remove(req.params.hash, { data: req.query.data === '1' || req.query.data === 'true' });
  res.json({ ok: true });
}));

/**
 * Importa ficheiros do torrent para a biblioteca.
 *
 * Filme:  { type:'movies', fileIndex, subtitleFileIndex?, name, disk, imdbid?, year?, imdbrating?, imageUrl?|image?, mode }
 * Série:  { type:'series', name, disk, imdbid?, year?, imdbrating?, imageUrl?|image?, mode,
 *           episodes: [{ fileIndex, season, episode, subtitleFileIndex? }, ...] }
 * mode: 'hardlink' (por defeito, mantém o seed) | 'copy' | 'move' | 'none' (usa o ficheiro onde está; tem de estar dentro do disco)
 */
r.post('/admin/torrents/:hash/import', asyncHandler(async (req, res) => {
  const b = req.body || {};
  const t = await ut().getTorrent(req.params.hash, { withFiles: true });
  if (!t) throw new HttpError(404, 'Torrent não encontrado');

  const type = b.type === 'series' ? 'series' : 'movies';
  const disk = b.disk || S.defaultDisk;
  const root = S.disks[disk];
  if (!root) throw new HttpError(400, `Disco "${disk}" não está configurado`);
  if (!(await exists(root))) throw new HttpError(400, `A pasta do disco "${disk}" (${root}) não existe no contentor — verifica os volumes em Discos`);
  const name = safeFileName(b.name || parseReleaseName(t.name).title);
  if (!name) throw new HttpError(400, 'Nome em falta');
  // os ficheiros chamam-se {imdbid}.mp4 / {imdbid}_s01_e01.mp4 → IMDb ID obrigatório
  const imdbid = String(b.imdbid || '').trim();
  if (!/^tt\d{5,}$/.test(imdbid)) throw new HttpError(400, 'IMDb ID obrigatório (ex.: tt8310486) — o ficheiro é guardado como <imdbid>.mp4');
  let mode = b.mode || S.defaultImportMode || 'hardlink';
  if (mode === 'none') mode = 'hardlink'; // o ficheiro tem de ficar com o nome normalizado

  // lista de itens a importar
  let items;
  if (type === 'series') {
    items = Array.isArray(b.episodes) && b.episodes.length
      ? b.episodes
      : t.files.filter((f) => f.isVideo).map((f) => ({ fileIndex: f.index, ...parseEpisode(f.name) })).filter((e) => e.episode != null);
    if (!items.length) throw new HttpError(400, 'Nenhum episódio selecionado/detetado');
  } else {
    const idx = b.fileIndex ?? [...t.files].filter((f) => f.isVideo).sort((a, z) => z.size - a.size)[0]?.index;
    items = [{ fileIndex: idx, subtitleFileIndex: b.subtitleFileIndex }];
  }

  // imagem descarregada uma única vez (partilhada pelos episódios)
  let image = b.image || null;
  if (!image && b.imageUrl) image = await imageUrlToDataUri(b.imageUrl).catch(() => null);

  const created = [];
  const jobs = [];
  const errors = [];
  const wantConvert = !!b.convert; // switch "pôr na fila de conversão" (desligado por omissão)
  let hint; // explicação do caminho (calculada uma vez)
  for (const it of items) {
    let mediaReady = null;
    let fileJob = null;
    const file = t.files[it.fileIndex];
    const label = type === 'series' ? `S${String(it.season).padStart(2, '0')}E${String(it.episode).padStart(2, '0')}` : name;
    try {
      if (!file) throw new Error('ficheiro inválido');
      if (file.progress < 100) throw new Error('ainda não terminou de descarregar');
      if (type === 'series' && (it.season == null || it.episode == null)) throw new Error('temporada/episódio em falta');
      const src = await locateTorrentFile(t, file);
      if (!src) throw new Error(`a API não encontra ${path.join(mapTorrentPath(t.path), file.name)} — ${hint ??= await torrentPathHint(t)}`);

      // fica com a extensão original (.mkv, .avi…); a conversão para MP4 faz-se depois na Biblioteca
      const ext = String(file.ext || path.extname(file.name) || '.mp4').replace(/^\./, '').toLowerCase() || 'mp4';
      const season = type === 'series' ? Number(it.season) : null;
      const episode = type === 'series' ? Number(it.episode) : null;
      const dest = path.join(root, libraryRelPath({ type, name, ext, season, episode, imdbid }));
      if (await exists(dest)) throw new Error(`já existe ${path.basename(dest)} no disco "${disk}"`);
      const [dup] = await pool.query('SELECT id FROM media WHERE imdbid = ? AND type = ? AND (season <=> ?) AND (episode <=> ?)', [imdbid, type, season, episode]);
      if (dup.length) throw new Error('já está na biblioteca');

      const filePath = null;
      // os ficheiros do torrent nunca são alterados: ligação/cópia para a biblioteca.
      // Só se for pedido (switch "pôr na fila de conversão") é que, depois da cópia, o ficheiro da biblioteca entra na fila.
      const mediaP = new Promise((r2) => { mediaReady = r2; });
      fileJob = startFileJob({
        src, dest, mode, label: `${path.basename(dest)} → ${disk}`,
        onDone: async () => {
          const mid = await mediaP;
          // vê logo se toca no browser (ex.: MP4 com áudio AC3 → aviso "sem som" na Biblioteca)
          if (mid) await analyzeMedia(await getMedia(mid)).catch(() => {});
          if (!mid || ext === 'mp4') return;
          const fresh = await getMedia(mid);
          if (!fresh) return;
          // a conversão já tira a legenda embutida; sem conversão, vai para a fila das legendas (uma de cada vez)
          if (wantConvert && (await startLibraryConvert(fresh).then(() => true).catch(() => false))) return;
          if (!fresh.subtitle && S.ffmpeg?.extractSubs !== false) queueEmbeddedSub(fresh, dest);
        },
      });
      jobs.push(fileJob);

      let subtitle = null;
      let subtitleLang = null;
      const subIdx = it.subtitleFileIndex ?? (type === 'series' ? matchSubtitle(t.files, season, episode) : null);
      if (subIdx !== null && subIdx !== undefined && subIdx !== '') {
        const sf = t.files[subIdx];
        const subSrc = sf && (await locateTorrentFile(t, sf));
        if (subSrc) { subtitle = toVttDataUri(await fsp.readFile(subSrc), sf.name); subtitleLang = guessLang(sf.name); }
      }

      // hash do ficheiro original (lê só 128 KB): encontra a legenda feita para este release,
      // mesmo depois de o ficheiro ser convertido para MP4
      const osh = await movieHash(src).catch(() => null);
      const sourceName = path.basename(file.name || '').slice(0, 250) || t.name;

      // sem legenda no torrent → tenta o OpenSubtitles (se ligado nas definições): por hash primeiro
      let subtitleSrc = null;
      if (!subtitle && S.subtitleAuto) {
        const best = await bestSubtitle({ imdbid, season, episode, hash: osh?.hash, size: osh?.size, release: sourceName }).catch(() => null);
        subtitle = best?.dataUri || null;
        subtitleLang = best?.item?.lang || null;
        if (best) subtitleSrc = `os:${best.item.id}`;
      }

      const media = await createMedia({
        name, ext, type, disk, season, episode,
        imdbid,
        imdbrating: b.imdbrating || null,
        plot: b.plot || null,
        genre: b.genre || null,
        year: b.year || parseReleaseName(t.name).year || null,
        image, subtitle, subtitle_lang: subtitleLang,
        file_path: filePath,
        torrent_hash: t.hash,
        os_hash: osh?.hash || null, os_size: osh?.size || null, source_name: sourceName, subtitle_src: subtitleSrc,
      });
      fileJob.mediaId = media.id; // a Biblioteca mostra "na fila de cópia / a copiar"
      mediaReady(media.id);
      created.push(toPublic(media));
    } catch (e) {
      mediaReady?.(null);
      if (fileJob && fileJob.state === 'queued') cancelJob(fileJob.id); // não chegou a entrar na biblioteca → não copia
      errors.push({ item: label, error: e.message });
    }
  }

  res.locals.audit = { entityName: t.name, summary: `${created.length} criado(s) como "${name}" (${type}) no disco ${disk}${errors.length ? ` · ${errors.length} erro(s)` : ''}`, result: { created: created.map((m) => m.id), errors } };
  if (!created.length) throw new HttpError(400, errors.map((e) => `${e.item}: ${e.error}`).join(' · '));
  res.status(201).json({ created: created.length, media: created.map(({ image: _i, subtitle: _s, ...m }) => m), jobs, errors });
}));

function matchSubtitle(files, season, episode) {
  const sub = files.find((f) => {
    if (!f.isSubtitle) return false;
    const p = parseEpisode(f.name);
    return p.season === season && p.episode === episode;
  });
  return sub ? sub.index : null;
}


/* ---------------- Dashboard ---------------- */

r.get('/admin/dashboard', asyncHandler(async (req, res) => {
  const [[counts]] = await pool.query(`
    SELECT
      SUM(type = 'movies') AS movies,
      COUNT(DISTINCT CASE WHEN type = 'series' THEN name END) AS series,
      SUM(type = 'series') AS episodes,
      COALESCE(SUM(hits), 0) AS hits,
      SUM(image IS NULL) AS no_image,
      SUM(subtitle IS NULL) AS no_subtitle,
      SUM(imdbid IS NULL) AS no_imdb
    FROM media`);
  const [[{ users }]] = await pool.query('SELECT COUNT(*) AS users FROM users');
  const [[{ pending }]] = await pool.query("SELECT COUNT(*) AS pending FROM requests WHERE status = 'pending'");
  const [top] = await pool.query(`
    SELECT IF(type = 'series', CONCAT('s:', name), CONCAT('m:', id)) AS k, MIN(id) AS id, name, type,
           SUM(hits) AS hits, MAX(image IS NOT NULL) AS has_image,
           SUBSTRING_INDEX(GROUP_CONCAT(CASE WHEN image IS NOT NULL THEN id END), ',', 1) AS image_id
      FROM media GROUP BY k, name, type HAVING hits > 0 ORDER BY hits DESC LIMIT 8`);
  const [recent] = await pool.query(`
    SELECT id, name, type, season, episode, year, creation_date, image IS NOT NULL AS has_image
      FROM media ORDER BY creation_date DESC LIMIT 8`);
  const [activity] = await pool.query(`
    SELECT w.updated_at, w.position, w.duration, u.username, u.display_name, u.color, pf.name AS profile,
           m.id AS media_id, m.name, m.type, m.season, m.episode
      FROM watch_progress w LEFT JOIN profiles pf ON pf.id = w.user_id
      JOIN users u ON u.id = COALESCE(pf.user_id, w.user_id) JOIN media m ON m.id = w.media_id
     ORDER BY w.updated_at DESC LIMIT 10`);
  const disks = await Promise.all(Object.entries(S.disks).map(async ([name, root]) => {
    try {
      const st = await fsp.statfs(root);
      return { name, root, online: true, total: st.blocks * st.bsize, free: st.bavail * st.bsize };
    } catch {
      return { name, root, online: false };
    }
  }));
  let torrents = null;
  try {
    const list = await ut().getTorrents();
    torrents = {
      online: true,
      total: list.length,
      downloading: list.filter((t) => t.state === 'downloading').length,
      seeding: list.filter((t) => t.state === 'seeding').length,
      error: list.filter((t) => t.state === 'error').length,
      ready: list.filter((t) => t.progress >= 100).length,
      downloadSpeed: list.reduce((a, t) => a + t.downloadSpeed, 0),
      uploadSpeed: list.reduce((a, t) => a + t.uploadSpeed, 0),
    };
  } catch (e) {
    torrents = { online: false, error: e.message };
  }
  const num = (v) => Number(v) || 0;
  const network = await networkCounts();
  res.json({
    diskHealth: diskHealth(),
    network,
    counts: {
      movies: num(counts.movies), series: num(counts.series), episodes: num(counts.episodes), hits: num(counts.hits),
      noImage: num(counts.no_image), noSubtitle: num(counts.no_subtitle), noImdb: num(counts.no_imdb),
      users: num(users), pendingRequests: num(pending),
    },
    top: top.map((t) => ({ ...t, hits: Number(t.hits), has_image: !!t.has_image })),
    recent: recent.map((x) => ({ ...x, has_image: !!x.has_image })),
    activity,
    disks,
    torrents,
    omdb: !!S.omdbKey,
  });
}));

/* ---------------- Utilizadores ---------------- */

r.get('/admin/users', asyncHandler(async (req, res) => res.json(await listUsers())));

r.post('/admin/users', asyncHandler(async (req, res) => {
  res.status(201).json(publicUser(await createUser(req.body || {})));
}));

r.put('/admin/users/:id', asyncHandler(async (req, res) => {
  res.json(publicUser(await updateUser(req.params.id, req.body || {}, req.user.sub)));
}));

r.delete('/admin/users/:id', asyncHandler(async (req, res) => {
  await deleteUser(req.params.id, req.user.sub);
  res.json({ ok: true });
}));

/* ---------------- Pedidos ---------------- */

r.get('/admin/requests', asyncHandler(async (req, res) => {
  const { status } = req.query;
  const [rows] = await pool.query(
    `SELECT rq.*, u.username, u.display_name, u.color,
            (SELECT COUNT(*) FROM media m WHERE m.imdbid = rq.imdbid AND rq.imdbid IS NOT NULL) AS in_library
       FROM requests rq LEFT JOIN users u ON u.id = rq.user_id
      ${status ? 'WHERE rq.status = ?' : ''}
      ORDER BY FIELD(rq.status, 'pending', 'approved', 'done', 'rejected'), rq.created_at DESC`,
    status ? [status] : []
  );
  const net = await networkAvailability(rows.map((x) => x.imdbid)).catch(() => ({}));
  res.json(rows.map((x) => ({ ...x, in_library: Number(x.in_library) > 0, in_network: (net[x.imdbid] || []).map((n) => n.server) })));
}));

r.put('/admin/requests/:id', asyncHandler(async (req, res) => {
  const { status, admin_note } = req.body || {};
  if (status && !['pending', 'approved', 'done', 'rejected'].includes(status)) throw new HttpError(400, 'Estado inválido');
  const [[old]] = await pool.query('SELECT title, status, admin_note FROM requests WHERE id = ?', [req.params.id]);
  res.locals.audit = { entityName: old?.title, before: old ? { status: old.status, admin_note: old.admin_note } : null, after: { status: status || old?.status, admin_note: admin_note ?? old?.admin_note } };
  await pool.query(
    'UPDATE requests SET status = COALESCE(?, status), admin_note = COALESCE(?, admin_note) WHERE id = ?',
    [status || null, admin_note ?? null, req.params.id]
  );
  res.json({ ok: true });
}));

r.delete('/admin/requests/:id', asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM requests WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

/* ---------------- Definições ---------------- */

r.get('/admin/settings', (req, res) => res.json({ ...publicSettings(), _jackett_auto_key: !!jackettAutoKey() }));

r.put('/admin/settings', asyncHandler(async (req, res) => {
  const body = { ...(req.body || {}) };
  if (body.disks !== undefined) {
    const d = typeof body.disks === 'string' ? JSON.parse(body.disks || '{}') : body.disks;
    for (const [k, v] of Object.entries(d)) {
      if (!/^[a-z0-9_-]{1,50}$/i.test(k)) throw new HttpError(400, `Nome de disco inválido: "${k}"`);
      if (!String(v).startsWith('/')) throw new HttpError(400, `O caminho do disco "${k}" tem de ser absoluto (ex.: /media/${k})`);
    }
    body.disks = d;
  }
  const before = publicSettings();
  const after = await saveSettings(body);
  if (before.whisper_enabled && !after.whisper_enabled) {
    const n = stopWhisperJobs();
    if (n) console.log(`[whisper] desligado nas Definições: ${n} tarefa(s) parada(s)`);
  }
  pumpFiles();
  pumpConvert(); // mais conversões em simultâneo → arranca já as que estão na fila
  res.locals.audit = { before, after };
  res.json(after);
}));

// testa uma ligação ao uTorrent antes de gravar
// testa a chave do TMDB (a escrita no formulário, ou a gravada)
r.post('/admin/settings/test-tmdb', asyncHandler(async (req, res) => {
  const k = String(req.body?.key || '').trim();
  res.json(await testTmdb(k && k !== SECRET_MASK ? k : S.tmdb?.key));
}));

// quadro de ligações (Definições): MySQL, Redis, uTorrent, Jackett, Whisper — testados ao mesmo tempo
r.get('/admin/connections', asyncHandler(async (req, res) => {
  res.json(await connectionsStatus());
}));

r.post('/admin/settings/test-utorrent', asyncHandler(async (req, res) => {
  const b = req.body || {};
  const opts = {};
  if (b.utorrent_host) opts.host = b.utorrent_host;
  if (b.utorrent_port) opts.port = b.utorrent_port;
  if (b.utorrent_user !== undefined) opts.user = b.utorrent_user;
  if (b.utorrent_pass && b.utorrent_pass !== '••••••••') opts.pass = b.utorrent_pass;
  if (b.utorrent_ssl !== undefined) opts.ssl = !!b.utorrent_ssl;
  try {
    res.json({ ok: true, build: await testUTorrent(opts) });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
}));


/* ---------------- Procurar torrents (fontes configuráveis) ---------------- */

async function libraryImdbSet(ids) {
  const list = ids.filter(Boolean);
  if (!list.length) return new Set();
  const [rows] = await pool.query('SELECT DISTINCT imdbid FROM media WHERE imdbid IN (?)', [list]);
  return new Set(rows.map((r) => r.imdbid));
}

// filmes: API compatível com YTS  → GET /admin/discover/movies?q=&page=&quality=&sort=&genre=
r.get('/admin/discover/movies', asyncHandler(async (req, res) => {
  const { q, page, quality, sort, genre, minRating } = req.query;
  const result = await ytsSearch({ q, page, quality, sort, genre, minRating });
  const have = await libraryImdbSet(result.items.map((m) => m.imdbid));
  let torrents = [];
  try { torrents = await ut().getTorrents(); } catch { /* uTorrent offline */ }
  const hashes = new Set(torrents.map((t) => t.hash));
  result.items = result.items.map((m) => ({
    ...m,
    inLibrary: !!(m.imdbid && have.has(m.imdbid)),
    torrents: m.torrents.map((t) => ({ ...t, inClient: hashes.has(String(t.hash).toUpperCase()) })),
  }));
  res.json(result);
}));

// séries (ou tudo): indexador Torznab → GET /admin/discover/torznab?q=&type=series&season=&episode=
r.get('/admin/discover/torznab', asyncHandler(async (req, res) => {
  const { q, type = 'series', season, episode } = req.query;
  if (!q) throw new HttpError(400, 'Escreve o que procurar');
  const items = await torznabSearch({ q, type, season: season ? Number(season) : undefined, episode: episode ? Number(episode) : undefined });
  let hashes = new Set();
  try { hashes = new Set((await ut().getTorrents()).map((t) => t.hash)); } catch { /* offline */ }
  res.json(items.map((x) => ({ ...x, inClient: !!(x.hash && hashes.has(x.hash)) })));
}));


/**
 * Procurar (painel): 1) pesquisa só no IMDb  2) torrents de um título a pedido (botão em cada resultado)
 *   GET /admin/discover/search?q=&type=all|movies|series            → títulos do IMDb (cache 5 min)
 *   GET /admin/discover/torrents?imdbid=&title=&year=&type=&season=&episode=[&fresh=1] → torrents (cache 5 min)
 *   GET /admin/discover/trending?type=movies|series                 → top 10 do IMDb (cache 1 dia)
 */
const DISCOVER_TTL = 5 * 60;
const TRENDING_TTL = 24 * 3600;

/** o que já existe na biblioteca, na rede e nos pedidos para estes títulos */
async function annotateTitles(titles) {
  const ids = titles.map((t) => t.imdbid).filter(Boolean);
  const have = new Set();
  const reqs = {};
  const localInfo = {};
  let network = {};
  if (ids.length) {
    const [rows] = await pool.query('SELECT imdbid, type, season, episode FROM media WHERE imdbid IN (?)', [ids]);
    for (const x of rows) {
      have.add(x.imdbid);
      const li = (localInfo[x.imdbid] ||= { type: x.type, count: 0, seasons: {} });
      li.count++;
      if (x.type === 'series') (li.seasons[x.season ?? 0] ||= []).push(x.episode);
    }
    Object.values(localInfo).forEach((li) => Object.values(li.seasons).forEach((l) => l.sort((a, b) => a - b)));
    network = await networkAvailability(ids).catch(() => ({}));
    const [rq] = await pool.query('SELECT id, imdbid, status FROM requests WHERE imdbid IN (?)', [ids]);
    rq.forEach((x) => { reqs[x.imdbid] = { id: x.id, status: x.status }; });
  }
  return titles.map((t) => ({
    ...t,
    inLibrary: have.has(t.imdbid),
    library: localInfo[t.imdbid] || null,
    network: network[t.imdbid] || [],
    request: reqs[t.imdbid] || null,
  }));
}

r.get('/admin/discover/search', asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) throw new HttpError(400, 'Escreve o que procurar');
  const type = ['movies', 'series'].includes(req.query.type) ? req.query.type : undefined;
  const titles = await cached(`discover:imdb:${type || 'all'}:${q.toLowerCase()}`, DISCOVER_TTL,
    async () => (await searchTitles(q, { type })).filter((t) => t.type === 'movies' || t.type === 'series').slice(0, 12));
  const results = await annotateTitles(titles);
  res.locals.audit = { summary: `"${q}"${type ? ` (${type})` : ''} → ${results.length} título(s) no IMDb` };
  // guarda nas últimas pesquisas (não repete a mesma pesquisa seguida)
  pool.query('INSERT INTO discover_searches (q, type, results, user_id, created_at) VALUES (?, ?, ?, ?, ?)', [q.slice(0, 200), type || null, results.length, req.user?.sub || null, new Date()])
    .then(() => pool.query('DELETE FROM discover_searches WHERE created_at < ?', [new Date(Date.now() - 180 * 864e5)]))
    .catch(() => {});
  res.json({ results, sources: { yts: ytsConfigured(), torznab: torznabConfigured() } });
}));

// últimas 10 pesquisas (mais recente primeiro; a mesma pesquisa só aparece uma vez)
r.get('/admin/discover/recent', asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT s.q, s.type, s.results, s.created_at FROM discover_searches s
     JOIN (SELECT LOWER(q) AS lq, COALESCE(type, '') AS t, MAX(id) AS id FROM discover_searches GROUP BY LOWER(q), COALESCE(type, '')) x ON x.id = s.id
     ORDER BY s.id DESC LIMIT 10`
  );
  res.json(rows);
}));

r.delete('/admin/discover/recent', asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM discover_searches');
  res.json({ ok: true });
}));

r.get('/admin/discover/torrents', asyncHandler(async (req, res) => {
  const imdbid = String(req.query.imdbid || '').trim();
  const title = String(req.query.title || '').trim();
  if (!imdbid && !title) throw new HttpError(400, 'Título em falta');
  const type = req.query.type === 'series' ? 'series' : 'movies';
  const year = req.query.year ? Number(req.query.year) : undefined;
  const season = req.query.season ? Number(req.query.season) : undefined;
  const episode = req.query.episode ? Number(req.query.episode) : undefined;
  const key = `discover:torrents:${[imdbid, title.toLowerCase(), year, type, season, episode, S.ytsApiUrl, S.torznabUrl].join('|')}`;
  const fresh = req.query.fresh === '1';
  const find = async () => {
    const found = await torrentsForTitle({ imdbid, title, year, type, season, episode }, { fresh: true });
    return { ...found, at: new Date().toISOString() };
  };
  let found;
  if (fresh) {
    found = await find();
    if (!found.errors.length) await cacheSet(key, found, DISCOVER_TTL);
  } else {
    found = await cacheGet(key);
    if (!found) {
      found = await find();
      // erros (fonte em baixo) não ficam guardados — a próxima tentativa volta a perguntar
      if (!found.errors.length) await cacheSet(key, found, DISCOVER_TTL);
    }
  }
  let hashes = new Set();
  try { hashes = new Set((await ut().getTorrents()).map((t) => t.hash)); } catch { /* uTorrent offline */ }
  res.locals.audit = { summary: `torrents de ${title || imdbid}${season ? ` T${season}` : ''}${episode ? `E${episode}` : ''} → ${found.torrents.length}` };
  res.json({
    meta: found.meta || null,
    torrents: found.torrents.map((x) => ({ ...x, inClient: !!(x.hash && hashes.has(x.hash)) })),
    errors: [...new Set(found.errors)],
    checkedAt: found.at || null,
    sources: { yts: ytsConfigured(), torznab: torznabConfigured() },
  });
}));

/**
 * Temporadas e episódios de uma série (IMDb) + o que já existe na biblioteca e na rede.
 * GET /admin/discover/episodes?imdbid=tt…
 */
r.get('/admin/discover/episodes', asyncHandler(async (req, res) => {
  const imdbid = String(req.query.imdbid || '').trim();
  if (!/^tt\d{5,}$/.test(imdbid)) throw new HttpError(400, 'IMDb ID inválido');
  const d = await titleDetails(imdbid, { type: 'series' }).catch(() => null);
  const bySeason = new Map();
  for (const e of d?.episodes || []) {
    if (!e.season || e.season < 1 || !e.episode) continue;
    if (!bySeason.has(e.season)) bySeason.set(e.season, []);
    bySeason.get(e.season).push({ episode: e.episode, title: e.title, year: e.year || null, runtime: e.runtime || null });
  }
  const seasons = [...bySeason.entries()].sort((a, b) => a[0] - b[0])
    .map(([season, eps]) => ({ season, episodes: eps.sort((a, b) => a.episode - b.episode) }));
  // o que já há (local / rede), por temporada
  const [rows] = await pool.query("SELECT season, episode FROM media WHERE imdbid = ? AND type = 'series'", [imdbid]);
  const library = {};
  rows.forEach((x) => { (library[x.season ?? 0] ||= []).push(x.episode); });
  const net = await networkAvailability([imdbid]).catch(() => ({}));
  res.json({ imdbid, title: d?.title || null, years: d?.years || null, seasons, library, network: net[imdbid] || [] });
}));

r.get('/admin/discover/trending', asyncHandler(async (req, res) => {
  const type = req.query.type === 'series' ? 'series' : 'movies';
  const list = await cached(`discover:trending:${type}`, TRENDING_TTL, () => imdbTrending(type, 10));
  res.json({ type, results: await annotateTitles(list || []) });
}));

// o administrador adiciona um título aos pedidos (ex.: pesquisa sem torrents)
r.post('/admin/requests', asyncHandler(async (req, res) => {
  const { imdbid, title, year, type, poster, note } = req.body || {};
  if (!title) throw new HttpError(400, 'Título em falta');
  if (imdbid) {
    const [ex] = await pool.query("SELECT id, status FROM requests WHERE imdbid = ? AND status IN ('pending','approved')", [imdbid]);
    if (ex.length) return res.json({ id: ex[0].id, existing: true });
  }
  const id = newId();
  await pool.query(
    'INSERT INTO requests (id, user_id, imdbid, title, year, type, poster, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, req.user.sub, imdbid || null, title, year || null, type === 'series' ? 'series' : 'movies', poster || null, note || 'Adicionado pelo administrador (sem torrents na pesquisa)']
  );
  res.status(201).json({ id });
}));

// verifica se já há torrents para os pedidos (pendentes/aprovados, ou os ids indicados)
const IMDB_REFRESH_MS = Number(process.env.REQUEST_IMDB_REFRESH_HOURS || 6) * 3600 * 1000;

/** atualiza a informação do pedido a partir do IMDb (nome, ano, poster, rating, géneros, sinopse, elenco) */
async function refreshRequestFromImdb(rq, fresh) {
  const last = rq.imdb_checked_at ? new Date(rq.imdb_checked_at).getTime() : 0;
  if (!fresh && Date.now() - last < IMDB_REFRESH_MS) return { rq, updated: false, cached: true };
  let imdbid = rq.imdbid;
  let sug = null;
  if (!imdbid) {
    // pedido sem imdbid → procura pelo título/ano e fica com o melhor resultado do mesmo tipo
    const list = await searchTitles(rq.title, { type: rq.type, year: rq.year });
    sug = list.find((x) => x.title.toLowerCase() === String(rq.title).toLowerCase() && (!rq.year || x.year === Number(rq.year))) || list[0] || null;
    imdbid = sug?.imdbid || null;
  } else {
    sug = (await imdbSuggest(imdbid)).find((x) => x.imdbid === imdbid) || null;
  }
  if (!imdbid) {
    await pool.query('UPDATE requests SET imdb_checked_at = NOW() WHERE id = ?', [rq.id]);
    return { rq, updated: false, error: 'não encontrado no IMDb' };
  }
  let full = null;
  try { full = await getTitle(imdbid); } catch { /* sugestão chega */ }
  if (full && !sug && !full.title) full = null;
  if (!sug && !full) {
    await pool.query('UPDATE requests SET imdb_checked_at = NOW() WHERE id = ?', [rq.id]);
    return { rq, updated: false, error: `${imdbid} não encontrado no IMDb` };
  }
  const next = {
    imdbid,
    title: (sug?.title || full?.title || rq.title).slice(0, 255),
    year: sug?.year || full?.year || rq.year || null,
    poster: sug?.poster || full?.poster || rq.poster || null,
    years: sug?.years || null,
    stars: (sug?.stars || '').slice(0, 500) || rq.stars || null,
    imdbrating: full?.imdbrating || rq.imdbrating || null,
    genre: full?.genre || rq.genre || null,
    plot: full?.plot || rq.plot || null,
  };
  const changed = Object.keys(next).filter((k) => String(next[k] ?? '') !== String(rq[k] ?? ''));
  await pool.query(
    'UPDATE requests SET imdbid = ?, title = ?, year = ?, poster = ?, years = ?, stars = ?, imdbrating = ?, genre = ?, plot = ?, imdb_checked_at = NOW() WHERE id = ?',
    [next.imdbid, next.title, next.year, next.poster, next.years, next.stars, next.imdbrating, next.genre, next.plot, rq.id],
  );
  return { rq: { ...rq, ...next, imdb_checked_at: new Date() }, updated: changed.length > 0, changed };
}

r.post('/admin/requests/check', asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 50) : null;
  const fresh = !!req.body?.fresh; // botão "Verificar" → ignora as caches (torrents 15 min, IMDb 6 h)
  const [rows] = ids?.length
    ? await pool.query('SELECT * FROM requests WHERE id IN (?)', [ids])
    : await pool.query("SELECT * FROM requests WHERE status IN ('pending','approved') ORDER BY created_at DESC LIMIT 50");
  let hashes = new Set();
  try { hashes = new Set((await ut().getTorrents()).map((t) => t.hash)); } catch { /* offline */ }
  const out = {};
  await mapLimit(rows, 4, async (row) => {
    // 1) informação do título no IMDb
    let imdb;
    try { imdb = await refreshRequestFromImdb(row, fresh); } catch (e) { imdb = { rq: row, updated: false, error: e.message }; }
    const rq = imdb.rq;
    // 2) torrents (com o imdbid/título já atualizados)
    const found = await torrentsForTitle({ imdbid: rq.imdbid, title: rq.title, year: rq.year, type: rq.type }, { fresh });
    const torrents = found.torrents.slice(0, 80).map((x) => ({ ...x, inClient: !!(x.hash && hashes.has(x.hash)) }));
    out[rq.id] = {
      cached: !!found.cached,
      checkedAt: found.cachedAt || new Date().toISOString(),
      count: found.torrents.length,
      torrents,
      meta: found.meta,
      errors: [...new Set(found.errors)],
      imdb: {
        updated: imdb.updated, changed: imdb.changed || [], error: imdb.error || null, checkedAt: rq.imdb_checked_at || null,
        request: { imdbid: rq.imdbid, title: rq.title, year: rq.year, years: rq.years, poster: rq.poster, imdbrating: rq.imdbrating, genre: rq.genre, plot: rq.plot, stars: rq.stars },
      },
    };
  });
  const updated = Object.values(out).filter((x) => x.imdb.updated).length;
  if (updated) res.locals.audit = { summary: `${rows.length} pedido(s) verificados · ${updated} atualizado(s) com dados do IMDb` };
  res.json({ results: out, sources: { yts: ytsConfigured(), torznab: torznabConfigured() } });
}));

/**
 * envia um resultado para o uTorrent e guarda os metadados para a importação
 * body: { magnet?, url?, label?, meta?: { type, imdbid, title, year, imdbrating, poster, genre, plot, season } }
 */
r.post('/admin/discover/download', asyncHandler(async (req, res) => {
  const { magnet, url, label, meta, requestId, peer } = req.body || {};
  // noutra máquina da rede (APIMesh, se o dono deixar)
  if (peer) {
    const r2 = await peerDownload(peer, { magnet, url, label, meta });
    if (requestId) await pool.query("UPDATE requests SET status = 'approved' WHERE id = ? AND status = 'pending'", [requestId]);
    res.locals.audit = { entityId: r2.hash || null, entityName: meta?.title || null, summary: `em ${r2.peer} (APIMesh) · ${meta?.type || ''} ${meta?.imdbid || ''}${requestId ? ' · a partir de um pedido' : ''}` };
    return res.status(201).json({ ok: true, hash: r2.hash, peer: r2.peer });
  }
  const { hash } = await addDownload({ magnet, url, label, meta, requestId });
  res.locals.audit = { entityId: hash, entityName: meta?.title || null, summary: `${meta?.type || ''} ${meta?.imdbid || ''}${requestId ? ' · a partir de um pedido' : ''}` };
  res.status(201).json({ ok: true, hash });
}));

/* ---------------- Discos ---------------- */

r.get('/admin/disks', asyncHandler(async (req, res) => {
  const disks = await diskReport();
  const [counts] = await pool.query(
    `SELECT disk, SUM(type = 'movies') AS movies, SUM(type = 'series') AS episodes,
            COUNT(DISTINCT CASE WHEN type = 'series' THEN name END) AS series
       FROM media GROUP BY disk`
  );
  const byDisk = Object.fromEntries(counts.map((c) => [c.disk, { movies: Number(c.movies), episodes: Number(c.episodes), series: Number(c.series) }]));
  const torrent = await torrentDirReport(disks);
  // o que o uTorrent tem configurado (se estiver ligado)
  try {
    const st = await ut().getSettings();
    torrent.utorrent = {
      online: true,
      activeDir: st.dir_active_download_flag ? st.dir_active_download || null : null,
      completedDir: st.dir_completed_download_flag ? st.dir_completed_download || null : null,
    };
  } catch (e) {
    torrent.utorrent = { online: false, error: e.message };
  }
  res.json({
    defaultDisk: S.defaultDisk,
    torrent,
    disks: disks.map((d) => ({ ...d, library: byDisk[d.name] || { movies: 0, episodes: 0, series: 0 } })),
    orphan: counts.filter((c) => !S.disks[c.disk]).map((c) => ({ disk: c.disk, movies: Number(c.movies), episodes: Number(c.episodes) })),
    health: diskHealth(),
  });
}));

// vigia dos discos: "Verificar agora"
r.post('/admin/disks/watch/check', asyncHandler(async (req, res) => {
  res.json(await checkNow());
}));

// discos dos outros servidores do APIMesh
r.get('/admin/mesh/disks', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ peers: await peersDisks() });
}));

/**
 * pasta dos torrents descarregados
 * body: { dir, clientDir?, applyToClient?: boolean }
 *   dir        → caminho dentro do contentor da API (tem de estar montado)
 *   clientDir  → caminho como o uTorrent o vê (vazio = igual a dir)
 *   applyToClient → muda também a pasta de download no uTorrent
 */
r.put('/admin/disks/torrent', asyncHandler(async (req, res) => {
  const { dir = '', clientDir = '', applyToClient = false } = req.body || {};
  const d = String(dir).trim();
  if (d && !d.startsWith('/')) throw new HttpError(400, 'A pasta dos torrents tem de ser um caminho absoluto (ex.: /media/jupiter/torrents)');
  res.locals.audit = { before: { torrent_dir: S.torrentDir, torrent_dir_client: S.torrentDirClient }, after: { torrent_dir: d, torrent_dir_client: String(clientDir).trim(), applyToClient } };
  await saveSettings({ torrent_dir: d, torrent_dir_client: String(clientDir).trim() });
  let client = null;
  if (applyToClient) {
    const target = String(clientDir).trim() || d;
    if (!target) throw new HttpError(400, 'Indica a pasta para configurar no uTorrent');
    try {
      await ut().setSetting('dir_active_download_flag', true);
      await ut().setSetting('dir_active_download', target);
      client = { ok: true, dir: target };
    } catch (e) {
      client = { ok: false, error: e.message };
    }
  }
  res.json({ ok: true, client });
}));

r.get('/admin/disks/mounts', asyncHandler(async (req, res) => res.json(await listMounts())));

// verifica uma pasta antes de a gravar
r.get('/admin/disks/check', asyncHandler(async (req, res) => {
  const p = String(req.query.path || '');
  if (!p.startsWith('/')) return res.json({ ok: false, error: 'Tem de ser um caminho absoluto' });
  try {
    const st = await fsp.stat(p);
    if (!st.isDirectory()) return res.json({ ok: false, error: 'Não é uma pasta' });
    await fsp.access(p, 2 /* W_OK */).catch(() => { throw new Error('Sem permissão de escrita'); });
    const sf = await fsp.statfs(p);
    res.json({ ok: true, total: sf.blocks * sf.bsize, free: sf.bavail * sf.bsize });
  } catch (e) {
    res.json({ ok: false, error: e.code === 'ENOENT' ? 'A pasta não existe dentro do contentor' : e.message });
  }
}));


/* ---------------- Migração (MongoDB, MySQL/MariaDB, PostgreSQL, SQL Server, SQLite) ---------------- */

const migUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => { const d = path.join(os.tmpdir(), 'movies-migration'); fs.mkdirSync(d, { recursive: true }); cb(null, d); },
    filename: (req, file, cb) => cb(null, `${Date.now()}-${String(file.originalname || 'db.sqlite').replace(/[^\w.-]/g, '_')}`),
  }),
  limits: { fileSize: 4 * 1024 * 1024 * 1024 },
});
const migConn = (b = {}) => {
  const c = b.conn || {};
  return {
    driver: String(c.driver || 'mongodb'), uri: String(c.uri || '').trim(), host: String(c.host || '').trim(), port: c.port ? Number(c.port) : undefined,
    user: String(c.user || ''), password: String(c.password || ''), database: String(c.database || '').trim(), ssl: !!c.ssl, file: String(c.file || '').trim(),
  };
};
const migJob = (b = {}) => ({
  conn: migConn(b), database: String(b.database || '').trim(), table: String(b.table || '').trim(), target: String(b.target || 'media'),
  mapping: b.mapping || {}, fixed: b.fixed || {},
});

/* ---------------- APIMesh ---------------- */
// servidores da rede onde posso descarregar (o dono deu "Pode descarregar")
r.get('/admin/mesh/download-targets', asyncHandler(async (req, res) => {
  const peers = (await listPeers()).filter((p) => p.enabled && p.can_download);
  res.json({ me: S.mesh?.name || S.siteName, peers: peers.map((p) => ({ id: p.id, name: p.name, status: p.status, last_error: p.last_error ? true : undefined })) });
}));

r.get('/admin/mesh', asyncHandler(async (req, res) => {
  res.json({
    settings: { enabled: S.mesh.enabled, name: S.mesh.name, showRemote: S.mesh.showRemote },
    me: await localInfo(),
    tokens: await listTokens(),
    peers: await meshOverview(),
  });
}));
// biblioteca da rede (títulos dos servidores ligados) — só leitura
r.get('/admin/mesh/library', asyncHandler(async (req, res) => {
  res.json(await networkLibrary({ type: req.query.type, q: req.query.q, sort: req.query.sort }));
}));

r.post('/admin/mesh/tokens', asyncHandler(async (req, res) => {
  const b = req.body || {};
  const t = await createToken({ label: b.label, allowStream: b.allowStream !== false, allowEdit: !!b.allowEdit, allowDownload: !!b.allowDownload, by: req.user?.username });
  const url = String(b.myUrl || '').trim();
  res.locals.audit = { entityId: t.id, entityName: t.label, summary: `Token criado para "${t.label}"${b.allowStream === false ? ' (só catálogo)' : ''}` };
  res.status(201).json({ ...t, invite: url ? makeInvite({ url, token: t.token, name: S.mesh.name || S.siteName }) : null });
}));
r.put('/admin/mesh/tokens/:id', asyncHandler(async (req, res) => {
  await updateToken(req.params.id, req.body || {});
  const b = req.body || {};
  res.locals.audit = { entityId: req.params.id, summary: b.revoked === true ? 'Token revogado' : b.revoked === false ? 'Token reativado' : b.allowEdit === true ? 'Pode editar os meus títulos' : b.allowEdit === false ? 'Deixou de poder editar' : b.allowDownload === true ? 'Pode descarregar no meu uTorrent' : b.allowDownload === false ? 'Deixou de poder descarregar' : 'Token alterado' };
  res.json({ ok: true });
}));
r.delete('/admin/mesh/tokens/:id', asyncHandler(async (req, res) => {
  await deleteToken(req.params.id);
  res.json({ ok: true });
}));
r.post('/admin/mesh/test', asyncHandler(async (req, res) => {
  const b = req.body || {};
  const inv = b.invite ? parseInvite(b.invite) : null;
  res.json(await testPeer({ url: inv?.url || b.url, token: inv?.token || b.token }));
}));
r.post('/admin/mesh/peers', asyncHandler(async (req, res) => {
  const p = await addPeer(req.body || {});
  res.locals.audit = { entityId: p.id, entityName: p.name, summary: `Ligado a ${p.url} (${p.movies ?? 0} filmes, ${p.series ?? 0} séries)` };
  res.status(201).json({ ...p, token: undefined });
}));
r.put('/admin/mesh/peers/:id', asyncHandler(async (req, res) => {
  const p = await updatePeer(req.params.id, req.body || {});
  res.locals.audit = { entityId: p.id, entityName: p.name, summary: `${p.enabled ? 'Ativo' : 'Desligado'} · ${p.url}` };
  res.json({ ...p, token: undefined });
}));
r.delete('/admin/mesh/peers/:id', asyncHandler(async (req, res) => {
  await deletePeer(req.params.id);
  res.json({ ok: true });
}));
r.post('/admin/mesh/peers/:id/check', asyncHandler(async (req, res) => {
  const out = await checkPeer(req.params.id);
  const cat = out.ok ? await refreshPeerCatalog(req.params.id) : null;
  res.json({ ...out, catalog: cat, peer: out.peer && { ...out.peer, token: undefined } });
}));

/* ---------------- ffmpeg (conversão) ---------------- */
r.get('/admin/ffmpeg', asyncHandler(async (req, res) => {
  res.json({ options: FFMPEG_OPTIONS, hardware: await detectHardware(req.query.refresh === '1'), backend: await pickBackend() });
}));

r.get('/admin/migration/drivers', (req, res) => res.json(DRIVERS));
r.get('/admin/migration/targets', asyncHandler(async (req, res) => res.json(await listTargets())));
r.post('/admin/migration/upload', migUpload.single('file'), (req, res) => {
  if (!req.file) throw new HttpError(400, 'Sem ficheiro');
  res.locals.audit = { summary: `Enviou ${req.file.originalname} (${req.file.size} bytes)` };
  res.json({ file: req.file.path, name: req.file.originalname, size: req.file.size });
});
r.post('/admin/migration/connect', asyncHandler(async (req, res) => {
  const conn = migConn(req.body);
  const out = await browseSource(conn, String(req.body.database || conn.database || '').trim());
  res.locals.audit = { summary: `${conn.driver} · ${conn.host || conn.file || conn.uri.replace(/\/\/[^@]*@/, '//')} · ${out.databases.length} BD, ${out.tables.length} tabelas` };
  res.json(out);
}));
r.post('/admin/migration/fields', asyncHandler(async (req, res) => {
  const j = migJob(req.body);
  if (!j.table) throw new HttpError(400, 'Escolhe a tabela/coleção de origem');
  res.json(await sourceFields(j.conn, j.database, j.table, j.target));
}));
r.post('/admin/migration/preview', asyncHandler(async (req, res) => {
  const j = migJob(req.body);
  const out = await previewMigration(j);
  res.locals.audit = { summary: `${j.database}.${j.table} → ${j.target}: ${out.ok}/${out.analysed} válidos na amostra, ${out.total ?? '?'} no total`, after: { mapping: j.mapping, fixed: j.fixed } };
  res.json(out);
}));
r.post('/admin/migration/import', asyncHandler(async (req, res) => {
  const b = req.body || {};
  const j = { ...migJob(b), overwrite: !!b.overwrite, onlyWithFile: !!b.onlyWithFile, downloadImages: b.downloadImages !== false };
  const out = await startMigration(j);
  res.locals.audit = { summary: `${j.conn.driver} ${j.database}.${j.table} → ${j.target} (${out.total} registos${j.overwrite ? ', atualizar existentes' : ''})`, after: { mapping: j.mapping, fixed: j.fixed } };
  res.status(202).json(out);
}));
r.get('/admin/migration/status', (req, res) => res.json(migrationStatus()));
r.post('/admin/migration/cancel', (req, res) => res.json(cancelMigration()));


/* ---------------- Logs, auditoria e diagnóstico ---------------- */

// contagem leve de pedidos pendentes (para o menu, sem ir às APIs de torrents)
r.get('/admin/requests/count', asyncHandler(async (req, res) => {
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM requests WHERE status = 'pending'");
  res.json({ pending: Number(n) });
}));

r.get('/admin/logs', asyncHandler(async (req, res) => res.json(await queryLogs(req.query))));
r.get('/admin/logs/stats', asyncHandler(async (req, res) => res.json(await logStats(Number(req.query.hours) || 24))));
r.get('/admin/logs/:id', asyncHandler(async (req, res) => {
  const l = await getLog(req.params.id);
  if (!l) throw new HttpError(404, 'Log não encontrado');
  res.json(l);
}));
r.delete('/admin/logs', asyncHandler(async (req, res) => { await clearLogs(); res.json({ ok: true }); }));

r.get('/admin/audit', asyncHandler(async (req, res) => res.json(await queryAudit(req.query))));

// Novidades: pull requests do GitHub (com cópia na base de dados) — lib/changelog.js
r.get('/admin/changelog', asyncHandler(async (req, res) => res.json(await changelog({ force: req.query.refresh === '1' }))));
r.get('/admin/audit/facets', asyncHandler(async (req, res) => res.json(await auditFacets())));

// testa DNS + HTTP para cada serviço externo configurado
r.post('/admin/diagnostics/network', asyncHandler(async (req, res) => {
  const targets = [];
  const add = (name, url) => { if (url) targets.push({ name, url }); };
  add('IMDb', (S.imdbSuggestUrl || '').replace('{search}', 'matrix'));
  add('API de filmes (YTS)', S.ytsApiUrl ? `${S.ytsApiUrl.split('?')[0].replace(/\/+$/, '')}${/list_movies/.test(S.ytsApiUrl) ? '' : '/v2/list_movies.json'}?limit=1` : null);
  add('Torznab', S.torznabUrl ? `${S.torznabUrl.replace(/\/+$/, '').replace(/\/api$/, '')}/api?t=caps${torznabKey() ? `&apikey=${encodeURIComponent(torznabKey())}` : ''}` : null);
  add('OpenSubtitles', (S.openSubsUrl || '').replace('{imdbid}', '133093').replace('{imdbid_tt}', 'tt0133093'));
  add('uTorrent', `${S.utorrent.ssl ? 'https' : 'http'}://${S.utorrent.host}:${S.utorrent.port}/gui/token.html`);
  if (S.omdbKey) add('OMDb', 'https://www.omdbapi.com/');
  if (S.tmdb?.key) add('TMDB', 'https://api.themoviedb.org/3/configuration');
  const results = await mapLimit(targets, 4, async (t) => {
    let host = '';
    try { host = new URL(t.url).hostname; } catch { return { ...t, error: 'URL inválido' }; }
    const dnsRes = /^[\d.]+$/.test(host) ? { host, system: { ok: true, address: [host] }, fallback: null } : await diagnoseHost(host);
    const t0 = Date.now();
    let http;
    try {
      const r2 = await axios.get(t.url, { timeout: 10000, validateStatus: () => true, responseType: 'text', headers: { 'User-Agent': S.openSubsUserAgent || 'Mozilla/5.0', 'X-User-Agent': S.openSubsUserAgent || 'TemporaryUserAgent' }, auth: t.name === 'uTorrent' ? { username: S.utorrent.user, password: S.utorrent.pass } : undefined });
      http = { ok: r2.status < 400, status: r2.status, ms: Date.now() - t0, bytes: String(r2.data || '').length, contentType: r2.headers['content-type'] || null };
    } catch (e) {
      http = { ok: false, error: e.code || e.message, message: e.message, ms: Date.now() - t0 };
    }
    return { name: t.name, url: t.url.replace(/(apikey=)[^&]+/i, '$1•••'), host, dns: dnsRes, http };
  });
  res.locals.audit = { summary: results.map((x) => `${x.name}: ${x.http?.ok ? 'ok' : x.http?.error || x.http?.status || x.error}`).join(' · ') };
  res.json({ fallbackServers, results, proxy: process.env.HTTPS_PROXY || process.env.HTTP_PROXY ? true : false });
}));

async function locateTorrentFile(t, file) {
  const base = mapTorrentPath(t.path);
  const candidates = [
    path.join(base, file.name),
    base, // torrents de 1 ficheiro: path já é o ficheiro
    path.join(path.dirname(base), file.name),
  ];
  const parts = String(t.path || '').split(/[\\/]/).filter(Boolean);
  const folder = parts.at(-1) || '';
  // se o caminho do uTorrent não bater certo, procura dentro da pasta dos torrents configurada
  if (S.torrentDir) {
    candidates.push(path.join(S.torrentDir, folder, file.name), path.join(S.torrentDir, file.name), path.join(S.torrentDir, folder));
  }
  // o uTorrent gravou num disco (ex.: /media/nas1/…): procura nos discos da biblioteca — pelo nome do disco
  // no caminho ("nas1" → disco nas1) e pelo resto do caminho dentro de cada disco
  for (const [name, root] of Object.entries(S.disks || {})) {
    const at = parts.indexOf(name);
    if (at >= 0) candidates.push(path.join(root, ...parts.slice(at + 1), file.name));
    for (let k = 1; k < Math.min(parts.length, 4); k++) candidates.push(path.join(root, ...parts.slice(k), file.name));
  }
  for (const c of [...new Set(candidates)]) {
    try {
      const s = await fsp.stat(c);
      if (s.isFile() && path.basename(c) === path.basename(file.name)) return c;
    } catch { /* próximo */ }
  }
  return null;
}

/** explica porque é que a API não vê o ficheiro do torrent (para o erro da importação) */
async function torrentPathHint(t) {
  const mapped = mapTorrentPath(t.path);
  const parts = String(mapped || '').split('/').filter(Boolean);
  // a pasta de topo (ex.: /media/nas1) existe dentro da API?
  for (let k = Math.min(2, parts.length); k >= 1; k--) {
    const top = `/${parts.slice(0, k).join('/')}`;
    if (!(await exists(top))) {
      return `a pasta ${top} não existe dentro da API: no stack, monta-a também no movies-api (ex.: - ${top}:${top}) ou junta-a como disco, ou define TORRENT_PATH_MAP`;
    }
  }
  return 'a pasta existe na API mas o ficheiro não está lá (o uTorrent e a API veem pastas diferentes?) — verifica os volumes/TORRENT_PATH_MAP';
}

export default r;
