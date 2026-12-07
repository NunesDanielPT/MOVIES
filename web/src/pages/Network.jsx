import { useEffect, useRef, useState } from 'react';
import { Activity, Gauge, Server, Wifi, Globe, Play, CheckCircle2, AlertTriangle, XCircle, Upload, Download, RotateCcw } from 'lucide-react';
import { api, auth, API_BASE } from '../api.js';

/*
 * Teste de rede: mede a ligação deste aparelho ao servidor (ping, download, upload),
 * a internet em geral (Cloudflare) e o estado do servidor — para perceber se o problema
 * está na rede do utilizador, no caminho até ao servidor ou no próprio servidor.
 * Não mostra IPs, discos nem nada do servidor além de números agregados.
 */

const CF = 'https://speed.cloudflare.com/__down';
const HD_MBPS = 10;   // folga confortável para 1080p
const SD_MBPS = 4;    // mínimo razoável para ver sem pausas

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hdr = () => (auth.token ? { Authorization: `Bearer ${auth.token}` } : {});
const fmt = (n, d = 1) => (n == null || !Number.isFinite(n) ? '—' : n.toFixed(d).replace('.', ','));
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };

async function timed(url, opts = {}, timeout = 3000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  const t0 = performance.now();
  try {
    const res = await fetch(url, { cache: 'no-store', ...opts, signal: ctrl.signal });
    await res.arrayBuffer();
    if (!res.ok && res.status !== 204) throw new Error(`Erro ${res.status}`);
    return performance.now() - t0;
  } finally { clearTimeout(t); }
}

async function pingSeries(url, n, headers, onStep) {
  const times = [];
  let lost = 0;
  try { await timed(url, { headers }, 5000); } catch { /* aquecimento (ligação/TLS) */ }
  for (let i = 0; i < n; i++) {
    try { times.push(await timed(url, { headers })); } catch { lost++; }
    onStep?.(i + 1, n);
    await sleep(120);
  }
  if (!times.length) return { avg: null, min: null, jitter: null, loss: 100 };
  const avg = median(times);
  const jitter = times.length > 1 ? times.slice(1).reduce((a, x, i) => a + Math.abs(x - times[i]), 0) / (times.length - 1) : 0;
  return { avg, min: Math.min(...times), jitter, loss: Math.round((lost / n) * 100) };
}

/** descarrega e devolve Mbps (conta só a transferência, sem o tempo até ao 1.º byte) */
async function downloadMbps(url, headers, onProgress) {
  const res = await fetch(url, { cache: 'no-store', headers });
  if (!res.ok) throw new Error(res.status === 429 ? 'Demasiados testes seguidos — espera um minuto' : `Erro ${res.status}`);
  const reader = res.body.getReader();
  let bytes = 0;
  let t1 = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!t1) t1 = performance.now();
    bytes += value.length;
    const s = (performance.now() - t1) / 1000;
    if (s > 0.2) onProgress?.((bytes * 8) / s / 1e6);
  }
  const s = Math.max(0.05, (performance.now() - t1) / 1000);
  return (bytes * 8) / s / 1e6;
}

function randomBlob(mb) {
  const buf = new Uint8Array(mb * 1024 * 1024);
  for (let i = 0; i < buf.length; i += 65536) crypto.getRandomValues(buf.subarray(i, i + 65536));
  return new Blob([buf]);
}

async function uploadMbps(mb, pingMs) {
  const blob = randomBlob(mb);
  const t0 = performance.now();
  const res = await fetch(`${API_BASE}/net/up`, { method: 'POST', cache: 'no-store', headers: { ...hdr(), 'Content-Type': 'application/octet-stream' }, body: blob });
  if (!res.ok) throw new Error(res.status === 429 ? 'Demasiados testes seguidos — espera um minuto' : `Erro ${res.status}`);
  await res.json();
  const s = Math.max(0.05, (performance.now() - t0 - (pingMs || 0)) / 1000);
  return (blob.size * 8) / s / 1e6;
}

