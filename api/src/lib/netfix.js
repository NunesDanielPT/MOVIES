/**
 * DNS mais robusto para os pedidos de saída (IMDb, API de filmes, Torznab, OpenSubtitles…).
 *
 * Em alguns servidores/contentores o resolver do sistema devolve EAI_AGAIN ("temporary failure
 * in name resolution"). Aqui: tenta primeiro o resolver do sistema; se falhar com erro de DNS,
 * pergunta diretamente aos servidores de DNS_SERVERS (por defeito 1.1.1.1 e 8.8.8.8).
 * Também prefere IPv4 (redes Docker sem IPv6 dão timeouts com AAAA).
 * Tem de ser importado antes de qualquer outro módulo que faça pedidos HTTP.
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import axios from 'axios';

dns.setDefaultResultOrder?.('ipv4first');

const DNS_ERRORS = new Set(['EAI_AGAIN', 'ENOTFOUND', 'ESERVFAIL', 'ETIMEOUT', 'ECONNREFUSED', 'EAI_FAIL']);
export const fallbackServers = (process.env.DNS_SERVERS || '1.1.1.1,8.8.8.8,9.9.9.9')
  .split(',').map((s) => s.trim()).filter(Boolean);

const resolver = new dns.promises.Resolver({ timeout: 4000, tries: 2 });
try { resolver.setServers(fallbackServers); } catch (e) { console.warn('[dns] DNS_SERVERS inválido:', e.message); }

// último resultado por host (para os logs/diagnóstico)
export const dnsInfo = new Map();
const cache = new Map(); // host → { addrs, until }

async function resolveFallback(hostname) {
  const hit = cache.get(hostname);
  if (hit && hit.until > Date.now()) return hit.addrs;
  let addrs = [];
  try { addrs = (await resolver.resolve4(hostname)).map((a) => ({ address: a, family: 4 })); } catch { /* tenta IPv6 */ }
  if (!addrs.length) addrs = (await resolver.resolve6(hostname)).map((a) => ({ address: a, family: 6 }));
  cache.set(hostname, { addrs, until: Date.now() + 5 * 60 * 1000 });
  return addrs;
}

export function lookup(hostname, options, callback) {
  if (typeof options === 'function') { callback = options; options = {}; }
  if (typeof options === 'number') options = { family: options };
  const t0 = Date.now();
  dns.lookup(hostname, options, (err, address, family) => {
    if (!err) {
      dnsInfo.set(hostname, { via: 'sistema', address: Array.isArray(address) ? address.map((a) => a.address) : [address], ms: Date.now() - t0, at: new Date().toISOString() });
      return callback(null, address, family);
    }
    if (!DNS_ERRORS.has(err.code)) return callback(err);
    resolveFallback(hostname)
      .then((addrs) => {
        if (!addrs.length) throw err;
        dnsInfo.set(hostname, { via: `fallback ${fallbackServers.join(', ')}`, systemError: err.code, address: addrs.map((a) => a.address), ms: Date.now() - t0, at: new Date().toISOString() });
        if (options.all) callback(null, addrs);
        else callback(null, addrs[0].address, addrs[0].family);
      })
      .catch((e2) => {
        dnsInfo.set(hostname, { via: 'falhou', systemError: err.code, fallbackError: e2.code || e2.message, ms: Date.now() - t0, at: new Date().toISOString() });
        err.message = `${err.message} (DNS do sistema: ${err.code}; DNS ${fallbackServers.join('/')}: ${e2.code || e2.message})`;
        callback(err);
      });
  });
}

// aplica a todos os pedidos de saída (axios usa os agentes globais e a opção lookup)
http.globalAgent = new http.Agent({ keepAlive: true, lookup });
https.globalAgent = new https.Agent({ keepAlive: true, lookup });
axios.defaults.lookup = lookup;

/** diagnóstico de um host: DNS do sistema vs fallback */
export async function diagnoseHost(hostname) {
  const out = { host: hostname };
  const t0 = Date.now();
  try {
    const r = await dns.promises.lookup(hostname, { all: true });
    out.system = { ok: true, address: r.map((x) => x.address), ms: Date.now() - t0 };
  } catch (e) {
    out.system = { ok: false, error: e.code || e.message, ms: Date.now() - t0 };
  }
  // nomes sem domínio (contentores, localhost) só existem no DNS interno do Docker
  if (!hostname.includes('.')) { out.fallback = null; return out; }
  const t1 = Date.now();
  try {
    const r = await resolver.resolve4(hostname);
    out.fallback = { ok: true, servers: fallbackServers, address: r, ms: Date.now() - t1 };
  } catch (e) {
    out.fallback = { ok: false, servers: fallbackServers, error: e.code || e.message, ms: Date.now() - t1 };
  }
  return out;
}
