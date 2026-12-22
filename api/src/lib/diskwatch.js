/**
 * Vigia dos discos: avisa quando um disco desaparece (ou volta).
 *
 *  - De minuto a minuto vê se a pasta de cada disco responde (só lê a pasta, não escreve nada; o sistema
 *    responde quase sempre da memória). Só muda de estado depois de 2 leituras iguais seguidas (um disco
 *    de rede lento não dá alertas falsos). Uma pasta vazia conta como desligada quando a biblioteca tem
 *    títulos nesse disco (é o que fica quando o disco não montou).
 *  - Desligado → alerta "disk_offline" (erro); voltou → "disk_online". Ficam em Segurança → Alertas.
 *  - O Painel e a página Discos mostram o estado (diskHealth).
 */
import fsp from 'node:fs/promises';
import { pool } from '../db.js';
import { S } from '../settings.js';
import { raiseAlert } from './security.js';

const CHECK_MS = 60e3;
const CONFIRM = 2; // leituras iguais seguidas para mudar de estado

// nome do disco → { online, since, error, streak, pending }
const state = new Map();
let timer = null;

const timeout = (p, ms, v) => Promise.race([p, new Promise((r) => setTimeout(() => r(v), ms))]);

/** a pasta do disco responde? → { ok, error }   hasTitles: a base de dados tem títulos neste disco */
async function probe(root, hasTitles) {
  const r = await timeout(fsp.stat(root).then((st) => (st.isDirectory() ? { ok: true } : { ok: false, error: 'Não é uma pasta' }),
    (e) => ({ ok: false, error: e.code === 'ENOENT' ? 'A pasta não existe dentro do contentor (o disco não está montado?)' : e.message })), 10e3, null);
  if (!r) return { ok: false, error: 'O disco não respondeu em 10 s' };
  if (!r.ok || !hasTitles) return r;
  // um disco desmontado costuma deixar a pasta vazia: com títulos na biblioteca, vazia = desligado
  const any = await timeout(fsp.readdir(root).then((l) => l.length > 0, () => false), 10e3, false);
  return any ? { ok: true } : { ok: false, error: 'A pasta está vazia (o disco não está montado?)' };
}

function entry(name) {
  let e = state.get(name);
  if (!e) { e = { online: null, since: null, error: null, streak: 0, pending: null }; state.set(name, e); }
  return e;
}

async function checkDisks() {
  if (!S.diskWatch) return;
  for (const name of [...state.keys()]) if (!S.disks[name]) state.delete(name);
  const [counts] = await pool.query('SELECT disk, COUNT(*) AS n FROM media GROUP BY disk');
  const titles = Object.fromEntries(counts.map((c) => [c.disk, Number(c.n)]));
  for (const [name, root] of Object.entries(S.disks)) {
    const e = entry(name);
    const r = await probe(root, titles[name] > 0);
    if (e.online === r.ok) { e.streak = 0; e.pending = null; if (!r.ok) e.error = r.error; continue; }
    // estado diferente do guardado: precisa de CONFIRM leituras seguidas (ao arrancar, a 1.ª chega para "ligado")
    if (e.pending !== r.ok) { e.pending = r.ok; e.streak = 0; }
    e.streak++;
    if (e.streak < (e.online === null && r.ok ? 1 : CONFIRM)) continue;
    const was = e.online;
    Object.assign(e, { online: r.ok, since: new Date(), error: r.ok ? null : r.error, streak: 0, pending: null });
    // só avisa quando muda de estado
    if (!r.ok) {
      await raiseAlert({
        type: 'disk_offline', severity: 'error',
        message: `O disco "${name}" está indisponível — ${titles[name] || 0} título(s) não tocam. ${r.error}`,
      });
    } else if (was === false) {
      await raiseAlert({ type: 'disk_online', severity: 'info', message: `O disco "${name}" voltou a estar disponível.` });
    }
  }
}

/** estado para o painel (Painel e Discos) */
export function diskHealth() {
  const disks = Object.keys(S.disks).map((name) => {
    const e = state.get(name);
    return { name, online: e?.online ?? null, since: e?.since || null, error: e?.error || null };
  });
  return { enabled: S.diskWatch, disks, offline: disks.filter((d) => d.online === false).map((d) => d.name) };
}

/** "Verificar agora" na página Discos: duas leituras seguidas, para o estado mudar já */
export async function checkNow() {
  await checkDisks();
  await checkDisks();
  return diskHealth();
}

export function startDiskWatch() {
  if (timer) return;
  const tick = () => checkDisks().catch((e) => console.warn('[diskwatch]', e.message));
  tick();
  timer = setInterval(tick, CHECK_MS);
  timer.unref?.();
}
