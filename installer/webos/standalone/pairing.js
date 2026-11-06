(function () {
  "use strict";
  // Shared by the packaged login and the website's TV login. Device secrets stay in memory.
  window.createNoviTvPairing = function (root, options) {
    var active = false, disposed = false, revision = 0, pair = null, timer, expiryTimer, controller;
    var cooldown = 0, ready = false, approved = false, exchanging = false, interval = 5;
    root.innerHTML = '<h2>Sign in with your phone</h2><p>Scan the QR code and sign in. Your TV will connect automatically.</p>' +
      '<img data-pair="image" alt="Scan to connect this TV" hidden><strong data-pair="code" class="tv-pairing-code" hidden></strong>' +
      '<p data-pair="address" class="tv-pairing-address" hidden></p><p data-pair="status" role="status" aria-live="polite"></p>' +
      '<div class="tv-pairing-actions"><button type="button" data-pair="start" hidden>Get a new code</button>' +
      '<button type="button" data-pair="cancel" hidden>Cancel phone sign-in</button></div>';
    function field(name) { return root.querySelector('[data-pair="' + name + '"]'); }
    var image = field("image"), code = field("code"), address = field("address"), status = field("status");
    var start = field("start"), cancel = field("cancel");
    function visible() { return active && !disposed && document.visibilityState !== "hidden"; }
    function changed() { if (options.onChange) options.onChange(); }
    function clearTimers() { clearTimeout(timer); clearTimeout(expiryTimer); }
    function invalidate() { revision++; clearTimers(); if (controller) controller.abort(); controller = null; }
    function clearCode() { image.hidden = code.hidden = address.hidden = true; image.removeAttribute("src"); code.textContent = address.textContent = ""; }
    function retrySeconds(response, data) {
      var value = Number(response.headers.get("retry-after"));
      return Math.max(5, Math.min(300, value > 0 ? value : Number(data && data.retryAfterSeconds) || 5));
    }
    function api(operation, body, signal) {
      var local = new AbortController(), timeout = setTimeout(function () { local.abort(); }, 18000);
      function abort() { local.abort(); }
      if (signal) { if (signal.aborted) abort(); else signal.addEventListener("abort", abort); }
      var input = { method: body ? "POST" : "GET", credentials: options.target === "browser" ? "same-origin" : "omit", cache: "no-store", redirect: "error", signal: local.signal };
      if (body) { input.headers = { "Content-Type": "application/json" }; input.body = JSON.stringify(body); }
      return fetch(options.origin + "/api/v1/auth/tv-pairing/" + operation, input).then(function (response) {
        return response.json().then(function (data) {
          if (!response.ok) {
            var error = new Error("TV sign-in unavailable"); error.status = response.status; error.code = data.code;
            error.retryAfter = retrySeconds(response, data); throw error;
          }
          return data;
        });
      }).then(function (data) { cleanup(); return data; }, function (error) { cleanup(); throw error; });
      function cleanup() { clearTimeout(timeout); if (signal) signal.removeEventListener("abort", abort); }
    }
    function abandon(previous) {
      if (previous) api("cancel", { id: previous.id, deviceSecret: previous.deviceSecret }).catch(function () {});
    }
    function expired() {
      invalidate(); pair = null; clearCode(); start.disabled = false; start.hidden = false; cancel.hidden = true;
      start.textContent = "Get a new code"; status.textContent = "This code expired. Get a new code or sign in with your password."; changed();
    }
    function setExpiry() {
      clearTimeout(expiryTimer);
      var remaining = pair && Date.parse(pair.expiresAt) - Date.now();
      if (!(remaining > 0)) { expired(); return false; }
      expiryTimer = setTimeout(expired, remaining); return true;
    }
    function schedule(seconds) {
      clearTimeout(timer);
      if (visible() && pair) timer = setTimeout(poll, seconds * 1000);
    }
    function poll() {
      if (!visible() || !pair || !setExpiry()) return;
      if (approved && options.onSession) { exchange(); return; }
      var current = revision, pending = pair;
      controller = new AbortController();
      api("status", { id: pending.id, deviceSecret: pending.deviceSecret }, controller.signal).then(function (data) {
        if (current !== revision || !visible()) return;
        if (data.state === "approved") {
          approved = true; clearTimers(); clearCode(); cancel.hidden = true; start.hidden = true;
          status.textContent = "Approved on your phone."; changed();
          if (options.onApproved) options.onApproved(pending);
          if (options.onSession) exchange();
        } else if (data.state === "pending") schedule(interval);
        else if (data.state === "expired" || data.state === "unavailable" || data.state === "cancelled" || data.state === "failed" || data.state === "completed") expired();
        else throw new Error("Unexpected state");
      }).catch(function (error) {
        if (current !== revision || !visible()) return;
        status.textContent = "Connection interrupted. Waiting to try again…";
        schedule(error.retryAfter || 10);
      });
    }
    function exchange() {
      if (!visible() || !pair || exchanging) return;
      exchanging = true;
      if (options.onExchangeBusy) options.onExchangeBusy(true);
      var current = revision, pending = pair;
      function currentRequest() { return active && !disposed && current === revision && pair === pending && Date.now() < Date.parse(pending.expiresAt); }
      controller = new AbortController();
      status.textContent = "Signing in to this TV…"; changed();
      api("redeem", { id: pending.id, deviceSecret: pending.deviceSecret, target: options.target }, controller.signal).then(function (data) {
        if (!currentRequest()) return;
        if (data.state === "pending" || data.state === "busy") { schedule(5); return; }
        // Supabase consumes an OTP once. A failed verification cannot mint a replacement.
        return Promise.resolve(options.onSession(data, currentRequest)).catch(function () {
          var error = new Error("Could not save TV sign-in"); error.status = 409; throw error;
        }).then(function () {
          if (!currentRequest()) return;
          pair = null; active = false; invalidate(); clearCode(); root.hidden = true;
          api("ack", { id: pending.id, deviceSecret: pending.deviceSecret, target: options.target }).catch(function () {});
          if (options.onSignedIn) options.onSignedIn();
        });
      }).catch(function (error) {
        if (!currentRequest()) return;
        if (error.status && error.status < 500 && error.status !== 429) {
          expired(); status.textContent = "Could not complete sign-in. Get a new code or use your password.";
        } else { status.textContent = "Connection interrupted. Retrying sign-in…"; schedule(error.retryAfter || 10); }
      }).then(function () { exchanging = false; if (options.onExchangeBusy) options.onExchangeBusy(false); });
    }
    start.onclick = function () {
      if (!visible() || !ready || pair || start.disabled || Date.now() < cooldown) return;
      var previous = pair; invalidate(); pair = null; approved = false; abandon(previous); clearCode();
      var current = revision; controller = new AbortController();
      start.disabled = true; cancel.hidden = false; status.textContent = "Creating your sign-in code…"; changed();
      api("start", { target: options.target, label: options.target === "ipk" ? "Novi TV app" : "Novi TV browser" }, controller.signal).then(function (data) {
        if (current !== revision || !visible()) { abandon(data); return; }
        var url = new URL(data.verificationUriComplete), expires = Date.parse(data.expiresAt);
        if (!/^[a-f0-9]{32}$/.test(data.id || "") || !/^[A-Za-z0-9_-]{43}$/.test(data.deviceSecret || "") ||
            !/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(data.code || "") || url.origin !== options.origin ||
            url.pathname !== "/tv/connect" || url.search || url.hash !== "#code=" + data.code ||
            !(expires > Date.now() && expires <= Date.now() + 310000)) throw new Error("Invalid pairing");
        pair = data; interval = Math.max(5, Math.min(60, Number(data.intervalSeconds) || 5));
        var qr = window.qrcode(0, "M"); qr.addData(url.href); qr.make();
        image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(qr.createSvgTag({ cellSize: 6, margin: 24, scalable: true }));
        image.hidden = code.hidden = address.hidden = false;
        code.textContent = data.code; address.textContent = "Or open " + options.origin.replace(/^https?:\/\//, "") + "/tv/connect and enter this code.";
        status.textContent = "Waiting for approval. This code expires in five minutes.";
        start.hidden = true; start.disabled = false; changed();
        if (setExpiry()) schedule(interval);
      }).catch(function (error) {
        if (current !== revision || !visible()) return;
        pair = null; clearCode(); cancel.hidden = true; start.hidden = false; start.textContent = "Try again";
        status.textContent = error.code === "pairing_not_ready" ? "Phone sign-in is unavailable. Use your email and password." : "Could not create a code. Try again or use your password.";
        cooldown = Date.now() + (error.retryAfter || 5) * 1000;
        start.disabled = true; changed();
        timer = setTimeout(function () { if (visible()) { start.disabled = false; changed(); } }, cooldown - Date.now());
      });
    };
    cancel.onclick = function () {
      var previous = pair; invalidate(); pair = null; approved = false; abandon(previous); clearCode();
      cancel.hidden = true; start.hidden = false; start.disabled = Date.now() < cooldown;
      start.textContent = "Show QR code"; status.textContent = "Phone sign-in cancelled. You can use your password."; changed();
    };
    function check() {
      var current = revision; controller = new AbortController();
      api("capabilities", null, controller.signal).then(function (data) {
        if (current !== revision || !visible()) return;
        ready = data.enabled === true; root.hidden = !ready; changed();
        if (ready && !pair && !approved && Date.now() >= cooldown) start.onclick();
      }).catch(function () { if (current === revision) { ready = false; root.hidden = true; changed(); } });
    }
    function visibility() {
      if (!active || disposed) return;
      // Let an already-started exchange save its session while the TV is backgrounded.
      if (!visible()) { if (!exchanging) invalidate(); return; }
      if (approved) { if (options.onSession && !exchanging && pair && setExpiry()) schedule(interval); return; }
      if (pair) { if (setExpiry()) schedule(interval); }
      else { start.disabled = Date.now() < cooldown; check(); }
    }
    document.addEventListener("visibilitychange", visibility);
    function hide() { var previous = pair; active = false; invalidate(); pair = null; approved = false; abandon(previous); clearCode(); root.hidden = true; }
    return {
      show: function () { if (disposed || active) return; active = true; invalidate(); if (visible()) check(); },
      hide: hide,
      cancelForPassword: function () { if (exchanging) return false; hide(); return true; },
      buttons: function () { return !root.hidden ? [start, cancel].filter(function (button) { return !button.hidden && !button.disabled; }) : []; },
      dispose: function () { hide(); disposed = true; document.removeEventListener("visibilitychange", visibility); },
    };
  };
})();
