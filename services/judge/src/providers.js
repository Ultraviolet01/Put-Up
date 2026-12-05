/**
 * One call per model vendor. Each returns the model's text reply, or throws an Error with a code.
 * Keys come from the environment variable named in the judge's config, never from the repo.
 * Defaults point at each vendor's own API. ANTHROPIC_BASE_URL and friends are ignored on purpose:
 * a judge talks to the vendor it is labelled with, or to the baseUrl written in its config.
 */
const coded = (code, message) => Object.assign(new Error(message || code), { code });

export const KINDS = {
  anthropic: { // no temperature unless cfg.temperature is set: Haiku 5.5 answers 400 "temperature is deprecated for this model"
    base: 'https://api.anthropic.com',
    request: (cfg, key, { system, user }) => ({
      url: `${cfg.baseUrl || KINDS.anthropic.base}/v1/messages`,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: { model: cfg.model, max_tokens: cfg.maxTokens || 1500 /* Haiku 5.5 thinks first, and thinking tokens count: at 400 it often returned no text */, ...(cfg.temperature === undefined ? {} : { temperature: cfg.temperature }), system, messages: [{ role: 'user', content: user }] },
    }),
    reply: (j) => j?.content?.filter((c) => c.type === 'text').map((c) => c.text).join('') ?? '',
  },
  openai: { // also OpenRouter, Groq, Mistral, xAI: anything that speaks chat completions. Set baseUrl.
    base: 'https://api.openai.com/v1',
    request: (cfg, key, { system, user }) => ({
      url: `${cfg.baseUrl || KINDS.openai.base}/chat/completions`,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: { model: cfg.model, [cfg.tokenParam || 'max_completion_tokens']: cfg.maxTokens || 400, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], ...(cfg.temperature === undefined ? {} : { temperature: cfg.temperature }) },
    }),
    reply: (j) => j?.choices?.[0]?.message?.content ?? '',
  },
  gemini: {
    base: 'https://generativelanguage.googleapis.com/v1beta',
    request: (cfg, key, { system, user, json }) => ({
      url: `${cfg.baseUrl || KINDS.gemini.base}/models/${encodeURIComponent(cfg.model)}:generateContent`,
      headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { temperature: 0, maxOutputTokens: cfg.maxTokens || 1024 /* thinking tokens count against this */, ...(json ? { responseMimeType: 'application/json' } : {}) } }, // JSON mode only where we ask for JSON (link-to-claim)
    }),
    reply: (j) => j?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '',
  },
};

/** cfg: { id, provider, kind, model, keyEnv?, key?, baseUrl? } */
export async function askModel(cfg, prompt, { fetchImpl = fetch, env = process.env, timeoutMs = 45_000, retries = 3, retryDelayMs = 3000 } = {}) {
  const kind = KINDS[cfg.kind];
  if (!kind) throw coded('unknown_kind', `unknown judge kind ${cfg.kind}`);
  if (!cfg.model) throw coded('no_model', `judge ${cfg.id} has no model set`);
  const key = cfg.key ?? (cfg.keyEnv ? env[cfg.keyEnv] : undefined);
  if (!key) throw coded('no_key', `no API key for judge ${cfg.id} (set ${cfg.keyEnv})`);
  const { url, headers, body } = kind.request(cfg, key, prompt);
  let res, text;
  for (let attempt = 0; ; attempt++) { // rate limits (429) and overload (503) are retried with growing waits; real errors are not
    try { res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) }); }
    catch (e) { throw coded(e.name === 'TimeoutError' ? 'timeout' : 'network', `${cfg.provider}: ${e.message}`); }
    text = await res.text();
    if ((res.status === 429 || res.status === 503) && attempt < retries) { await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1))); continue; }
    break;
  }
  if (!res.ok) throw coded('http_' + res.status, `${cfg.provider} answered ${res.status}: ${text.slice(0, 160).replace(key, '***')}`);
  let json; try { json = JSON.parse(text); } catch { throw coded('bad_reply', `${cfg.provider} sent a reply that is not JSON`); }
  const out = kind.reply(json);
  if (!out) throw coded('empty_reply', `${cfg.provider} sent an empty reply`);
  return out;
}
