import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { migrate } from './db.js';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { loadSettings, onSettingsChange, S } from './settings.js';
import { ensureAdmin } from './lib/users.js';
import { startDiskSampler } from './lib/disks.js';
import authRoutes from './routes/auth.js';
import publicRoutes from './routes/public.js';
import meRoutes from './routes/me.js';
import adminRoutes from './routes/admin.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(cors({
  origin: config.corsOrigins.includes('*') ? true : config.corsOrigins,
  exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length'],
  maxAge: 86400,
}));
console.log(`[api] CORS: ${config.corsOrigins.join(', ')}`);
app.use(express.json({ limit: '60mb' })); // imagens/legendas em base64

app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));
app.use('/api', authRoutes);
app.use('/api', publicRoutes);
app.use('/api', meRoutes);
app.use('/api', adminRoutes);
app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
  if (!err.status) console.error('[erro]', err);
  res.status(status).json({ error: err.message || 'Erro interno' });
});

await migrate();
await loadSettings();
await ensureAdmin();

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

app.listen(config.port, () => {
  console.log(`[api] a ouvir em :${config.port}`);
  console.log(`[api] discos: ${JSON.stringify(S.disks)}`);
});
