/**
 * Endpoints do APIMesh que OUTROS servidores chamam (com um token gerado em Admin → APIMesh).
 *   GET /api/mesh/info                      → nome, versão e contagens
 *   GET /api/mesh/catalog                   → catálogo local (sem base64)
 *   GET /api/mesh/media/:id/image           → poster
 *   GET /api/mesh/media/:id/subtitle.vtt    → legenda guardada
 *   GET /api/mesh/media/:id/stream          → vídeo (com Range)
 *
 * Edição (só se o token tiver "Pode editar"; nunca mexe em ficheiros, pastas, discos nem apaga):
 *   GET/PUT /api/mesh/edit/media/:id                  → informação, capa (image/imageUrl), legenda (subtitle)
 *   POST    /api/mesh/edit/media/:id/subtitle/shift   → acertar a legenda
 *   PUT     /api/mesh/edit/media/:id/markers          → intro e créditos (episódio/temporada/série)
 *   GET     /api/mesh/edit/media/:id/waveform         → onda do som (timelines)
 *   GET/PUT /api/mesh/edit/series/:name               → série (episódios; informação e capa de todos)
 *
 * Download (só se o token tiver "Pode descarregar"):
 *   POST    /api/mesh/download                        → põe um magnet/URL no uTorrent deste servidor
 */
import { Router } from 'express';
import { asyncHandler, HttpError } from '../lib/util.js';
import { httpError } from '../lib/security.js';
import { meshAuth, localCatalog, localInfo } from '../lib/mesh.js';
import { serveImage, serveSubtitle, serveStream } from '../lib/serve.js';
import { beginStream } from '../lib/traffic.js';
import { pool } from '../db.js';
import { getMedia, updateMedia, getSeries, toPublic } from '../lib/media.js';
import { resolveMediaFile } from '../lib/util.js';
import { imageUrlToDataUri } from '../lib/omdb.js';
import { shiftVttDataUri } from '../lib/subtitles.js';
import { saveMarkers, saveStart } from '../lib/markers.js';
import { diskReport } from '../lib/disks.js';
import { waveform, waveParams } from '../lib/waveform.js';
import { writeAudit } from '../lib/audit.js';
import { addDownload } from '../lib/downloads.js';

const r = Router();
r.use('/mesh', meshAuth);

r.get('/mesh/info', asyncHandler(async (req, res) => {
  res.json({ ...(await localInfo()), you: req.meshToken.label, stream: req.meshToken.allowStream, edit: req.meshToken.allowEdit, download: req.meshToken.allowDownload });
}));

// download no meu uTorrent, pedido por outro servidor (só com "Pode descarregar")
r.post('/mesh/download', asyncHandler(async (req, res) => {
  if (!req.meshToken.allowDownload) return res.status(403).json({ error: 'Este token não pode descarregar aqui', code: 'mesh_download_denied' });
  const { magnet, url, label, meta } = req.body || {};
  const m = meta && typeof meta === 'object' ? {
    type: meta.type, imdbid: /^tt\d+$/.test(meta.imdbid || '') ? meta.imdbid : null, title: String(meta.title || '').slice(0, 255) || null,
    year: meta.year || null, imdbrating: meta.imdbrating || null, poster: meta.poster || null, genre: meta.genre || null, plot: meta.plot || null,
    season: meta.season || null,
  } : null;
  const { hash } = await addDownload({ magnet, url, label: ['Filmes', 'Séries'].includes(label) ? label : undefined, meta: m });
  await audit(req, {
    action: 'mesh.download', label: 'Descarregou pelo APIMesh', entityType: 'torrent', entityId: hash || null, entityName: m?.title || null,
    summary: `Download pedido por "${req.meshToken.label}"${m?.imdbid ? ` · ${m.imdbid}` : ''}`,
  });
  res.status(201).json({ ok: true, hash });
}));

