(function () {
  "use strict";
  function byId(id) { return document.getElementById(id); }
  var origin = window.NOVI_TV_CONFIG.origin;
  var endpoint = origin + "/api/v1/tv/standalone?section=";
  var login = byId("login"), status = byId("status"), detail = byId("detail");
  var refresh = byId("refresh"), signout = byId("signout"), signin = byId("signin");
  var watch = byId("watch"), back = byId("back"), container = byId("rows");
  var sectionNames = ["continue", "watchlist", "discovery"];
  var railNames = ["Continue Watching", "Your Watchlist", "Trending", "New releases"];
  var session = null, generation = 0, requestController = null;
  var rows = [], slots = [], remembered = [], row = 0, column = 0, returnFocus;
  var colors = ["#385773", "#59476e", "#34615e", "#674650"];

  function request(url, options) {
    options = options || {};
    options.credentials = "omit";
    options.redirect = "error";
    var controller = new AbortController();
    var upstream = options.signal;
    function abort() { controller.abort(); }
    if (upstream) {
      if (upstream.aborted) abort();
      else upstream.addEventListener("abort", abort);
    }
    options.signal = controller.signal;
    var timeout = setTimeout(abort, 18000);
    function cleanup() {
      clearTimeout(timeout);
      if (upstream) upstream.removeEventListener("abort", abort);
    }
    return fetch(url, options).then(function (response) {
      return response.json().then(function (data) {
        if (!response.ok) {
          var error = new Error("Request failed");
          error.status = response.status;
          throw error;
        }
        return data;
      });
    }).then(function (data) { cleanup(); return data; }, function (error) { cleanup(); throw error; });
  }
  function setRow(index, buttons) {
    rows[index] = buttons;
    remembered[index] = 0;
    buttons.forEach(function (button, position) {
      button.onfocus = function () { row = index; column = position; remembered[index] = position; };
    });
  }
  function focus(button) {
    if (!button) return;
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function showLogin(message) {
    generation++;
    if (requestController) requestController.abort();
    requestController = null;
    session = null;
    container.textContent = "";
    if (detail.open) detail.close();
    refresh.hidden = signout.hidden = true;
    login.hidden = false;
    signin.disabled = false;
    status.textContent = message;
    setRow(0, [byId("email"), byId("password"), signin]);
    rows.length = 1;
    focus(byId("email"));
  }
  function imageUrl(value) {
    try { var url = new URL(value); return url.protocol === "https:" ? url.href : ""; }
    catch (error) { return ""; }
  }
  function openTitle(item, button) {
    var type = item.mediaType;
    var id = String(item.tvdbId);
    if ((type !== "series" && type !== "movie") || !/^[1-9][0-9]{0,11}$/.test(id)) return;
    returnFocus = button;
    byId("title").textContent = item.name;
    byId("synopsis").textContent = item.overview || item.detail || "Open Novi for playback and more details.";
    watch.href = origin + "/tv/title/" + type + "/" + id;
    detail.showModal();
    focus(back);
    var current = generation;
    request(endpoint + "title&mediaType=" + type + "&tvdbId=" + id, { headers: { Authorization: "Bearer " + session } }).then(function (title) {
      if (generation === current && detail.open && returnFocus === button && title.overview) byId("synopsis").textContent = title.overview;
    }).catch(function () { /* The summary already displayed remains usable. */ });
  }
  function closeTitle() {
    detail.close();
    focus(returnFocus);
  }
  back.onclick = closeTitle;
  detail.addEventListener("cancel", function (event) { event.preventDefault(); closeTitle(); });

  function renderRail(index, items) {
    var slot = slots[index];
    if (!Array.isArray(items) || !items.length) { slot.section.hidden = true; return; }
    var buttons = items.slice(0, 12).map(function (item, position) {
      var button = document.createElement("button");
      button.className = "card";
      var art = document.createElement("span");
      art.className = "art";
      art.style.backgroundColor = colors[(index + position) % colors.length];
      var url = imageUrl(item.imageUrl);
      if (url) {
        var image = document.createElement("img");
        image.alt = "";
        image.loading = "lazy";
        image.onerror = function () { image.remove(); };
        image.src = url;
        art.appendChild(image);
      }
      button.appendChild(art);
      button.appendChild(document.createTextNode(item.name));
      button.onclick = function () { openTitle(item, button); };
      slot.rail.appendChild(button);
      return button;
    });
    setRow(index + 1, buttons);
    slot.section.hidden = false;
  }
  function loadHome() {
    if (!session) return;
    if (requestController) requestController.abort();
    requestController = new AbortController();
    var signal = requestController.signal, current = ++generation;
    var remaining = sectionNames.length, failures = 0;
    login.hidden = true;
    refresh.hidden = signout.hidden = false;
    status.textContent = "Loading your library…";
    container.textContent = "";
    rows = [];
    remembered = [];
    setRow(0, [refresh, signout]);
    focus(refresh);
    slots = railNames.map(function (name) {
      var section = document.createElement("section");
      section.hidden = true;
      var heading = document.createElement("h2");
      heading.textContent = name;
      section.appendChild(heading);
      var rail = document.createElement("div");
      rail.className = "rail";
      section.appendChild(rail);
      container.appendChild(section);
      return { section: section, rail: rail };
    });
    sectionNames.forEach(function (section) {
      request(endpoint + section, { headers: { Authorization: "Bearer " + session }, signal: signal }).then(function (data) {
        if (current !== generation) return;
        (data.rails || []).forEach(function (rail) {
          var index = ["continue", "watchlist", "trending", "releases"].indexOf(rail.id);
          if (index !== -1) renderRail(index, rail.items);
        });
        if (data.notice) failures++;
      }, function (error) {
        if (current !== generation) return;
        if (error.status === 401 || error.status === 403) {
          showLogin(error.status === 403 ? "This account cannot access Novi preview." : "Session expired. Sign in again.");
        } else failures++;
      }).then(function () {
        if (current !== generation) return;
        if (--remaining === 0) status.textContent = failures ? "Some rows are unavailable. Select Refresh to retry." : "Your Novi library";
      });
    });
  }
  refresh.onclick = loadHome;
  signout.onclick = function () { showLogin("Signed out."); };
  login.onsubmit = function (event) {
    event.preventDefault();
    if (signin.disabled) return;
    signin.disabled = true;
    status.textContent = "Signing in…";
    var email = byId("email").value.trim(), password = byId("password").value;
    byId("password").value = "";
    request(endpoint + "config").then(function (config) {
      if (!imageUrl(config.url) || typeof config.publishableKey !== "string") throw new Error("Sign-in unavailable");
      return request(config.url + "/auth/v1/token?grant_type=password", {
        method: "POST",
        headers: { apikey: config.publishableKey, "content-type": "application/json" },
        body: JSON.stringify({ email: email, password: password }),
      });
    }).then(function (data) {
      if (typeof data.access_token !== "string" || !data.access_token) throw new Error("Missing session");
      session = data.access_token;
      loadHome();
    }).catch(function (error) {
      showLogin(error.status === 400 || error.status === 401 ? "Sign-in failed. Check your email and password." : "Sign-in unavailable. Try again.");
    });
  };
  window.addEventListener("keydown", function (event) {
    var code = event.keyCode || event.which;
    if (detail.open) {
      if (code === 461 || code === 27) { event.preventDefault(); closeTitle(); }
      if (code === 37 || code === 39) { event.preventDefault(); focus(code === 37 ? watch : back); }
      return;
    }
    if (!login.hidden) {
      if (code === 38 || code === 40) {
        event.preventDefault();
        focus(rows[0][Math.max(0, Math.min(2, column + (code === 38 ? -1 : 1)))]);
      }
      return;
    }
    var nextRow = row, nextColumn = column;
    if (code === 37) nextColumn = Math.max(0, column - 1);
    else if (code === 39) nextColumn = Math.min(rows[row].length - 1, column + 1);
    else if (code === 38 || code === 40) {
      var step = code === 38 ? -1 : 1;
      for (var index = row + step; index >= 0 && index < rows.length; index += step) {
        if (rows[index] && rows[index].length) { nextRow = index; nextColumn = remembered[index]; break; }
      }
    } else if (code === 13 && event.target !== rows[row][column]) {
      event.preventDefault();
      rows[row][column].click();
      return;
    } else return;
    event.preventDefault();
    if (nextRow !== row || nextColumn !== column) focus(rows[nextRow][nextColumn]);
  });
  showLogin("Sign in to load your library.");
})();
