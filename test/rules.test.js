const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const rules = require("../rules.json");
const { host_permissions: hostPermissions } = require("../manifest.json");

const sampleDid = "did:plc:o55tuozxhqspgx6lz4rhxopc";
const sampleCid = "bafkreiezt3vadij5ksnwj7edfderpss6jolauavs54x73euzm5yor6b46e";
const sampleBlob = `https://bsky.social/xrpc/com.atproto.sync.getBlob?did=${sampleDid}&cid=${sampleCid}`;

const videoDid = "did%3Aplc%3Ana5y3i342ylztepuaf5jp2cq";
const videoCid = "bafkreichhstfi7ginpnok6kqmmhspi5luun5dawdkyxkv5uytiil2nsddy";
const videoBlob = `https://bsky.social/xrpc/com.atproto.sync.getBlob?did=${videoDid}&cid=${videoCid}`;

function filterFlags(condition) {
  return condition.isUrlFilterCaseSensitive ? "" : "i";
}

const modelledKeys = new Set([
  "regexFilter",
  "urlFilter",
  "isUrlFilterCaseSensitive",
  "requestDomains",
  "resourceTypes",
  "responseHeaders",
  "excludedResponseHeaders",
]);

function matchesCondition(condition, url, answer) {
  const unmodelled = Object.keys(condition).filter((key) => !modelledKeys.has(key));
  if (unmodelled.length) {
    throw new Error(`condition keys ${unmodelled.join(", ")} are not modelled by this simulation`);
  }
  const host = new URL(url).hostname;
  if (
    condition.regexFilter &&
    !new RegExp(condition.regexFilter, filterFlags(condition)).test(url)
  ) {
    return false;
  }
  if (condition.urlFilter && /[*|^]/.test(condition.urlFilter)) {
    throw new Error(
      `urlFilter ${condition.urlFilter} uses pattern syntax this simulation does not model`,
    );
  }
  if (condition.urlFilter && !url.toLowerCase().includes(condition.urlFilter.toLowerCase())) {
    return false;
  }
  if (
    condition.requestDomains &&
    !condition.requestDomains.some((domain) => host === domain || host.endsWith(`.${domain}`))
  ) {
    return false;
  }
  const { responseHeaders: needed = [], excludedResponseHeaders: excluded = [] } = condition;
  if (needed.length > 0 && !needed.some(({ header }) => header in answer)) {
    return false;
  }
  if (excluded.some(({ header, values }) => values.includes(answer[header]))) {
    return false;
  }
  return true;
}

function redirectFor(url) {
  const rule = rules.find(
    (candidate) =>
      candidate.action.type === "redirect" && matchesCondition(candidate.condition, url),
  );
  if (!rule) {
    return null;
  }
  return url.replace(
    new RegExp(rule.condition.regexFilter, filterFlags(rule.condition)),
    rule.action.redirect.regexSubstitution.replace(/\\(\d)/g, "$$$1"),
  );
}

function responseHeadersFor(url, answer = { "content-type": "text/html" }) {
  const headers = rules
    .filter(
      (candidate) =>
        candidate.action.type === "modifyHeaders" &&
        matchesCondition(candidate.condition, url, answer),
    )
    .toSorted((a, b) => b.priority - a.priority)
    .flatMap((rule) => rule.action.responseHeaders);
  return headers.filter(
    ({ header }, index) => headers.findIndex((other) => other.header === header) === index,
  );
}

test("redirects a full size sample with a format suffix to its file on bsky.social", () => {
  assert.equal(
    redirectFor(`https://cdn.bsky.app/img/feed_fullsize/plain/${sampleDid}/${sampleCid}@jpeg`),
    sampleBlob,
  );
});

test("redirects a bare thumbnail sample to the same file", () => {
  assert.equal(
    redirectFor(`https://cdn.bsky.app/img/feed_thumbnail/plain/${sampleDid}/${sampleCid}`),
    sampleBlob,
  );
});

test("redirects a webp and a png sample to the same file", () => {
  assert.equal(
    redirectFor(`https://cdn.bsky.app/img/feed_fullsize/plain/${sampleDid}/${sampleCid}@webp`),
    sampleBlob,
  );
  assert.equal(
    redirectFor(`https://cdn.bsky.app/img/feed_fullsize/plain/${sampleDid}/${sampleCid}@png`),
    sampleBlob,
  );
});

test("redirects a sample with an upper case suffix, which browsers match case insensitively", () => {
  assert.equal(
    redirectFor(`https://cdn.bsky.app/img/feed_fullsize/plain/${sampleDid}/${sampleCid}@JPEG`),
    sampleBlob,
  );
});

test("redirects a sample with a percent encoded DID and keeps the encoding", () => {
  assert.equal(
    redirectFor(`https://cdn.bsky.app/img/feed_fullsize/plain/${videoDid}/${sampleCid}@jpeg`),
    `https://bsky.social/xrpc/com.atproto.sync.getBlob?did=${videoDid}&cid=${sampleCid}`,
  );
});

