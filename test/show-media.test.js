const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(__dirname, "..", "show-media.js"), "utf8");
const blobUrl =
  "https://pds.example/xrpc/com.atproto.sync.getBlob?did=did:plc:artist&cid=bafyimage";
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
  images = [],
  answer = { ok: false, text: blueskyError },
  otherHostUrl = null,
} = {}) {
  const clock = { now: 0 };
  const fetched = [];
  const document = {
    images,
    title: "bsky.social",
    querySelector: () => null,
    documentElement: { style: {} },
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
  const fetch = async (url) => {
    fetched.push(url);
    return { ok: answer.ok, body: { cancel: () => {} }, text: async () => answer.text };
  };
  const Date = { now: () => clock.now };
  const showFromOtherHost = (showMedia) =>
    otherHostUrl ? showMedia(otherHostUrl) : Promise.reject(new Error("no other host"));
  vm.runInNewContext(script, {
    location: { href: blobUrl },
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

test("shows Bluesky's answer under the page's title when no host has the file as image or video", async () => {
  const page = loadPage();
  await fire(page.shown(), "error");
  await fire(page.shown(), "error");
  assert.deepEqual(page.fetched, [blobUrl]);
  assert.equal(page.shown().tag, "pre");
  assert.equal(page.shown().textContent, blueskyError);
  assert.deepEqual(page.document.body.style, {});
  assert.equal(page.document.title, "bsky.social");
});

test("says the file cannot be shown when it exists but no host has it as image or video", async () => {
  const page = loadPage({ answer: { ok: true, text: "the file's bytes" } });
  await fire(page.shown(), "error");
  await fire(page.shown(), "error");
  assert.equal(page.shown().textContent, "This file cannot be shown in the browser.");
});

test("leaves a page that shows an image as it is", () => {
  const page = loadPage({ images: [{ currentSrc: blobUrl }] });
  assert.deepEqual(page.document.body.children, ["Found. Redirecting to the PDS"]);
});
