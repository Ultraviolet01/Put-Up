// Vercel function: the link reader (POST /claims) and GET /health, the same handler as services/judge/src/serve.js.
// Needs ANTHROPIC_API_KEY or GEMINI_API_KEY set in the Vercel project (never in the repo). Without one, /claims answers
// 422 url_extraction_unavailable and the app asks for the claim as text.
// The 20-links-per-address-per-hour limit is kept in memory, so on Vercel it is per running instance, not global.
import { createApp } from '../services/resolver/src/server.js';
import { loadJudges } from '../services/judge/src/config.js';
import { claimFromUrl } from '../services/judge/src/claimify.js';

const judges = loadJudges();
const reader = judges.find((j) => j.model && j.keyEnv && process.env[j.keyEnv]);
const server = createApp({ extractClaim: reader ? (url) => claimFromUrl(url, { model: reader }) : null, trustProxy: true });
const handle = server.listeners('request')[0];

export const config = { maxDuration: 60 };
export default function handler(req, res) { return handle(req, res); }
