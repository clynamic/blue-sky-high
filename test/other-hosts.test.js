const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "..", "other-hosts.js"), "utf8");
const blobUrl =
  "https://bsky.social/xrpc/com.atproto.sync.getBlob?did=did:plc:artist&cid=bafyimage";

function loadHostedOn(serviceEndpoint, { lookupOk = true } = {}) {
  const didDocument = {
    service: [
      { id: "#atproto_labeler", serviceEndpoint: "https://labeler.example" },
      { id: "#atproto_pds", serviceEndpoint },
    ],
  };
  const fetch = async (url) => ({
    ok: lookupOk && url === "https://plc.directory/did:plc:artist",
    json: async () => didDocument,
  });
  const setTimeout = () => {};
  const context = { location: { href: blobUrl }, URL, fetch, AbortController, setTimeout };
  vm.runInNewContext(script, context);
  const loaded = [];
  const showMedia = async (src) => {
    loaded.push(src);
  };
  return { show: () => context.showFromOtherHost(showMedia), loaded };
}

test("shows the file from the account's server when that server is outside Bluesky", async () => {
  const page = loadHostedOn("https://evilbsky.network");
  await page.show();
  assert.deepEqual(page.loaded, [
    "https://evilbsky.network/xrpc/com.atproto.sync.getBlob?did=did:plc:artist&cid=bafyimage",
  ]);
});

test("turns down an account whose server belongs to Bluesky", async () => {
  for (const server of ["https://bsky.social", "https://pholiota.us-west.host.bsky.network"]) {
    const page = loadHostedOn(server);
    await assert.rejects(page.show());
    assert.deepEqual(page.loaded, [], server);
  }
});

test("turns down an account whose server is a local address", async () => {
  for (const server of ["https://localhost:631", "https://192.168.1.1", "https://[::1]"]) {
    const page = loadHostedOn(server);
    await assert.rejects(page.show());
    assert.deepEqual(page.loaded, [], server);
  }
});

test("turns down an account whose record does not load", async () => {
  const page = loadHostedOn("https://pds.example", { lookupOk: false });
  await assert.rejects(page.show());
  assert.deepEqual(page.loaded, []);
});

test(
  "turns down an account whose record takes longer than 10 seconds to load",
  { timeout: 2000 },
  async () => {
    const timers = [];
    const setTimeout = (run, ms) => timers.push({ run, ms });
    const passTime = (ms) =>
      timers.filter((timer) => timer.ms <= ms).forEach((timer) => timer.run());
    const fetch = (url, { signal }) =>
      new Promise((resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      );
    const context = { location: { href: blobUrl }, URL, fetch, AbortController, setTimeout };
    vm.runInNewContext(script, context);
    const loaded = [];
    let settled = false;
    const shown = context.showFromOtherHost(async (src) => loaded.push(src));
    shown.catch(() => {}).finally(() => (settled = true));
    await new Promise(setImmediate);
    passTime(9999);
    await new Promise(setImmediate);
    assert.equal(settled, false);
    passTime(10000);
    await assert.rejects(shown);
    assert.deepEqual(loaded, []);
  },
);
