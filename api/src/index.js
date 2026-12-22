import './lib/netfix.js'; // DNS robusto — tem de ser o primeiro
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import { config } from './config.js';
import { migrate } from './db.js';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { loadSettings, onSettingsChange, S } from './settings.js';
import { ensureAdmin } from './lib/users.js';
import { startDiskSampler } from './lib/disks.js';
import { incomingLogger, setLogsReady, setHostSources } from './lib/httplog.js';
import authRoutes from './routes/auth.js';
import publicRoutes from './routes/public.js';
import meshRoutes from './routes/mesh.js';
import meRoutes from './routes/me.js';
import adminRoutes from './routes/admin.js';
import securityRoutes from './routes/security.js';
import netRoutes from './routes/net.js';
import { startSecurity } from './lib/security.js';
import { startTraffic } from './lib/traffic.js';
import { startCompatScanner } from './lib/compat.js';
import { startDiskWatch } from './lib/diskwatch.js';
import { startLangDetector } from './lib/lang.js';
import { startMarkersScanner } from './lib/detect.js';
import { startSubtitleSyncScanner } from './lib/subalign.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(cors({
  origin: config.corsOrigins.includes('*') ? true : config.corsOrigins,
  exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length'],
  maxAge: 86400,
}));
console.log(`[api] CORS: ${config.corsOrigins.join(', ')}`);
// gzip/deflate nas respostas de texto (JSON, legendas, …) quando o cliente o pede.
// Vídeo, imagens e o teste de rede ficam como estão (já vêm comprimidos ou têm de medir bytes reais).
app.use(compression({
  threshold: 1024,
  filter: (req, res) => {
    if (/\/(stream|thumbs\.jpg|image)$/.test(req.path) || req.path.startsWith('/api/net/')) return false;
    return compression.filter(req, res);
  },
}));
app.use(express.json({ limit: '60mb' })); // imagens/legendas em base64
app.use(incomingLogger);
// nomes amigáveis dos hosts nos logs (API de filmes, Torznab, uTorrent)
setHostSources(() => {
  const out = {};
  const add = (url, name) => { try { if (url) out[new URL(url.replace('{imdbid}', 'x').replace('{search}', 'x')).hostname] = name; } catch { /* */ } };
  add(S.ytsApiUrl, 'yts');
  add(S.torznabUrl, 'torznab');
  add(S.openSubsUrl, 'opensubtitles');
  add(S.imdbSuggestUrl, 'imdb');
  if (S.utorrent?.host) out[S.utorrent.host] = 'utorrent';
  return out;
});

// estado do arranque: a API abre a porta logo e responde com um erro claro enquanto a BD não estiver pronta
const boot = { ready: false, error: 'A ligar à base de dados…', since: new Date().toISOString(), lastTry: 0, wake: null };

app.get('/api/health', (req, res) => {
  // abrir /api/health força uma nova tentativa de ligação (não é preciso esperar)
  if (!boot.ready && boot.wake && Date.now() - boot.lastTry > 3000) boot.wake();
  res.status(boot.ready ? 200 : 503).json({
    ok: boot.ready, db: boot.ready ? 'ok' : boot.error, time: new Date().toISOString(),
    version: (process.env.APP_VERSION || 'dev').slice(0, 7), built: process.env.BUILD_DATE || null,
  });
});
app.use('/api', (req, res, next) => {
  if (boot.ready) return next();
  res.status(503).json({ error: `Base de dados indisponível: ${boot.error}` });
});
app.use('/api', meshRoutes);
app.use('/api', authRoutes);
app.use('/api', publicRoutes);
app.use('/api', meRoutes);
app.use('/api', securityRoutes);
app.use('/api', netRoutes);
app.use('/api', adminRoutes);
app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
  if (!err.status) console.error('[erro]', err);
  else if (status >= 500) console.warn(`[erro] ${req.method} ${req.originalUrl} → ${status}: ${err.message}`);
  // 502/504 são substituídos pela página de erro do Cloudflare (sem CORS → "Failed to fetch" no browser
  // e a mensagem perde-se); 424 "Failed Dependency" passa intacto e diz o mesmo: falhou um serviço externo
  res.status(status === 502 || status === 504 ? 424 : status).json({ error: err.message || 'Erro interno', ...(err.extra || {}) });
});

app.listen(config.port, () => {
  console.log(`[api] a ouvir em :${config.port}`);
});

// liga à BD em segundo plano; tenta para sempre (o estado aparece em /api/health)
for (let attempt = 1; ; attempt++) {
  boot.lastTry = Date.now();
  try {
    await migrate(1);
    await loadSettings();
    await ensureAdmin();
    startSecurity();
    startTraffic();
    startDiskWatch(); // avisa quando um disco desaparece ou há títulos sem ficheiro
    startCompatScanner(); // vê, devagar, que ficheiros não tocam no browser (ex.: áudio AC3 → sem som)
    startLangDetector(); // língua de cada título pelo Whisper (um de cada vez, quando está livre); o IMDb só para títulos novos
    startMarkersScanner(); // intro e créditos das temporadas novas
    startSubtitleSyncScanner(); // atraso/velocidade das legendas
    boot.ready = true;
    setLogsReady(true);
    boot.error = null;
    break;
  } catch (err) {
    boot.error = `${err.code ? `${err.code}: ` : ''}${err.message} (${config.db.user}@${config.db.host}:${config.db.port}/${config.db.database})`;
    console.error(`[db] tentativa ${attempt} falhou — ${boot.error}`);
    await new Promise((r) => {
      const t = setTimeout(r, Math.min(30000, 3000 * attempt));
      boot.wake = () => { clearTimeout(t); boot.wake = null; r(); };
    });
  }
}

// cria a pasta de um disco se faltar, mas só quando a pasta-mãe está num volume montado
// (nunca dentro do sistema de ficheiros do contentor, onde os vídeos se perderiam)
const ensureDisks = async () => {
  const rootDev = (await fsp.stat('/')).dev;
  for (const p of Object.values(S.disks)) {
    try {
      await fsp.access(p);
    } catch {
      const parent = path.dirname(p);
      const st = await fsp.stat(parent).catch(() => null);
      if (st && st.dev !== rootDev) await fsp.mkdir(p, { recursive: true }).catch(() => {});
    }
  }
};
ensureDisks();
onSettingsChange(ensureDisks);
startDiskSampler();

console.log('[api] pronta — base de dados ligada');
console.log(`[api] discos: ${JSON.stringify(S.disks)}`);