function clientName() {
  const ua = navigator.userAgent;
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const o = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const tv = /SmartTV|Tizen|Web0S|AFT|BRAVIA|Philips/i.test(ua) ? ' (TV)' : '';
  return `${b}${o ? ` · ${o}` : ''}${tv}`;
}

/* ---------------- diagnóstico ---------------- */

function diagnose(r) {
  const checks = [];
  const s = r.server;
  const busy = s && ((s.cpuLoad ?? 0) > 90 || (s.lagMs ?? 0) > 150 || (s.serverUsePct ?? 0) > 85);
  checks.push({
    id: 'server', icon: Server, title: 'Servidor',
    level: !s ? 'warn' : busy ? 'bad' : (s.cpuLoad > 70 || (s.serverUsePct ?? 0) > 65) ? 'warn' : 'ok',
    value: s ? `${s.streams} a ver agora` : 'sem resposta',
    text: !s ? 'Não foi possível ler o estado do servidor.'
      : busy ? `O servidor está muito ocupado (carga ${s.cpuLoad}%${s.serverUsePct != null ? `, saída a ${s.serverUsePct}% do limite` : ''}).`
      : `Carga ${s.cpuLoad}% · a enviar ${fmt(s.outMbps)} Mbps no total${s.serverUsePct != null ? ` (${s.serverUsePct}% do limite)` : ''}.`,
  });
  const p = r.ping;
  const pingLevel = p.loss > 0 || p.avg == null ? 'bad' : p.avg > 150 || p.jitter > 40 ? 'bad' : p.avg > 70 || p.jitter > 20 ? 'warn' : 'ok';
  checks.push({
    id: 'ping', icon: Activity, title: 'Latência até ao servidor', level: pingLevel,
    value: p.avg == null ? 'sem resposta' : `${Math.round(p.avg)} ms`,
    text: p.avg == null ? 'O servidor não respondeu.' : `Variação ${Math.round(p.jitter)} ms · perdidos ${p.loss}%.${p.loss > 0 ? ' Pedidos perdidos costumam ser Wi-Fi fraco ou rede instável.' : p.jitter > 20 ? ' A ligação está irregular (Wi-Fi?).' : ''}`,
  });
  const dl = r.down;
  checks.push({
    id: 'down', icon: Download, title: 'Velocidade do servidor até ti', level: dl == null ? 'bad' : dl >= HD_MBPS ? 'ok' : dl >= SD_MBPS ? 'warn' : 'bad',
    value: dl == null ? '—' : `${fmt(dl)} Mbps`,
    text: dl == null ? 'O download falhou.' : dl >= HD_MBPS ? 'Chega bem para ver em alta definição.' : dl >= SD_MBPS ? 'Dá para ver, mas títulos pesados podem fazer pausas.' : 'Pouco para ver vídeo sem pausas.',
  });
  if (r.up != null) checks.push({ id: 'up', icon: Upload, title: 'Envio (de ti para o servidor)', level: r.up >= 1 ? 'ok' : 'warn', value: `${fmt(r.up)} Mbps`, text: 'Pouco importa para ver vídeos.' });
  if (r.inet) {
    const iOk = r.inet.down >= HD_MBPS;
    checks.push({
      id: 'inet', icon: Globe, title: 'A tua internet em geral', level: r.inet.down == null ? 'warn' : iOk ? 'ok' : r.inet.down >= SD_MBPS ? 'warn' : 'bad',
      value: r.inet.down == null ? '—' : `${fmt(r.inet.down)} Mbps`,
      text: r.inet.down == null ? 'Não foi possível medir (bloqueado pela rede ou pelo browser).' : `Medido na Cloudflare · latência ${r.inet.ping == null ? '—' : `${Math.round(r.inet.ping)} ms`}.`,
    });
  }
  if (s?.myLimitMbps) checks.push({ id: 'limit', icon: Gauge, title: 'Limite por ecrã', level: s.myLimitMbps < SD_MBPS ? 'warn' : 'ok', value: `${fmt(s.myLimitMbps, 0)} Mbps`, text: 'Definido pelo administrador para cada vídeo.' });

  // veredito
  const inetDown = r.inet?.down;
  let verdict, title, text;
  const slow = dl == null || dl < SD_MBPS;
  const meh = dl != null && dl < HD_MBPS;
  const unstable = p.loss > 0 || p.jitter > 40 || (p.avg ?? 999) > 150;
  if (busy) {
    verdict = 'server'; title = 'O problema parece estar no servidor';
    text = 'O servidor está sobrecarregado neste momento. Não é da tua rede — tenta daqui a pouco ou avisa o administrador.';
  } else if (slow || meh) {
    if (inetDown != null && inetDown >= Math.max(HD_MBPS, (dl || 0) * 3)) {
      verdict = 'path'; title = 'A tua internet está boa — a ligação ao servidor é que é lenta';
      text = `Na Cloudflare tens ${fmt(inetDown)} Mbps, mas do servidor só chegam ${fmt(dl)} Mbps. O mais provável é a ligação do servidor à internet (upload de casa do administrador) ou o caminho entre os dois.`;
    } else if (inetDown != null && inetDown < HD_MBPS) {
      verdict = 'user'; title = 'O problema parece estar na tua rede';
      text = `A tua internet também está lenta em geral (${fmt(inetDown)} Mbps). Experimenta aproximar-te do router, usar cabo ou reiniciar o router.`;
    } else {
      verdict = 'slow'; title = slow ? 'Ligação ao servidor lenta' : 'Ligação ao servidor razoável';
      text = 'Não deu para comparar com a internet em geral. Se outros sites também estiverem lentos, o problema é da tua rede; se não, avisa o administrador.';
    }
  } else if (unstable) {
    const inetBad = r.inet?.ping != null && r.inet.ping > 100;
    verdict = inetBad ? 'user' : 'unstable'; title = 'Ligação instável';
    text = inetBad ? 'A latência é alta também para a internet em geral — normalmente é Wi-Fi fraco ou rede ocupada em casa.' : 'Há variação ou pedidos perdidos até ao servidor. Se usas Wi-Fi, experimenta cabo ou aproxima-te do router.';
  } else {
    verdict = 'ok'; title = 'Está tudo bem';
    text = 'A tua ligação e o servidor estão bons. Se um vídeo concreto der problemas, avisa o administrador indicando qual.';
  }
  return { checks, verdict, title, text };
}

