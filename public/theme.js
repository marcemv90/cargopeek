// Applies the saved color mode before the first paint, so a stored choice does
// not flash the other theme. It is a separate file, not inline, because the
// CSP only allows scripts from our own origin. Without a stored choice the
// page follows the device (data-color-mode="auto" in index.html).
try {
  var mode = localStorage.getItem('cargopeek-theme');
  if (mode === 'light' || mode === 'dark') document.documentElement.setAttribute('data-color-mode', mode);
} catch (e) {}
