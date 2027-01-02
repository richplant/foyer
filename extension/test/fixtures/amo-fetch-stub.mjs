// Preloaded into scripts/amo-signed.mjs by amo-signed.test.js: answers its fetches from AMO_STUB (JSON).
const stub = JSON.parse(process.env.AMO_STUB);
globalThis.fetch = async (url) => {
  if (String(url).includes('/downloads/')) return { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode('PK-signed').buffer };
  return { ok: stub.status < 300, status: stub.status, json: async () => stub.body };
};