// discos deste servidor para o painel dos outros (APIMesh → Discos): nomes, espaço, leitura/escrita.
// Sem caminhos nem dispositivos de origem.
r.get('/mesh/disks', asyncHandler(async (req, res) => {
  const disks = await diskReport();
  const [counts] = await pool.query(
    `SELECT disk, SUM(type = 'movies') AS movies, SUM(type = 'series') AS episodes,
            COUNT(DISTINCT CASE WHEN type = 'series' THEN name END) AS series FROM media GROUP BY disk`
  );
  const byDisk = Object.fromEntries(counts.map((c) => [c.disk, { movies: Number(c.movies), episodes: Number(c.episodes), series: Number(c.series) }]));
  res.set('Cache-Control', 'no-store').json({
    name: (await localInfo()).name,
    disks: disks.map((d) => ({
      name: d.name, online: d.online, error: d.online ? undefined : 'Indisponível',
      total: d.total, used: d.used, free: d.free, device: d.device, fstype: d.fstype || null, ioSource: d.ioSource || null,
      readSpeed: d.readSpeed ?? null, writeSpeed: d.writeSpeed ?? null, busy: d.busy ?? null,
      totalRead: d.totalRead ?? null, totalWritten: d.totalWritten ?? null,
      history: (d.history || []).slice(-45),
      library: byDisk[d.name] || { movies: 0, episodes: 0, series: 0 },
    })),
  });
}));

r.get('/mesh/catalog', asyncHandler(async (req, res) => {
  const info = await localInfo();
  res.json({ name: info.name, items: await localCatalog() });
}));

const localId = (id) => {
  if (!/^[a-f0-9]{24}$/i.test(id)) throw new HttpError(404, 'Não encontrado'); // não reencaminha ids de outras redes
  return id;
};

r.get('/mesh/media/:id/image', asyncHandler(async (req, res) => serveImage(localId(req.params.id), res)));
r.get('/mesh/media/:id/subtitle.vtt', asyncHandler(async (req, res) => serveSubtitle(localId(req.params.id), res)));
r.get('/mesh/media/:id/stream', asyncHandler(async (req, res) => {
  if (!req.meshToken.allowStream) throw new HttpError(403, 'Este token só permite ver o catálogo');
  const id = localId(req.params.id);
  req._stream = await beginStream(req, id, { mesh: req.meshToken });
  await serveStream(id, req, res);
}));

/* ================= edição por outro servidor (permissão "Pode editar") ================= */

// campos que outro servidor pode mudar: nada que mexa em ficheiros (imdbid/temporada/episódio renomeiam, disco/ext/caminho movem)
const MEDIA_EDITABLE = ['name', 'imdbrating', 'year', 'plot', 'genre'];
const SERIES_EDITABLE = ['name', 'imdbrating', 'year', 'plot', 'genre'];

r.use('/mesh/edit', (req, res, next) => {
  if (!req.meshToken?.allowEdit) return next(httpError(403, 'Este servidor não te deu permissão para editar (APIMesh → "Pode editar" no token)', { code: 'mesh_edit_denied' }));
  next();
});

const audit = (req, o) => writeAudit({ req: { ip: req.ip, user: { sub: null, name: `APIMesh: ${req.meshToken.label}` } }, label: 'Editou pelo APIMesh', ...o });

async function cleanPatch(b, allowed) {
  const patch = Object.fromEntries(Object.entries(b || {}).filter(([k]) => allowed.includes(k)));
  if (b?.imageUrl) patch.image = await imageUrlToDataUri(String(b.imageUrl));
  else if (b?.image !== undefined) {
    if (!/^data:image\/(jpeg|png|webp|gif);base64,/.test(String(b.image)) || String(b.image).length > 12e6) throw new HttpError(400, 'Imagem inválida');
    patch.image = b.image;
  }
  return patch;
}

async function editable(id) {
  const m = await getMedia(localId(id));
  if (!m) throw new HttpError(404, 'Não encontrado');
  return m;
}

const view = (m) => ({
  ...toPublic(m), plot: m.plot, genre: m.genre, imdbid: m.imdbid, type: m.type, season: m.season, episode: m.episode,
  disk: m.disk, ext: m.ext, intro_start: m.intro_start ?? null, intro_end: m.intro_end ?? null, credits_len: m.credits_len ?? null, post_credits: m.post_credits ?? null, start_at: m.start_at ?? null,
  has_subtitle: !!m.subtitle, has_image: !!m.image,
});

