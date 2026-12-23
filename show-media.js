const unshowable = "This file cannot be shown in the browser.";

function fit(element) {
  Object.assign(element.style, { margin: "auto", maxWidth: "100%", maxHeight: "100%" });
}

function fitted(tag, properties) {
  const element = Object.assign(document.createElement(tag), properties);
  fit(element);
  return element;
}

function keepPlaying(clip, resolve, reject) {
  let loadedAt = null;
  const loaded = () => {
    loadedAt = Date.now();
    resolve();
  };
  clip.addEventListener("loadedmetadata", loaded);
  if (clip.readyState > 0) {
    loaded();
  }
  clip.addEventListener("error", () => {
    if (loadedAt === null || Date.now() - loadedAt < 30000) {
      reject(new Error("the file loads as neither image nor video"));
      return;
    }
    const at = clip.currentTime;
    loadedAt = null;
    clip.addEventListener(
      "loadedmetadata",
      () => {
        clip.currentTime = at;
        clip.play().catch(() => {});
      },
      { once: true },
    );
    clip.load();
  });
}

function showVideo(src, resolve, reject) {
  const clip = fitted("video", { src, controls: true, autoplay: true });
  keepPlaying(clip, resolve, reject);
  return clip;
}

function showMedia(src) {
  return new Promise((resolve, reject) => {
    const picture = fitted("img", { src });
    picture.addEventListener("load", resolve);
    picture.addEventListener("error", () => {
      picture.replaceWith(showVideo(src, resolve, reject));
    });
    document.body.replaceChildren(picture);
  });
}

async function blueskyAnswer() {
  const response = await fetch(location.href);
  if (response.ok) {
    response.body?.cancel();
    return unshowable;
  }
  return response.text();
}

async function showAnswer() {
  const text = await blueskyAnswer().catch(() => unshowable);
  document.documentElement.removeAttribute("style");
  document.body.removeAttribute("style");
  document.documentElement.style.background = "#0e0e0e";
  const answer = Object.assign(document.createElement("pre"), { textContent: text });
  answer.style.color = "#ffffff";
  document.body.replaceChildren(answer);
}

function fillWindow() {
  document.documentElement.style.height = "100%";
  Object.assign(document.body.style, {
    margin: "0",
    height: "100%",
    display: "flex",
    background: "#0e0e0e",
  });
}

function showBlob(firstTry) {
  fillWindow();
  firstTry()
    .catch(() => showFromOtherHost(showMedia))
    .catch(() => showAnswer());
}
