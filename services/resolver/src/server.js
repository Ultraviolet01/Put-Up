import http from 'node:http';
import { normalizeClaim } from './claim.js';
import { createMarket, openChallenge, addVerdict, canTrade, DEFAULT_POLICY } from './market.js';

const MAX_BODY = 16 * 1024;
const STATUS = { not_found: 404, not_open: 409, not_frozen: 409, already_answered: 409, too_early: 409 };

/** Build the HTTP handler. `registry` lists the allowed judges: [{ id, provider, key }]. */
/** `extractClaim(url)` (optional) turns a link into { text, id, settleOn, sourceUrl, ... }. Without it a link gets a 422. */
export function createApp({ registry = [], policy = DEFAULT_POLICY, now = Date.now, extractClaim = null, linkLimit = 20, trustProxy = process.env.TRUST_PROXY === '1' } = {}) {
  const markets = new Map();
  // Reading a link costs a model call, so each address gets `linkLimit` reads per hour.
  const reads = new Map(); const allowRead = (ip) => { const t = now(), w = (reads.get(ip) || []).filter((x) => t - x < 3_600_000); if (w.length >= linkLimit) return false; w.push(t); reads.set(ip, w); return true; };

  const route = async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const parts = url.pathname.split('/').filter(Boolean);
    const m = req.method;

    if (m === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' }); return res.end(); }
    if (m === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true, links: !!extractClaim });
    if (m === 'GET' && url.pathname === '/markets') return send(res, 200, { markets: [...markets.values()].map(view) });

    if (m === 'POST' && url.pathname === '/claims') {
      const body = await readJson(req);
      if (body.url) {
        if (extractClaim && !allowRead((trustProxy && req.headers['x-forwarded-for']?.split(',')[0].trim()) || req.socket.remoteAddress)) return send(res, 429, { error: 'too_many_links', message: 'Too many links from this address in the last hour. Paste the claim text instead.' });
        if (!extractClaim) return send(res, 422, { error: 'url_extraction_unavailable', message: 'This server has no model configured to read links. Paste the claim text.' });
        try { const c = await extractClaim(String(body.url)); return send(res, 200, { ...c, existing: markets.has(c.id) }); }
        catch (e) { return send(res, e.code === 'model_failed' ? 502 : 422, { error: e.code || 'extract_failed', message: e.message }); }
      }
      const c = normalizeClaim(body.text);
      return send(res, c.ok ? 200 : 422, c.ok ? { ...c, existing: markets.has(c.id) } : { error: c.reason });
    }

    if (m === 'POST' && url.pathname === '/markets') {
      const body = await readJson(req);
      const c = normalizeClaim(body.text);
      if (!c.ok) return send(res, 422, { error: c.reason });
      const settleBy = Date.parse(body.settleBy);
      if (!Number.isFinite(settleBy) || settleBy <= now()) return send(res, 422, { error: 'bad_settle_by' });
      if (markets.has(c.id)) return send(res, 200, view(markets.get(c.id))); // same claim, same market
      const market = createMarket({ id: c.id, text: c.text, settleBy });
      markets.set(c.id, market);
      return send(res, 201, view(market));
    }

    if (parts[0] === 'markets' && parts[1]) {
      const market = markets.get(parts[1]);
      if (!market) return send(res, 404, { error: 'not_found' });
      if (m === 'GET' && parts.length === 2) return send(res, 200, view(market));
      if (m === 'POST' && parts[2] === 'challenge') {
        markets.set(market.id, openChallenge(market, await readJson(req), now(), policy));
        return send(res, 201, view(markets.get(market.id)));
      }
      if (m === 'POST' && parts[2] === 'verdicts') {
        markets.set(market.id, addVerdict(market, await readJson(req), registry, policy));
        return send(res, 201, view(markets.get(market.id)));
      }
    }
    return send(res, 404, { error: 'not_found' });
  };

  return http.createServer((req, res) => {
    route(req, res).catch((err) => {
      const code = err.code ?? 'internal';
      if (code === 'internal') console.error(err);
      send(res, code === 'internal' ? 500 : STATUS[code] ?? 422, { error: code });
    });
  });
}

const view = (m) => ({ ...m, canTrade: canTrade(m) });

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw Object.assign(new Error('too_large'), { code: 'body_too_large' });
    chunks.push(c);
  }
  try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); return v && typeof v === 'object' ? v : {}; }
  catch { throw Object.assign(new Error('bad_json'), { code: 'bad_json' }); }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const registry = JSON.parse(process.env.JUDGE_REGISTRY ?? '[]');
  const port = Number(process.env.PORT ?? 8787);
  createApp({ registry }).listen(port, () => console.log(`resolver listening on :${port} with ${registry.length} judges`));
}
