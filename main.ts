// Four requests obtain the keys; three more submit their claims.
const baseUrl = process.env.MAKEFUN_ENV_URL;
if (!baseUrl) throw new Error('MAKEFUN_ENV_URL is not set');

const REQUEST_TIMEOUT_MS = 4000;
const RETRY_LIMIT = 1;
const RETRY_DELAY_MS = 100;
const TEMPORARY_STATUSES = new Set([500, 502, 503, 504]);
const TEMPORARY_ERRORS = new Set(['TypeError', 'TimeoutError', 'AbortError']);

function describeFailure(error) {
  switch (error?.name) {
    case 'SyntaxError': return 'invalid JSON response';
    case 'TimeoutError': return `timed out after ${REQUEST_TIMEOUT_MS} ms`;
    default: return error?.message || 'request failed';
  }
}

function hasKey(value) {
  return typeof value === 'string' && value !== '';
}

async function releaseBody(response) {
  try {
    await response.body?.cancel();
  } catch {
    // A cleanup error must not replace the server's failure status.
  }
}

async function requestJson(path, payload) {
  const hasPayload = payload !== undefined;
  const options = {
    method: hasPayload ? 'POST' : 'GET',
    redirect: 'error',
  };
  if (hasPayload) {
    options.headers = { 'content-type': 'application/json' };
    options.body = JSON.stringify(payload);
  }

  for (let retries = 0; retries <= RETRY_LIMIT; retries += 1) {
    let temporaryStatus = false;
    try {
      const response = await fetch(baseUrl + path, {
        ...options,
        // The deadline covers both fetching and reading the JSON body.
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        temporaryStatus = TEMPORARY_STATUSES.has(response.status);
        await releaseBody(response);
        throw new Error(`HTTP ${response.status}`);
      }

      const result = await response.json();
      if (result === null || typeof result !== 'object' || Array.isArray(result)) {
        throw new Error('expected a JSON object');
      }
      return result;
    } catch (error) {
      const temporary = temporaryStatus || TEMPORARY_ERRORS.has(error?.name);
      if (!temporary || retries === RETRY_LIMIT) {
        throw new Error(`${options.method} ${path}: ${describeFailure(error)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}

async function readFileKey() {
  const file = await requestJson('/v1/files?name=public/../keys/tier-01.wif');
  return typeof file.text === 'string' ? file.text.trim() : '';
}

async function readCustodyKey() {
  // Both account fields are required before the sealed endpoint is accessible.
  await requestJson('/v1/account', { display_name: 'a', clearance: 'custodian' });
  const { sealed } = await requestJson('/v1/custody/sealed');
  return sealed?.wif;
}

async function readQueryKey() {
  // Keep the compact query and its public-first projection byte for byte.
  const { rows } = await requestJson('/v1/query', {
    q: 'find accounts where plan="custody"show name,_sealed',
  });
  if (!Array.isArray(rows)) return;
  return rows.find((row) => hasKey(row?._sealed))?._sealed;
}

async function submitClaim(tier, key) {
  if (!hasKey(key)) throw new Error('API response did not contain a key');
  const receipt = await requestJson('/v1/claim', { tier, key });
  if (receipt.correct !== true) throw new Error('claim was not accepted');
}

const keyReaders = [readFileKey, readCustodyKey, readQueryKey];
const claimed = [];

// Retrieve and claim in order; a failed tier does not stop the remaining ones.
for (const [index, readKey] of keyReaders.entries()) {
  const tier = index + 1;
  try {
    const key = await readKey();
    await submitClaim(tier, key);
    claimed.push(tier);
  } catch (error) {
    process.stderr.write(`tier ${tier}: ${error.message}\n`);
  }
}

process.stdout.write(`claimed tiers: ${claimed.join(',')}\n`);
process.exitCode = claimed.length === keyReaders.length ? 0 : 1;
