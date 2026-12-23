const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "..", "media-source.js"), "utf8");
const blobUrl =
  "https://pds.example/xrpc/com.atproto.sync.getBlob?did=did:plc:artist&cid=bafyimage";

function mediaElement(currentSrc, naturalWidth) {
  const element = { currentSrc, naturalWidth, steps: [] };
  Object.defineProperty(element, "src", {
    get: () => element.currentSrc,
    set: (value) => {
      element.steps.push(`set ${value}`);
      element.currentSrc = value;
    },
  });
  element.removeAttribute = (name) => element.steps.push(`remove ${name}`);
  return element;
}

function loadDocument({ url, image, video }) {
  vm.runInNewContext(script, {
    location: { href: url },
    document: { images: image ? [image] : [], querySelector: () => video ?? null },
  });
}

test("points an image loaded from the sample URL at the page URL", () => {
  const image = mediaElement(
    "https://cdn.example/img/feed_fullsize/plain/did:plc:artist/bafyimage@jpeg",
    1127,
  );
  loadDocument({ url: blobUrl, image });
  assert.deepEqual(image.steps, ["remove src", `set ${blobUrl}`]);
  assert.equal(image.currentSrc, blobUrl);
});

test("reloads an image that failed to load from the page URL", () => {
  const image = mediaElement(blobUrl, 0);
  loadDocument({ url: blobUrl, image });
  assert.deepEqual(image.steps, ["remove src", `set ${blobUrl}`]);
});

test("keeps an image loaded from the page URL as it is", () => {
  const image = mediaElement(blobUrl, 1127);
  loadDocument({ url: blobUrl, image });
  assert.deepEqual(image.steps, []);
});

test("points a video loaded from the playlist URL at the page URL", () => {
  const video = mediaElement(
    "https://video.example/watch/did%3Aplc%3Aartist/bafyvideo/playlist.m3u8",
  );
  loadDocument({ url: blobUrl, video });
  assert.deepEqual(video.steps, ["remove src", `set ${blobUrl}`]);
});

test("keeps a video loaded from the page URL as it is", () => {
  const video = Object.assign(mediaElement(blobUrl), { videoWidth: 640 });
  loadDocument({ url: blobUrl, video });
  assert.deepEqual(video.steps, []);
});

test("reloads a video that failed to load from the page URL", () => {
  const video = Object.assign(mediaElement(blobUrl), { videoWidth: 0 });
  loadDocument({ url: blobUrl, video });
  assert.deepEqual(video.steps, ["remove src", `set ${blobUrl}`]);
});

test("leaves a page without an image or a video as it is", () => {
  assert.doesNotThrow(() => loadDocument({ url: blobUrl }));
});
