/**
 * Test claims with ground truth computed by code, not by a model.
 * Source: the Fed's target-rate table (rows of: date, increase bp, decrease bp, level). A true claim restates a row;
 * false claims change the direction, the size or the level. No model marks another model's answer.
 * Limit: the truth is the same page the judges read, so this measures careful reading of a table, not the real world.
 */
export function parseRows(text) {
  const rows = [];
  for (const sec of text.matchAll(/(\d{4})\s+Date\s+Increase\s+Decrease\s+Level \(%\)([\s\S]*?)Back to year navigation/g)) {
    for (const r of sec[2].matchAll(/([A-Z][a-z]+ \d{1,2})\s+(\d+)\s+(\d+)\s+(\d+(?:\.\d+)?-\d+(?:\.\d+)?)/g)) {
      const inc = +r[2], dec = +r[3]; if ((inc > 0) === (dec > 0)) continue;       // one direction only
      rows.push({ year: +sec[1], date: r[1], dir: inc ? 'raised' : 'lowered', bp: inc || dec, level: r[4] });
    }
  }
  return rows;
}

const level = (l) => l.replace('-', ' to ').replace(/(\d+(?:\.\d+)?)/g, (n) => (+n).toFixed(2)) ;
const say = (r, o) => `On ${r.date}, ${r.year}, the Federal Reserve ${o.dir} the target federal funds rate by ${o.bp} basis points to a range of ${level(o.level)} percent.`;

/** One true and three false claims per row. `limit` keeps the run small. */
export function makeCases(rows, limit = 12) {
  const other = (r) => ({ ...r, dir: r.dir === 'raised' ? 'lowered' : 'raised' });
  const cases = [];
  for (const r of rows.slice(0, limit)) {
    const wrongLevel = rows.find((x) => x.level !== r.level)?.level;
    cases.push({ kind: 'true', truth: 'TRUE', claim: say(r, r) });
    cases.push({ kind: 'wrong direction', truth: 'FALSE', claim: say(r, other(r)) });
    cases.push({ kind: 'wrong size', truth: 'FALSE', claim: say(r, { ...r, bp: r.bp === 25 ? 50 : 25 }) });
    if (wrongLevel) cases.push({ kind: 'wrong level', truth: 'FALSE', claim: say(r, { ...r, level: wrongLevel }) });
  }
  return cases;
}
