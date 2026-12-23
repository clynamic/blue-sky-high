const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { content_scripts: contentScripts } = require("../manifest.json");

const blobUrl =
  "https://bsky.social/xrpc/com.atproto.sync.getBlob?did=did:plc:artist&cid=bafyimage";
const otherServer = "https://other.example";
const otherUrl = blobUrl.replace("https://bsky.social", otherServer);
const accountUrl = "https://plc.directory/did:plc:artist";
const blueskyError = '{"error":"BlobNotFound","message":"Blob not found"}';

function scriptsFor(url) {
  return contentScripts
    .filter(({ matches }) => matches.some((pattern) => path.matchesGlob(url, pattern)))
    .flatMap(({ js }) => js);
}

function pageElement(tag, document) {
  const element = { tag, style: {}, listeners: [], steps: [], sources: [], currentTime: 0 };
  Object.defineProperty(element, "src", {
    enumerable: true,
    get: () => element.sources.at(-1),
    set: (src) => element.sources.push(src),
  });
  element.removeAttribute = () => {};
  element.addEventListener = (type, listener, options) => {
    element.listeners.push({ type, listener, once: options?.once });
  };
  element.replaceWith = (other) => {
    document.body.children = document.body.children.map((child) =>
      child === element ? other : child,
    );
  };
  element.load = () => element.steps.push("load");
  element.play = async () => element.steps.push("play");
  return element;
}

async function fire(element, type) {
  const matching = element.listeners.filter((entry) => entry.type === type);
  element.listeners = element.listeners.filter((entry) => entry.type !== type || !entry.once);
  for (const entry of matching) {
    entry.listener();
  }
  await new Promise(setImmediate);
}

async function fail(page, loads) {
  for (let load = 0; load < loads; load++) {
    await fire(page.shown(), "error");
  }
}

function loadPage({
  opensAs = "image",
  firefoxImagePage = false,
  loadedEarly = false,
  answer = { ok: false, text: blueskyError },
  server = "https://pds.host.bsky.network",
  url = blobUrl,
} = {}) {
  const clock = { now: 0 };
  const fetched = [];
  const document = {
    images: [],
    title: "bsky.social",
    querySelector: (selector) =>
      selector === "video" && opensAs === "video" ? document.clip : null,
    documentElement: { style: {} },
    toString: () => (firefoxImagePage ? "[object ImageDocument]" : "[object HTMLDocument]"),
    body: { style: {}, children: [] },
  };
  document.body.replaceChildren = (...children) => {
    document.body.children = children;
  };
  for (const node of [document.documentElement, document.body]) {
    node.removeAttribute = (name) => {
      node[name] = {};
    };
  }
  document.createElement = (tag) => pageElement(tag, document);
  const opened = pageElement(opensAs === "image" ? "img" : "video", document);
  const width = loadedEarly ? 640 : 0;
  document.body.children = opensAs === "text" ? [] : [opened];
  if (opensAs === "image") {
    document.images = [Object.assign(opened, { currentSrc: blobUrl, naturalWidth: width })];
  } else if (opensAs === "video") {
    document.clip = Object.assign(opened, {
      currentSrc: blobUrl,
      videoWidth: width,
      readyState: loadedEarly ? 1 : 0,
    });
  }
  const fetch = async (url) => {
    fetched.push(url);
    if (url === accountUrl) {
      const service = [{ id: "#atproto_pds", serviceEndpoint: server }];
      return { ok: true, json: async () => ({ service }) };
    }
    return { ok: answer.ok, body: { cancel: () => {} }, text: async () => answer.text };
  };
  const Date = { now: () => clock.now };
  const context = vm.createContext({
    location: new URL(url),
    document,
    URL,
    fetch,
    Date,
    AbortController,
    setTimeout: () => {},
  });
  for (const file of scriptsFor(blobUrl)) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context);
  }
  return { document, clock, fetched, shown: () => document.body.children[0] };
}

test("reloads a video at its position when it fails more than 30 seconds after loading", async () => {
  const page = loadPage();
  await fail(page, 2);
  const clip = page.shown();
  await fire(clip, "loadedmetadata");
  clip.currentTime = 90;
  page.clock.now = 31000;
  await fire(clip, "error");
  clip.currentTime = 0;
  await fire(clip, "loadedmetadata");
  assert.deepEqual(clip.steps, ["load", "play"]);
  assert.equal(clip.currentTime, 90);
  assert.equal(page.shown(), clip);
});

test("reloads a video once when the reload fails as well", async () => {
  const page = loadPage({ opensAs: "video" });
  const clip = page.shown();
  await fire(clip, "loadedmetadata");
  page.clock.now = 31000;
  await fire(clip, "error");
  await fire(clip, "error");
  assert.deepEqual(clip.steps, ["load"]);
});

