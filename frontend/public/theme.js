// Runs before the page paints, so a user who chose light never sees a flash
// of dark first. A file of its own because the CSP allows no inline script.
(function () {
  var saved = localStorage.getItem("theme");
  if (saved && saved !== "system") document.documentElement.setAttribute("data-theme", saved);
})();
