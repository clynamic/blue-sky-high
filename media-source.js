const shown = document.images[0] ?? document.querySelector("video");

const width = shown?.naturalWidth ?? shown?.videoWidth;

if (shown && (shown.currentSrc !== location.href || width === 0)) {
  shown.removeAttribute("src");
  shown.src = location.href;
}
