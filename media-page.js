function setTitle() {
  document.title = new URL(location.href).searchParams.get("cid") ?? "";
}

function showAsVideo() {
  return new Promise((resolve, reject) => {
    document.body.replaceChildren(showVideo(location.href, resolve, reject));
  });
}

function retryOnce(picture) {
  picture.addEventListener("error", () => showBlob(showAsVideo), { once: true });
  picture.src = `${location.href}#`;
}

function keepImagePage(picture) {
  setTitle();
  picture.addEventListener("load", setTitle);
  picture.addEventListener("error", () => retryOnce(picture), { once: true });
  const firefoxImagePage = String(document) === "[object ImageDocument]";
  if (!firefoxImagePage) {
    fillWindow();
    fit(picture);
  }
}

function keepVideoPage(clip) {
  setTitle();
  new Promise((resolve, reject) => {
    keepPlaying(clip, resolve, reject);
  }).catch(() => showBlob(() => showMedia(location.href)));
}

const picture = document.images[0];
const clip = document.querySelector("video");

if (picture) {
  keepImagePage(picture);
} else if (clip) {
  keepVideoPage(clip);
} else {
  setTitle();
  showBlob(() => showMedia(location.href));
}
