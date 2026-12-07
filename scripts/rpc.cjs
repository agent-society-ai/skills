'use strict';

const { ethers } = require('../vendor/ethers.cjs');

const DEPLOYMENT = Object.freeze({
  creation: '0x6a373eaf51c141f5c690058a4a66f4b6740f7ba8770f9392f5cb92ea4325ba1a',
  number: 137590312,
  hash: '0xbe4ea5f472d228339e759399d026cdd1e3e5d7b956a5e8c2fe86c60f686e890f',
});
const BLAST = 'https://bsc-mainnet.public.blastapi.io/';
const PUBLIC_NODE = 'https://bsc-rpc.publicnode.com/';
const BNB_CHAIN = 'https://bsc-dataseed.bnbchain.org/';
const ON_FINALITY = 'https://bnb.api.onfinality.io/public';
const READ_METHODS = new Set([
  'eth_chainId', 'eth_blockNumber', 'eth_getBlockByNumber', 'eth_getCode',
  'eth_call', 'eth_getLogs', 'eth_getTransactionByHash', 'eth_getTransactionReceipt',
]);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function isReviewedDeployment(policy) {
  return policy?.creationTxHash?.toLowerCase() === DEPLOYMENT.creation
    && policy.deployedBlock === DEPLOYMENT.number;
}

function retryable(error) {
  // A deterministic EVM revert must reach ethers as-is, even if it has text matching a rate limit.
  if (error.code === 3 || /^execution reverted/i.test(error.message || '')) return false;
  const message = String(error.message || '');
  return [429, -32005, -32016].includes(error.code)
    || /rate limit|too many requests|quota|capacity|limit exceeded|server busy|time.?out|archive|missing trie|historical state|prun(ed|ing)|header not found|method not found/i.test(message);
}

function backoffMs(response) {
  const header = response.headers.get('retry-after');
  if (!header) return 1300;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.max(1300, ms) : 1300;
}

function validateRoot(url) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash || endpoint.pathname !== '/') {
    throw Error('Public HTTPS root RPC without credentials required');
  }
  return endpoint.href;
}

class SplitProvider extends ethers.JsonRpcProvider {
  constructor(url, policy, { fetchImpl = globalThis.fetch, pause = delay } = {}) {
    const primary = validateRoot(url);
    super(primary, 56, { staticNetwork: ethers.Network.from(56), cacheTimeout: -1, batchMaxCount: 1 });
    this.latest = [...new Set([primary, PUBLIC_NODE, BNB_CHAIN, BLAST, ON_FINALITY])];
    this.archive = [BLAST, ON_FINALITY];
    this.deployTag = ethers.toQuantity(policy.deployedBlock);
    this.fetchImpl = fetchImpl;
    this.pause = pause;
    this.endpoints = new Map();
    this.auditId = 0;
  }

  async request(url, payload, state) {
    if (state.rejected) throw Error(state.rejected);
    if (Date.now() < state.cooldownUntil) throw Error('temporarily rate-limited or unavailable');
    for (let attempt = 0; attempt < 2; attempt++) {
      await this.pause(Math.max(0, state.lastStart + state.spacing - Date.now()));
      state.lastStart = Date.now();
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (response.status === 429) {
        await response.body?.cancel();
        const wait = backoffMs(response);
        state.cooldownUntil = Date.now() + wait;
        if (attempt === 0 && wait <= 2500) {
          await this.pause(wait);
          continue;
        }
        throw Error('HTTP 429 rate limit');
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw Error('HTTP ' + response.status);
      }
      const json = await response.json();
      const hasResult = Object.hasOwn(json || {}, 'result');
      const hasError = Number.isInteger(json?.error?.code) && typeof json.error.message === 'string';
      if (json?.jsonrpc !== '2.0' || json.id !== payload.id || Array.isArray(json) || hasResult === hasError) {
        throw Error('invalid JSON-RPC response');
      }
      if (!hasError || !retryable(json.error)) return json;
      if ([429, -32005, -32016].includes(json.error.code) ||
          /rate limit|too many requests|quota/i.test(json.error.message)) {
        state.cooldownUntil = Date.now() + 1300;
        if (attempt === 0) {
          await this.pause(1300);
          continue;
        }
      }
      throw Error('JSON-RPC ' + json.error.code + ' unavailable');
    }
  }

  useEndpoint(url, payload) {
    let state = this.endpoints.get(url);
    if (!state) {
      state = { queue: Promise.resolve(), lastStart: 0, cooldownUntil: 0, spacing: this.archive.includes(url) ? 450 : 0 };
      this.endpoints.set(url, state);
    }
    // Serialize archive requests and share one verification per active endpoint across concurrent reads.
    const job = state.queue.then(async () => {
      if (!state.verified) {
        const proof = async (method, params) => {
          const response = await this.request(url, {jsonrpc:'2.0', id:1000000000 + ++this.auditId, method, params}, state);
          if (response.error) throw Error('endpoint verification failed for ' + method);
          return response.result;
        };
        if (await proof('eth_chainId', []) !== '0x38') {
          state.rejected = 'wrong network (Chain 56 required)';
          throw Error(state.rejected);
        }
        const block = await proof('eth_getBlockByNumber', [this.deployTag, false]);
        if (!block || block.number !== this.deployTag || block.hash?.toLowerCase() !== DEPLOYMENT.hash) {
          state.rejected = 'reviewed deployment block hash mismatch';
          throw Error(state.rejected);
        }
        state.verified = true;
      }
      try {
        return await this.request(url, payload, state);
      } catch (error) {
        state.cooldownUntil = Math.max(state.cooldownUntil, Date.now() + 1300);
        throw error;
      }
    });
    state.queue = job.catch(() => {});
    return job;
  }

  async _send(payload) {
    if (Array.isArray(payload) || !READ_METHODS.has(payload.method)) {
      throw Error('Write/account/signing RPC blocked');
    }
    const isHistoricalState = ['eth_call', 'eth_getCode'].includes(payload.method) &&
      payload.params.at(-1) === this.deployTag;
    const endpoints = isHistoricalState ? this.archive : this.latest;
    const failures = [];
    for (const url of endpoints) {
      try {
        const json = await this.useEndpoint(url, payload);
        // Some providers return an empty string for this known creation transaction's null recipient.
        // The adapter still verifies the full creation input, successful receipt, both actors and block.
        if (payload.method === 'eth_getTransactionByHash' &&
            String(payload.params[0]).toLowerCase() === DEPLOYMENT.creation &&
            json.result?.hash?.toLowerCase() === DEPLOYMENT.creation && json.result.to === '') {
          return [{ ...json, result: { ...json.result, to: null } }];
        }
        return [json];
      } catch (error) {
        failures.push(new URL(url).hostname + ': ' + error.message);
      }
    }
    throw Error('No verified public Chain 56 RPC could serve ' + payload.method +
      ' (' + (isHistoricalState ? 'deployment history' : 'current data') + '): ' + failures.join('; '));
  }
}

module.exports = { DEPLOYMENT, SplitProvider, isReviewedDeployment };
