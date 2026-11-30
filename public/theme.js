// Runs before first paint: a saved choice wins, otherwise the page follows the OS setting.
try {
  var t = localStorage.getItem("theme");
  if (t === "dark" || t === "light") document.documentElement.dataset.theme = t;
} catch (e) {}
