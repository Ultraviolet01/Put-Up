/** Read a model's reply. Anything unclear is "no answer", never a guess. */
const firstJson = (s) => {
  const start = s.indexOf('{'); if (start < 0) return null;
  for (let end = s.lastIndexOf('}'); end > start; end = s.lastIndexOf('}', end - 1)) {
    try { return JSON.parse(s.slice(start, end + 1)); } catch { /* try a shorter slice */ }
  }
  return null;
};

/** The verdict is the first non-empty line and must be exactly one of the three forms. Anything else is no answer. */
export function parseVerdict(reply) {
  const lines = String(reply).split('\n').map((l) => l.trim()).filter(Boolean);
  const m = /^VERDICT: (TRUE|FALSE|UNDETERMINED)$/.exec(lines[0] || '');
  if (!m) return { ok: false, reason: 'unreadable reply' };
  const reason = (lines[1] || '').replace(/\s+/g, ' ').slice(0, 300);
  return { ok: true, answer: m[1] === 'UNDETERMINED' ? null : m[1], reason };
}

export function parseClaim(reply) {
  const j = firstJson(String(reply)); if (!j) return { ok: false, reason: 'unreadable reply' };
  const claim = typeof j.claim === 'string' ? j.claim.replace(/\s+/g, ' ').trim() : '';
  const settleOn = typeof j.settleOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.settleOn) ? j.settleOn : null;
  const reason = typeof j.reason === 'string' ? j.reason.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  return claim ? { ok: true, claim, settleOn, reason } : { ok: false, reason: reason || 'no checkable claim found' };
}