test("keeps a video that fails within 30 seconds of loading as it is", async () => {
  const page = loadPage();
  await fail(page, 2);
  const clip = page.shown();
  await fire(clip, "loadedmetadata");
  page.clock.now = 29000;
  await fire(clip, "error");
  assert.deepEqual(clip.steps, []);
  assert.equal(page.shown(), clip);
});

test("says the file cannot be shown when it exists but no host has it as image or video", async () => {
  const page = loadPage({ answer: { ok: true, text: "the file's bytes" } });
  await fail(page, 3);
  assert.equal(page.shown().textContent, "This file cannot be shown in the browser.");
});

test("titles an image page by its CID, also after the browser titles it on load", async () => {
  const page = loadPage();
  assert.equal(page.document.title, "bafyimage");
  page.document.title = "getBlob (JPEG Image)";
  await fire(page.shown(), "load");
  assert.equal(page.document.title, "bafyimage");
});

test("leaves the title empty when the address has no CID", () => {
  const page = loadPage({ url: blobUrl.replace("&cid=bafyimage", "") });
  assert.equal(page.document.title, "");
});

test("fits the image of an image page to the window only where the browser does not", () => {
  const unfitted = loadPage();
  assert.deepEqual(unfitted.shown().style, {
    margin: "auto",
    maxWidth: "100%",
    maxHeight: "100%",
  });
  assert.equal(unfitted.document.body.style.height, "100%");
  const fitted = loadPage({ firefoxImagePage: true });
  assert.deepEqual(fitted.shown().style, {});
});

test("loads a failed image once more on its page, at an address Firefox does not remember as failed", async () => {
  const page = loadPage();
  const picture = page.shown();
  await fire(picture, "error");
  assert.equal(page.shown(), picture);
  assert.deepEqual(picture.sources, [blobUrl, `${blobUrl}#`]);
});

test("shows the file as a video when it fails twice on an image page", async () => {
  const page = loadPage();
  const picture = page.shown();
  await fail(page, 2);
  const clip = page.shown();
  assert.equal(clip.tag, "video");
  assert.equal(clip.src, blobUrl);
  assert.equal(clip.controls, true);
  assert.equal(clip.autoplay, true);
  await fire(picture, "error");
  assert.equal(page.shown(), clip);
  assert.equal(picture.sources.length, 2);
});

test("reloads the video of a video page at its position after its storage link expired", async () => {
  const page = loadPage({ opensAs: "video" });
  const clip = page.shown();
  await fire(clip, "loadedmetadata");
  clip.currentTime = 90;
  page.clock.now = 31000;
  await fire(clip, "error");
  clip.currentTime = 0;
  await fire(clip, "loadedmetadata");
  assert.deepEqual(clip.steps, ["load", "play"]);
  assert.equal(clip.currentTime, 90);
  assert.equal(page.document.title, "bafyimage");
});

test("keeps the position of a video that loaded before the script ran", async () => {
  const page = loadPage({ opensAs: "video", loadedEarly: true });
  const clip = page.shown();
  clip.currentTime = 90;
  page.clock.now = 31000;
  await fire(clip, "error");
  clip.currentTime = 0;
  await fire(clip, "loadedmetadata");
  assert.equal(page.shown(), clip);
  assert.equal(clip.currentTime, 90);
});

test("shows the file as an image, titled by its CID, on a page without an image or a video", () => {
  const page = loadPage({ opensAs: "text" });
  assert.equal(page.shown().tag, "img");
  assert.equal(page.shown().src, blobUrl);
  assert.equal(page.document.title, "bafyimage");
});

for (const opensAs of ["image", "video", "text"]) {
  test(`shows the file from another host when every load fails on a page opened as ${opensAs}`, async () => {
    const page = loadPage({ opensAs, server: otherServer });
    await fail(page, 3);
    assert.equal(page.shown().src, otherUrl);
    assert.deepEqual(page.document.body.style, {
      margin: "0",
      height: "100%",
      display: "flex",
      background: "#0e0e0e",
    });
  });

  test(`shows Bluesky's answer in light text on a dark page when every load fails on a page opened as ${opensAs}`, async () => {
    const page = loadPage({ opensAs });
    await fail(page, 3);
    assert.deepEqual(page.fetched, [accountUrl, blobUrl]);
    assert.equal(page.shown().textContent, blueskyError);
    assert.equal(page.shown().style.color, "#ffffff");
    assert.deepEqual(page.document.body.style, {});
    assert.equal(page.document.documentElement.style.background, "#0e0e0e");
    assert.equal(page.document.title, "bafyimage");
  });
}

test("shows the file as an image when it fails on a video page", async () => {
  const page = loadPage({ opensAs: "video" });
  await fire(page.shown(), "error");
  assert.equal(page.shown().tag, "img");
  assert.equal(page.shown().src, blobUrl);
});
