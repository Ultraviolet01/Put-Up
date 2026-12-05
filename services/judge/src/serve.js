import { createApp } from '../../resolver/src/server.js';
import { loadJudges, loadJudgeKeys, registryFor } from './config.js';
import { claimFromUrl } from './claimify.js';

/** The resolver with real judges' public keys and link-to-claim switched on. PORT defaults to 8787. */
const judges = loadJudges(), keys = loadJudgeKeys(judges);
const reader = judges.find((j) => j.model && j.keyEnv && process.env[j.keyEnv]); // first judge that has a key and a model
const extractClaim = reader ? (url) => claimFromUrl(url, { model: reader }) : null;
const port = Number(process.env.PORT ?? 8787);
createApp({ registry: registryFor(judges, keys), extractClaim }).listen(port, () => {
  console.log(`resolver on :${port}. judges: ${judges.map((j) => `${j.provider}${j.model && process.env[j.keyEnv] ? '' : ' (no key or model: will not answer)'}`).join(', ')}.`);
  console.log(extractClaim ? `links are read by ${reader.provider} ${reader.model}` : 'link-to-claim is off: no judge has both a key and a model');
});
