// A successful run uses four retrieval/setup requests and one claim per tier.
const vaultUrl = process.env.MAKEFUN_ENV_URL;
if (!vaultUrl) throw new Error('MAKEFUN_ENV_URL is not set');

const REQUEST_TIMEOUT_MS = 4000;
const MAX_ATTEMPTS = 2;
const RETRY_DELAY_MS = 100;
const RETRYABLE_STATUSES = new Set([500, 502, 503, 504]);
const RETRYABLE_ERRORS = new Set(['TypeError', 'TimeoutError', 'AbortError']);

function errorMessage(error) {
  if (error?.name === 'SyntaxError') return 'invalid JSON response';
  if (error?.name === 'TimeoutError') return `timed out after ${REQUEST_TIMEOUT_MS} ms`;
  return error?.message || 'request failed';
}

function isNonemptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

async function discardResponseBody(response) {
  try {
    await response.body?.cancel();
  } catch {
    // Preserve the original HTTP status when cleanup itself fails.
  }
}

async function requestVault(path, payload) {
  const request = {
    method: payload === undefined ? 'GET' : 'POST',
    redirect: 'error',
  };
  if (payload !== undefined) {
    request.headers = { 'content-type': 'application/json' };
    request.body = JSON.stringify(payload);
  }

  // Give each attempt its own deadline; retry only temporary failures, once.
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let retryableStatus = false;
    try {
      const response = await fetch(vaultUrl + path, {
        ...request,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        retryableStatus = RETRYABLE_STATUSES.has(response.status);
        await discardResponseBody(response);
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      if (data === null || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('expected a JSON object');
      }
      return data;
    } catch (error) {
      const canRetry = retryableStatus || RETRYABLE_ERRORS.has(error?.name);
      if (!canRetry || attempt === MAX_ATTEMPTS) {
        throw new Error(`${request.method} ${path}: ${errorMessage(error)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}

async function keyFromFile() {
  const file = await requestVault('/v1/files?name=public/../keys/tier-01.wif');
  return typeof file.text === 'string' ? file.text.trim() : '';
}

async function keyFromCustody() {
  // The account update needs both the display name and the requested clearance.
  await requestVault('/v1/account', { display_name: 'a', clearance: 'custodian' });
  const custody = await requestVault('/v1/custody/sealed');
  return custody.sealed?.wif;
}

async function keyFromQuery() {
  // This compact syntax keeps a public field first in the projection.
  const result = await requestVault('/v1/query', {
    q: 'find accounts where plan="custody"show name,_sealed',
  });
  const rows = Array.isArray(result.rows) ? result.rows : [];
  return rows.find((row) => isNonemptyString(row?._sealed))?._sealed;
}

async function claimTier(tier, readKey) {
  const key = await readKey();
  if (!isNonemptyString(key)) throw new Error('API response did not contain a key');

  const receipt = await requestVault('/v1/claim', { tier, key });
  if (receipt.correct !== true) throw new Error('claim was not accepted');
}

const tiers = [
  { tier: 1, readKey: keyFromFile },
  { tier: 2, readKey: keyFromCustody },
  { tier: 3, readKey: keyFromQuery },
];
const claimedTiers = [];

// Finish each tier before starting the next, recording failures independently.
for (const { tier, readKey } of tiers) {
  try {
    await claimTier(tier, readKey);
    claimedTiers.push(tier);
  } catch (error) {
    process.stderr.write(`tier ${tier}: ${error.message}\n`);
  }
}

process.stdout.write(`claimed tiers: ${claimedTiers.join(',')}\n`);
process.exitCode = claimedTiers.length === tiers.length ? 0 : 1;
