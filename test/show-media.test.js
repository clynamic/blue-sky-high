const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = ["show-media.js", "media-page.js"]
  .map((file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8"))
  .join("\n");
const blobUrl =
  "https://pds.example/xrpc/com.atproto.sync.getBlob?did=did:plc:artist&cid=bafyimage";
const relabelledUrl = blobUrl.replace("pds.example", "bsky.social");
const blueskyError = '{"error":"BlobNotFound","message":"Blob not found"}';

function pageElement(tag, document) {
  const element = { tag, style: {}, listeners: [], steps: [], currentTime: 0 };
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

function loadPage({
  pageUrl = blobUrl,
  imagePage = false,
  videoPage = false,
  firefoxImagePage = false,
  readyState = 0,
  answer = { ok: false, text: blueskyError },
  otherHostUrl = null,
} = {}) {
  const clock = { now: 0 };
  const fetched = [];
  const document = {
    images: [],
    title: "bsky.social",
    querySelector: (selector) => (selector === "video" && videoPage ? document.clip : null),
    documentElement: { style: {} },
    toString: () => (firefoxImagePage ? "[object ImageDocument]" : "[object HTMLDocument]"),
    body: { style: {}, children: ["Found. Redirecting to the PDS"] },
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
  if (videoPage) {
    document.clip = Object.assign(pageElement("video", document), { readyState });
    document.body.children = [document.clip];
  }
  if (imagePage) {
    document.images = [pageElement("img", document)];
    document.body.children = [...document.images];
  }
  const fetch = async (url) => {
    fetched.push(url);
    return { ok: answer.ok, body: { cancel: () => {} }, text: async () => answer.text };
  };
  const Date = { now: () => clock.now };
  const showFromOtherHost = (showMedia) =>
    otherHostUrl ? showMedia(otherHostUrl) : Promise.reject(new Error("no other host"));
  vm.runInNewContext(script, {
    location: new URL(pageUrl),
    document,
    URL,
    fetch,
    Date,
    showFromOtherHost,
  });
  return { document, clock, fetched, shown: () => document.body.children[0] };
}

test("replaces a redirect page with the file as an image, titled by its CID", () => {
  const page = loadPage();
  assert.equal(page.document.body.children.length, 1);
  assert.equal(page.shown().tag, "img");
  assert.equal(page.shown().src, blobUrl);
  assert.equal(page.document.title, "bafyimage");
});

test("keeps the image once it loads", async () => {
  const page = loadPage();
  await fire(page.shown(), "load");
  assert.equal(page.shown().tag, "img");
  assert.deepEqual(page.fetched, []);
});

test("shows the file as a video with controls when it fails as an image", async () => {
  const page = loadPage();
  await fire(page.shown(), "error");
  assert.equal(page.shown().tag, "video");
  assert.equal(page.shown().src, blobUrl);
  assert.equal(page.shown().controls, true);
});

test("reloads a video at its position when it fails more than 30 seconds after loading", async () => {
  const page = loadPage();
  await fire(page.shown(), "error");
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

test("keeps a video that fails within 30 seconds of loading as it is", async () => {
  const page = loadPage();
  await fire(page.shown(), "error");
  const clip = page.shown();
  await fire(clip, "loadedmetadata");
  page.clock.now = 5000;
  await fire(clip, "error");
  assert.deepEqual(clip.steps, []);
  assert.equal(page.shown(), clip);
});

test("shows the file from another host when it fails to load from Bluesky", async () => {
  const page = loadPage({ otherHostUrl: "https://other.example/blob" });
  await fire(page.shown(), "error");
  await fire(page.shown(), "error");
  assert.equal(page.shown().tag, "img");
  assert.equal(page.shown().src, "https://other.example/blob");
  assert.deepEqual(page.fetched, []);
});

test("shows Bluesky's answer in light text on a dark page when no host has the file as image or video", async () => {
  const page = loadPage();
  await fire(page.shown(), "error");
  await fire(page.shown(), "error");
  assert.deepEqual(page.fetched, [blobUrl]);
  assert.equal(page.shown().tag, "pre");
  assert.equal(page.shown().textContent, blueskyError);
  assert.deepEqual(page.document.body.style, {});
  assert.equal(page.shown().style.color, "#ffffff");
  assert.equal(page.document.documentElement.style.background, "#0e0e0e");
  assert.equal(page.document.title, "bafyimage");
});

test("says the file cannot be shown when it exists but no host has it as image or video", async () => {
  const page = loadPage({ answer: { ok: true, text: "the file's bytes" } });
  await fire(page.shown(), "error");
  await fire(page.shown(), "error");
  assert.equal(page.shown().textContent, "This file cannot be shown in the browser.");
});

test("titles an image page by its CID, also after the browser titles it on load", async () => {
  const page = loadPage({ pageUrl: relabelledUrl, imagePage: true });
  assert.equal(page.document.title, "bafyimage");
  page.document.title = "getBlob (JPEG Image)";
  await fire(page.shown(), "load");
  assert.equal(page.document.title, "bafyimage");
});

test("fits the image of an image page to the window only where the browser does not", () => {
  const unfitted = loadPage({ pageUrl: relabelledUrl, imagePage: true });
  assert.deepEqual(unfitted.shown().style, {
    margin: "auto",
    maxWidth: "100%",
    maxHeight: "100%",
  });
  assert.equal(unfitted.document.body.style.height, "100%");
  const fitted = loadPage({ pageUrl: relabelledUrl, imagePage: true, firefoxImagePage: true });
  assert.deepEqual(fitted.shown().style, {});
});

test("loads a failed image once more on its page, at an address Firefox does not remember as failed", async () => {
  const page = loadPage({ pageUrl: relabelledUrl, imagePage: true });
  const picture = page.shown();
  await fire(picture, "error");
  assert.equal(page.shown(), picture);
  assert.equal(picture.src, `${relabelledUrl}#`);
});

test("shows the file as a video when it fails twice on an image page", async () => {
  const page = loadPage({ pageUrl: relabelledUrl, imagePage: true });
  await fire(page.shown(), "error");
  await fire(page.shown(), "error");
  assert.equal(page.shown().tag, "video");
  assert.equal(page.shown().src, relabelledUrl);
});

test("reloads the video of a video page at its position after its storage link expired", async () => {
  const page = loadPage({ pageUrl: relabelledUrl, videoPage: true });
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
  const page = loadPage({ pageUrl: relabelledUrl, videoPage: true, readyState: 1 });
  const clip = page.shown();
  clip.currentTime = 90;
  page.clock.now = 31000;
  await fire(clip, "error");
  clip.currentTime = 0;
  await fire(clip, "loadedmetadata");
  assert.equal(page.shown(), clip);
  assert.equal(clip.currentTime, 90);
});

for (const kind of ["imagePage", "videoPage"]) {
  const failEveryLoad = async (page) => {
    for (let loads = 0; loads < 3; loads++) {
      await fire(page.shown(), "error");
    }
  };

  test(`shows the file from another host when every load fails on a page opened as ${kind}`, async () => {
    const otherHostUrl = "https://other.example/blob";
    const page = loadPage({ pageUrl: relabelledUrl, [kind]: true, otherHostUrl });
    await failEveryLoad(page);
    assert.equal(page.shown().src, otherHostUrl);
    assert.equal(page.document.body.style.display, "flex");
  });

  test(`shows Bluesky's answer when every load fails on a page opened as ${kind}`, async () => {
    const page = loadPage({ pageUrl: relabelledUrl, [kind]: true });
    await failEveryLoad(page);
    assert.equal(page.shown().textContent, blueskyError);
  });
}

test("shows the file as an image when it fails on a video page", async () => {
  const page = loadPage({ pageUrl: relabelledUrl, videoPage: true });
  await fire(page.shown(), "error");
  assert.equal(page.shown().tag, "img");
  assert.equal(page.shown().src, relabelledUrl);
});

test("leaves an image page and a video page served by a PDS as they are", () => {
  for (const kind of ["imagePage", "videoPage"]) {
    const page = loadPage({ [kind]: true });
    assert.equal(page.document.title, "bsky.social");
    assert.deepEqual(page.shown().style, {});
  }
});
