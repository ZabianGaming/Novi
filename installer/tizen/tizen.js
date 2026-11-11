// Samsung Tizen adapter for the shared Novi TV client (installer/webos/standalone).
// Loaded before launcher.js. Keep platform behaviour here; the client stays platform-neutral.
(function () {
  "use strict";

  var api = window.tizen;
  if (!api) return;

  // Arrows, OK and Back are delivered by default; media keys must be registered.
  var mediaKeys = ["MediaPlayPause", "MediaPlay", "MediaPause", "MediaStop", "MediaFastForward", "MediaRewind"];
  try { api.tvinputdevice.registerKeyBatch(mediaKeys); }
  catch {
    mediaKeys.forEach(function (name) {
      try { api.tvinputdevice.registerKey(name); } catch { /* Key unsupported on this model. */ }
    });
  }

  // Back (10009) that no player, dialog, sidebar or view consumed means we are at the root: exit.
  // The client calls preventDefault whenever it handles Back, so decide after it has run.
  window.addEventListener("keydown", function (event) {
    if ((event.keyCode || event.which) !== 10009) return;
    setTimeout(function () {
      if (event.defaultPrevented) return;
      try { api.application.getCurrentApplication().exit(); }
      catch { /* Leave the app running if the runtime refuses. */ }
    }, 0);
  });
})();