const LEVEL = { ok: { icon: CheckCircle2, cls: 'ok' }, warn: { icon: AlertTriangle, cls: 'warn' }, bad: { icon: XCircle, cls: 'bad' } };
const VERDICT_LEVEL = { ok: 'ok', slow: 'warn', unstable: 'warn', path: 'bad', server: 'bad', user: 'bad' };

export default function Network() {
  const [phase, setPhase] = useState(null); // null | ping | down | up | inet | server | done | error
  const [step, setStep] = useState('');
  const [live, setLive] = useState(null);   // velocímetro durante o download
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [withInet, setWithInet] = useState(true);
  const running = phase && phase !== 'done' && phase !== 'error';
  const cancel = useRef(false);

  useEffect(() => () => { cancel.current = true; }, []);

  async function run() {
    cancel.current = false;
    setErr(''); setRes(null); setLive(null);
    const r = { client: clientName(), conn: navigator.connection?.effectiveType ? `${navigator.connection.type && navigator.connection.type !== 'unknown' ? `${navigator.connection.type} · ` : ''}${navigator.connection.effectiveType}` : null };
    try {
      setPhase('server'); setStep('Estado do servidor…');
      r.server = await api('/net/status').catch(() => null);

      setPhase('ping');
      r.ping = await pingSeries(`${API_BASE}/net/ping`, 15, hdr(), (i, n) => setStep(`Latência ${i}/${n}…`));
      if (cancel.current) return;

      setPhase('down'); setStep('Download…');
      const first = await downloadMbps(`${API_BASE}/net/down?mb=2`, hdr(), setLive);
      const mb = Math.max(3, Math.min(40, Math.round((first / 8) * 5))); // ~5 s
      r.down = await downloadMbps(`${API_BASE}/net/down?mb=${mb}`, hdr(), setLive);
      setLive(r.down);
      if (cancel.current) return;

      setPhase('up'); setStep('Envio…');
      try { r.up = await uploadMbps(r.down > 50 ? 8 : 3, r.ping.min); } catch { r.up = null; }

      if (withInet) {
        setPhase('inet'); setStep('Internet em geral (Cloudflare)…');
        try {
          const ip = await pingSeries(`${CF}?bytes=0`, 6, undefined);
          const d = await downloadMbps(`${CF}?bytes=${Math.max(5, Math.min(40, Math.round((r.down / 8) * 4))) * 1e6}`, undefined);
          r.inet = { ping: ip.avg, down: d };
        } catch { r.inet = { ping: null, down: null }; }
      }

      setPhase('server'); setStep('Estado do servidor…');
      const s2 = await api('/net/status').catch(() => null);
      if (s2) r.server = s2;

      const dg = diagnose(r);
      setRes({ ...r, ...dg, at: new Date() });
      setPhase('done');
      api('/net/report', { method: 'POST', body: { ...r, verdict: dg.verdict } }).catch(() => {});
    } catch (e) {
      setErr(e.message);
      setPhase('error');
    }
  }

  const V = res ? LEVEL[VERDICT_LEVEL[res.verdict]] : null;
  return (
    <main className="page net-page">
      <div className="page-top"><h1>Teste de rede</h1></div>
      <p className="muted lead">Se os vídeos param ou demoram a começar, este teste ajuda a perceber se o problema está na tua rede, no caminho até ao servidor ou no próprio servidor. Demora uns 20 segundos e gasta cerca de 50–100 MB.</p>

      <div className="net-start">
        <button className="btn btn-red btn-lg" onClick={run} disabled={running}>
          {running ? <span className="net-spin" /> : res ? <RotateCcw size={18} /> : <Play size={18} />}
          {running ? step : res ? 'Testar outra vez' : 'Começar o teste'}
        </button>
        <label className="net-opt small muted">
          <input type="checkbox" checked={withInet} disabled={running} onChange={(e) => setWithInet(e.target.checked)} />
          Comparar com a internet em geral (Cloudflare)
        </label>
      </div>

      {running && (
        <div className="net-live">
          <Gauge size={28} />
          <div>
            <div className="net-live-num">{phase === 'down' && live != null ? `${fmt(live)} Mbps` : phase === 'ping' ? '…' : ''}</div>
            <div className="small muted">{step}</div>
          </div>
        </div>
      )}
      {err && <div className="page-msg small"><p>{err}</p></div>}

      {res && (
        <>
          <div className={`net-verdict ${V.cls}`}>
            <V.icon size={30} />
            <div>
              <h2>{res.title}</h2>
              <p>{res.text}</p>
            </div>
          </div>
          <div className="net-grid">
            {res.checks.map((c) => {
              const L = LEVEL[c.level];
              return (
                <div key={c.id} className={`net-card ${L.cls}`}>
                  <div className="net-card-top"><c.icon size={17} /><span>{c.title}</span><L.icon size={16} className="net-lvl" /></div>
                  <div className="net-card-val">{c.value}</div>
                  <div className="small muted">{c.text}</div>
                </div>
              );
            })}
          </div>
          <p className="small muted net-foot">
            <Wifi size={13} /> {res.client}{res.conn ? ` · ${res.conn}` : ''} · {res.at.toLocaleTimeString('pt-PT')}. O resultado fica visível para o administrador (sem o teu IP), para ajudar a resolver problemas.
          </p>
        </>
      )}
    </main>
  );
}
