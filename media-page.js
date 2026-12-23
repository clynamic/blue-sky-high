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

if (location.host === "bsky.social" && document.images.length > 0) {
  keepImagePage(document.images[0]);
}
