/**
 * Endpoints do APIMesh que OUTROS servidores chamam (com um token gerado em Admin → APIMesh).
 *   GET /api/mesh/info                      → nome, versão e contagens
 *   GET /api/mesh/catalog                   → catálogo local (sem base64)
 *   GET /api/mesh/media/:id/image           → poster
 *   GET /api/mesh/media/:id/subtitle.vtt    → legenda guardada
 *   GET /api/mesh/media/:id/stream          → vídeo (com Range)
 */
import { Router } from 'express';
import { asyncHandler, HttpError } from '../lib/util.js';
import { meshAuth, localCatalog, localInfo } from '../lib/mesh.js';
import { serveImage, serveSubtitle, serveStream } from '../lib/serve.js';
import { beginStream } from '../lib/traffic.js';

const r = Router();
r.use('/mesh', meshAuth);

r.get('/mesh/info', asyncHandler(async (req, res) => {
  res.json({ ...(await localInfo()), you: req.meshToken.label, stream: req.meshToken.allowStream });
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

export default r;