r.get('/mesh/edit/media/:id', asyncHandler(async (req, res) => res.json(view(await editable(req.params.id)))));

r.put('/mesh/edit/media/:id', asyncHandler(async (req, res) => {
  const m = await editable(req.params.id);
  const b = req.body || {};
  const patch = await cleanPatch(b, MEDIA_EDITABLE);
  if (b.subtitle !== undefined) {
    if (!/^data:text\/vtt;base64,/.test(String(b.subtitle)) || String(b.subtitle).length > 8e6) throw new HttpError(400, 'Legenda inválida (WebVTT)');
    patch.subtitle = b.subtitle;
  }
  if (!Object.keys(patch).length) throw new HttpError(400, 'Nada para mudar (só informação, capa e legenda)');
  const after = await updateMedia(m.id, patch);
  await audit(req, { action: 'mesh.media_edit', entityType: 'media', entityId: m.id, entityName: m.name, summary: `Mudou: ${Object.keys(patch).join(', ')}` });
  res.json(view(after));
}));

r.post('/mesh/edit/media/:id/subtitle/shift', asyncHandler(async (req, res) => {
  const m = await editable(req.params.id);
  const seconds = Number(req.body?.seconds);
  if (!seconds || !Number.isFinite(seconds) || Math.abs(seconds) > 600) throw new HttpError(400, 'Desvio inválido');
  if (!m.subtitle) throw new HttpError(400, 'Este título não tem legenda');
  await updateMedia(m.id, { subtitle: shiftVttDataUri(m.subtitle, seconds) });
  await audit(req, { action: 'mesh.subtitle_shift', entityType: 'media', entityId: m.id, entityName: m.name, summary: `Legenda ${seconds > 0 ? '+' : ''}${seconds} s` });
  res.json({ ok: true, seconds });
}));

r.put('/mesh/edit/media/:id/markers', asyncHandler(async (req, res) => {
  const m = await editable(req.params.id);
  const { where, ...out } = await saveMarkers(m, req.body);
  await audit(req, { action: 'mesh.markers', entityType: 'media', entityId: m.id, entityName: m.name, summary: `Intro/créditos (${where}, ${out.updated} episódio(s))` });
  res.json(out);
}));

r.put('/mesh/edit/media/:id/start', asyncHandler(async (req, res) => {
  const m = await editable(req.params.id);
  const { where, ...out } = await saveStart(m, req.body);
  await audit(req, { action: 'mesh.start', entityType: 'media', entityId: m.id, entityName: m.name, summary: `Início do vídeo (${where}, ${out.updated})` });
  res.json(out);
}));

r.get('/mesh/edit/media/:id/waveform', asyncHandler(async (req, res) => {
  const m = await editable(req.params.id);
  const file = resolveMediaFile(m);
  if (!file) throw new HttpError(404, 'Sem ficheiro');
  res.json(await waveform(file, waveParams(req.query)));
}));

r.get('/mesh/edit/series/:name', asyncHandler(async (req, res) => {
  const s = await getSeries(req.params.name);
  if (!s) throw new HttpError(404, 'Série não encontrada');
  res.json(s);
}));

r.put('/mesh/edit/series/:name', asyncHandler(async (req, res) => {
  const patch = await cleanPatch(req.body, SERIES_EDITABLE);
  if (!Object.keys(patch).length) throw new HttpError(400, 'Nada para mudar (só informação e capa)');
  const [rows] = await pool.query("SELECT id FROM media WHERE type = 'series' AND name = ?", [req.params.name]);
  if (!rows.length) throw new HttpError(404, 'Série não encontrada');
  for (const row of rows) await updateMedia(row.id, patch);
  await audit(req, { action: 'mesh.series_edit', entityType: 'series', entityName: req.params.name, summary: `${rows.length} episódio(s) · mudou: ${Object.keys(patch).join(', ')}` });
  res.json({ updated: rows.length });
}));

export default r;