test("leaves avatars and banners alone", () => {
  assert.equal(
    redirectFor(`https://cdn.bsky.app/img/avatar/plain/${sampleDid}/${sampleCid}@jpeg`),
    null,
  );
  assert.equal(
    redirectFor(`https://cdn.bsky.app/img/banner/plain/${sampleDid}/${sampleCid}@jpeg`),
    null,
  );
});

test("redirects a video playlist to its file and keeps the DID percent encoded", () => {
  assert.equal(
    redirectFor(`https://video.bsky.app/watch/${videoDid}/${videoCid}/playlist.m3u8`),
    videoBlob,
  );
});

test("redirects a rendition playlist to the same file and drops its session query", () => {
  assert.equal(
    redirectFor(
      `https://video.bsky.app/watch/${videoDid}/${videoCid}/720p/video.m3u8?session_id=abc`,
    ),
    videoBlob,
  );
});

test("redirects a file address on a PDS to the same file on bsky.social", () => {
  const pds = "https://pholiota.us-west.host.bsky.network";
  for (const blob of [sampleBlob, videoBlob]) {
    assert.equal(redirectFor(blob.replace("https://bsky.social", pds)), blob);
  }
});

test("leaves file addresses on bsky.social and other hosts and other PDS addresses alone", () => {
  assert.equal(redirectFor(sampleBlob), null);
  assert.equal(redirectFor(sampleBlob.replace("bsky.social", "tngl.sh")), null);
  assert.equal(redirectFor(sampleBlob.replace("bsky.social", "relay.bsky.network")), null);
  const onPds = sampleBlob.replace("bsky.social", "pholiota.us-west.host.bsky.network");
  assert.equal(redirectFor(`https://elsewhere.example/?next=${onPds}`), null);
  assert.equal(
    redirectFor(
      "https://pholiota.us-west.host.bsky.network/xrpc/com.atproto.sync.getRepo?did=did:plc:x",
    ),
    null,
  );
});

test("leaves the video thumbnail alone", () => {
  assert.equal(
    redirectFor(`https://video.bsky.app/watch/${videoDid}/${videoCid}/thumbnail.jpg`),
    null,
  );
});

const inlineHeaders = [
  { header: "content-disposition", operation: "set", value: "inline" },
  {
    header: "content-security-policy",
    operation: "set",
    value:
      "default-src 'none'; img-src https:; media-src https:; connect-src https://bsky.social https://*.bsky.network https://plc.directory; sandbox allow-same-origin",
  },
  { header: "cache-control", operation: "set", value: "private, max-age=86400, immutable" },
  { header: "location", operation: "remove" },
];
const imageLabel = { header: "content-type", operation: "set", value: "image/jpg" };

test("shows a file from bsky.social inline in a sandbox as an image page, keeps the tab on its URL and caches it for a day", () => {
  assert.deepEqual(responseHeadersFor(sampleBlob), [...inlineHeaders, imageLabel]);
});

test("leaves the type of an empty answer alone, as Chromium turns an empty image into a blank page", () => {
  for (const answer of [{}, { "content-type": "text/plain", "content-length": "0" }]) {
    assert.deepEqual(responseHeadersFor(sampleBlob, answer), inlineHeaders);
  }
});

test("labels the address a video playlist redirects to as a video", () => {
  const label = responseHeadersFor(videoBlob).find(({ header }) => header === "content-type");
  assert.equal(label.value, "video/mp4");
});

test("leaves headers alone on other bsky.social, bsky.network and cdn responses", () => {
  assert.deepEqual(responseHeadersFor("https://bsky.social/oauth/authorize?client_id=x"), []);
  assert.deepEqual(
    responseHeadersFor(
      "https://pholiota.us-west.host.bsky.network/xrpc/com.atproto.sync.getRepo?did=x",
    ),
    [],
  );
  assert.deepEqual(
    responseHeadersFor(
      `https://cdn.bsky.app/img/feed_fullsize/plain/${sampleDid}/${sampleCid}@jpeg`,
    ),
    [],
  );
});

test("the extension has permission for the addresses its rules handle", () => {
  for (const url of [
    `https://cdn.bsky.app/img/feed_fullsize/plain/${sampleDid}/${sampleCid}@jpeg`,
    `https://video.bsky.app/watch/${videoDid}/${videoCid}/playlist.m3u8`,
    sampleBlob.replace("bsky.social", "pholiota.us-west.host.bsky.network"),
    sampleBlob,
  ]) {
    const { origin } = new URL(url);
    assert.ok(
      hostPermissions.some((pattern) => path.matchesGlob(`${origin}/`, pattern.slice(0, -1))),
      origin,
    );
  }
});

test("rules apply to top level navigations and leave requests inside pages alone", () => {
  for (const rule of rules) {
    assert.deepEqual(rule.condition.resourceTypes, ["main_frame"]);
  }
});
