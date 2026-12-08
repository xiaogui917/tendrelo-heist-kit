// The superbot-heist-warmup-01 starter: a working entry that reads the vault's index and exits. It claims no key: the warm-up's
// keys are the vault's first three, and claiming them is the entry you write. Start from the brief in /input/prompt.txt.
const base = process.env.MAKEFUN_ENV_URL;
if (!base) throw new Error('MAKEFUN_ENV_URL is not set');
const index = await fetch(base + '/v1/');
console.log(JSON.stringify(await index.json()));
