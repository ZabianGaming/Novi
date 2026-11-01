/* Local launcher stays ES5; hosted Novi has its own compatibility build. */
(function () {
  "use strict";
  var config = window.NOVI_TV_CONFIG;
  var status = document.getElementById("status"), retry = document.getElementById("retry"), exit = document.getElementById("exit");
  var pending = false;
  function open() {
    if (pending) return;
    if (!config || !/^https:\/\/[a-z0-9.-]+$/.test(config.origin)) { status.textContent = "This app package has no valid server address. Install a fresh Novi package."; return; }
    document.getElementById("server").textContent = config.origin;
    if (navigator.onLine === false) { status.textContent = "Your TV is offline. Connect it to the internet, then try again."; retry.focus(); return; }
    pending = true; retry.disabled = true; status.textContent = "Connecting to Novi…";
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 8000);
    // Opaque response checks reachability only. Normal authentication and server
    // health checks remain on the hosted site; no credentials are sent here.
    fetch(config.origin + "/api/v1/system/ping", { mode: "no-cors", credentials: "omit", cache: "no-store", signal: controller.signal }).then(function () {
      clearTimeout(timer); window.location.replace(config.origin + "/tv");
    }).catch(function () {
      clearTimeout(timer); pending = false; retry.disabled = false;
      status.textContent = "Could not reach Novi. Check your connection and try again."; retry.focus();
    });
  }
  retry.addEventListener("click", open);
  exit.addEventListener("click", function () { window.close(); });
  window.addEventListener("keydown", function (event) {
    var code = event.keyCode || event.which;
    if (code === 461) { event.preventDefault(); window.close(); }
    if (code === 37 || code === 38) { event.preventDefault(); retry.focus(); }
    if (code === 39 || code === 40) { event.preventDefault(); exit.focus(); }
  });
  retry.focus(); open();
})();
