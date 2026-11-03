(function () {
  "use strict";

  function byId(id) { return document.getElementById(id); }
  var origin = window.NOVI_TV_CONFIG.origin;
  var endpoint = origin + "/api/v1/tv/standalone?section=";
  var login = byId("login"), status = byId("status"), detail = byId("detail");
  var refresh = byId("refresh"), signout = byId("signout"), signin = byId("signin");
  var watch = byId("watch"), back = byId("back"), container = byId("rows");
  var nav = byId("nav"), tabs = Array.prototype.slice.call(nav.querySelectorAll("button"));
  var rotating = true, backdrops = Object.create(null);
  var view = "home", offset = 0, picks = [], pick = 0, currentTitle, titleRequest = 0, episodePage = 0;
  var detailButtons = [], featured = byId("featured"), search = byId("search"), settings = byId("settings");

  function authorized(section, signal) {
    return request(endpoint + section, { headers: { Authorization: "Bearer " + session }, signal: signal });
  }
  var railNames = ["Continue Watching", "Your Watchlist", "Trending", "New releases", "Search results"];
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
    nav.hidden = featured.hidden = search.hidden = settings.hidden = byId("heading").hidden = byId("pages").hidden = true;
    view = "home"; offset = 0; picks = []; currentTitle = null;
    backdrops = Object.create(null);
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

  function pathFor(item) {
    var id = String(item.tvdbId);
    return (item.mediaType === "series" || item.mediaType === "movie") && /^[1-9][0-9]{0,11}$/.test(id) ? "/tv/title/" + item.mediaType + "/" + id : "";
  }

  function titleQuery(item) { return "&mediaType=" + item.mediaType + "&tvdbId=" + item.tvdbId; }

  function image(id, source) {
    var target = byId(id), url = imageUrl(source);
    target.hidden = !url;
    if (url) target.src = url;
    else target.removeAttribute("src");
    target.onerror = function () { target.hidden = true; };
  }

  function backdrop(id, item, current) {
    image(id, item.imageUrl);
    authorized("artwork" + titleQuery(item), requestController.signal).then(function (data) {
      if (current() && imageUrl(data.imageUrl)) image(id, data.imageUrl);
    }).catch(function () {});
  }

  function showFeature(index) {
    if (!picks.length || (picks.length === 1 && index !== 0)) return;
    pick = (index + picks.length) % picks.length;
    var item = picks[pick], current = generation, position = pick;
    featured.hidden = false;
    byId("feature-name").textContent = item.name;
    byId("feature-meta").textContent = [item.year, item.mediaType === "movie" ? "Movie" : "Series"].filter(Boolean).join(" · ");
    byId("feature-overview").textContent = item.overview || "";
    byId("count").textContent = (pick + 1) + " / " + picks.length;
    byId("feature-play").href = origin + pathFor(item);
    backdrop("feature-art", item, function () { return generation === current && pick === position; });
  }
  var rotation = byId("rotation");
  rotation.onclick = function () {
    rotating = !rotating;
    rotation.textContent = rotating ? "\u275A\u275A" : "\u25B6";
    rotation.setAttribute("aria-label", rotating ? "Pause carousel rotation" : "Resume carousel rotation");
  };
  setInterval(function () {
    if (rotating && !featured.hidden && !detail.open && !document.hidden && !featured.contains(document.activeElement)) showFeature(pick + 1);
  }, 10000);
  byId("previous").onclick = function () { showFeature(pick - 1); };
  byId("next").onclick = function () { showFeature(pick + 1); };
  byId("feature-info").onclick = function () { if (picks.length) openTitle(picks[pick], this); };
  var season = byId("season"), episodeStatus = byId("episode-status"), episodes = byId("episodes");
  var previousEpisodes = byId("prev-episodes"), nextEpisodes = byId("next-episodes");

  function loadTitle(number, page) {
    var item = currentTitle, revision = ++titleRequest, list = byId("episode-list");
    if (!episodes.hidden && document.activeElement !== season) focus(season);
    detailButtons = episodes.hidden ? [back, watch] : [back, watch, season];
    list.textContent = "";
    previousEpisodes.hidden = nextEpisodes.hidden = true;
    episodeStatus.textContent = "Loading episodes...";
    authorized("title" + titleQuery(item) + "&season=" + number + "&page=" + page).then(function (data) {
      if (!detail.open || revision !== titleRequest) return;
      byId("synopsis").textContent = data.overview || item.overview || "";
      byId("title-meta").textContent = [data.year, data.runtime ? data.runtime + " min" : "", (data.genres || []).slice(0, 3).join(", ")].filter(Boolean).join(" · ");
      if (!data.seasons || !data.seasons.length) return;
      episodes.hidden = false;
      season.textContent = "";
      data.seasons.forEach(function (number) {
        var option = document.createElement("option");
        option.value = number;
        option.textContent = number === 0 ? "Specials" : "Season " + number;
        season.appendChild(option);
      });
      season.value = data.season;
      episodePage = data.page;
      detailButtons = [back, watch, season];
      (data.episodes || []).forEach(function (episode) {
        var link = document.createElement("a");
        link.className = "episode";
        link.href = origin + pathFor(item) + "?season=" + episode.seasonNumber + "&episode=" + episode.episodeNumber + "#episodes";
        link.textContent = "E" + episode.episodeNumber + " · " + (episode.name || "Episode " + episode.episodeNumber);
        list.appendChild(link);
        detailButtons.push(link);
      });
      previousEpisodes.hidden = !episodePage;
      nextEpisodes.hidden = !data.hasNext;
      if (!previousEpisodes.hidden) detailButtons.push(previousEpisodes);
      if (!nextEpisodes.hidden) detailButtons.push(nextEpisodes);
      episodeStatus.textContent = data.episodes && data.episodes.length ? "" : "No episodes in this season.";
    }).catch(function () {
      if (detail.open && revision === titleRequest) episodeStatus.textContent = "Episodes could not load.";
    });
  }

  function openTitle(item, button) {
    var path = pathFor(item);
    if (!path) return;
    currentTitle = item;
    returnFocus = button;
    byId("title").textContent = item.name;
    byId("title-meta").textContent = item.year || "";
    byId("synopsis").textContent = item.overview || item.detail || "";
    episodes.hidden = true;
    watch.href = origin + path;
    detailButtons = [back, watch];
    detail.showModal();
    detail.scrollTop = 0;
    focus(back);
    backdrop("title-art", item, function () { return detail.open && currentTitle === item; });
    loadTitle("", 0);
  }

  function closeTitle() {
    titleRequest++;
    currentTitle = null;
    detail.close();
    focus(returnFocus);
  }
  back.onclick = closeTitle;
  detail.addEventListener("cancel", function (event) { event.preventDefault(); closeTitle(); });
  season.onchange = function () { loadTitle(season.value, 0); };
  previousEpisodes.onclick = function () { loadTitle(season.value, episodePage - 1); };
  nextEpisodes.onclick = function () { loadTitle(season.value, episodePage + 1); };

  function renderRail(index, items) {
    var slot = slots[index];
    if (!Array.isArray(items) || !items.length) { slot.section.hidden = true; return; }
    var buttons = items.slice(0, 36).map(function (item, position) {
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
      if (typeof item.progress === "number") {
        var progress = document.createElement("span");
        progress.className = "progress";
        progress.style.width = Math.min(100, Math.max(0, item.progress)) + "%";
        art.appendChild(progress);
      }
      var name = document.createElement("strong"), meta = document.createElement("small");
      name.textContent = item.name;
      meta.textContent = item.detail || [item.year, item.mediaType === "movie" ? "Movie" : "Series"].filter(Boolean).join(" · ");
      button.appendChild(name);
      button.appendChild(meta);
      button.onclick = function () { openTitle(item, button); };
      slot.rail.appendChild(button);
      return button;
    });
    setRow(index + 2, buttons);
    slot.section.hidden = false;
  }

  function loadHome(term) {
    if (!session) return;
    if (requestController) requestController.abort();
    requestController = new AbortController();
    var signal = requestController.signal, current = ++generation;
    var sections = view === "watchlist" ? ["watchlist"] : view === "search" ? (term ? ["search"] : []) :
      view === "settings" ? [] : ["continue", "watchlist", "discovery"];
    var remaining = sections.length, failures = 0, itemCount = 0;
    login.hidden = featured.hidden = byId("pages").hidden = true;
    nav.hidden = false;
    search.hidden = view !== "search";
    settings.hidden = view !== "settings";
    var selected;
    tabs.forEach(function (button) {
      if (button.getAttribute("data-view") === view) {
        selected = button;
        button.setAttribute("aria-current", "page");
      } else button.removeAttribute("aria-current");
    });
    byId("heading").hidden = view === "home";
    byId("heading").textContent = selected.textContent;
    status.textContent = remaining ? "Loading your titles..." : "";
    container.textContent = "";
    rows = [];
    remembered = [];
    picks = [];
    setRow(0, tabs);
    if (view === "settings") setRow(1, [refresh, signout]);
    if (view === "search") setRow(1, [byId("query"), byId("submit-search")]);
    focus(view === "search" && !term ? byId("query") : selected);
    slots = railNames.map(function (name) {
      var section = document.createElement("section");
      section.hidden = true;
      var heading = document.createElement("h2");
      heading.textContent = name;
      section.appendChild(heading);
      var rail = document.createElement("div");
      rail.className = view === "watchlist" || view === "search" ? "grid" : "rail";
      section.appendChild(rail);
      container.appendChild(section);
      return { section: section, rail: rail };
    });
    sections.forEach(function (section) {
      authorized(section + "&view=" + view + "&offset=" + offset + "&q=" + encodeURIComponent(term || ""), signal).then(function (data) {
        if (current !== generation) return;
        (data.rails || []).forEach(function (rail) {
          var index = ["continue", "watchlist", "trending", "releases", "search"].indexOf(rail.id);
          if (index !== -1) { renderRail(index, rail.items); itemCount += rail.items.length; }
        });
        if (data.grid) {
          renderRail(1, data.grid.items);
          itemCount += data.grid.items.length;
          offset = data.grid.offset;
          var previous = byId("prev-page"), next = byId("next-page");
          previous.hidden = offset === 0;
          next.hidden = offset + 30 >= data.grid.total;
          var pages = [previous, next].filter(function (button) { return !button.hidden; });
          byId("pages").hidden = !pages.length;
          if (pages.length) setRow(7, pages);
        }
        if (view === "home" && data.featured) {
          picks = data.featured.filter(pathFor);
          if (picks.length) {
            byId("previous").hidden = byId("next").hidden = rotation.hidden = picks.length === 1;
            setRow(1, [byId("feature-play"), byId("feature-info"), byId("previous"), byId("next"), rotation].filter(function (button) { return !button.hidden; }));
            showFeature(0);
          }
        }
        if (data.notice) failures++;
      }).catch(function (error) {
        if (current !== generation) return;
        if (error.status === 401 || error.status === 403) {
          showLogin(error.status === 403 ? "This account cannot access Novi preview." : "Session expired. Sign in again.");
        } else failures++;
      }).then(function () {
        if (current !== generation) return;
        if (--remaining === 0) status.textContent = failures ? "Some titles could not load. Select this tab again to retry." : itemCount ? "" : "No titles found.";
      });
    });
  }
  tabs.forEach(function (button) {
    button.onclick = function () { view = button.getAttribute("data-view"); offset = 0; loadHome(); };
  });
  search.onsubmit = function (event) {
    event.preventDefault();
    var term = byId("query").value.trim();
    if (term.length >= 2) loadHome(term);
  };
  byId("prev-page").onclick = function () { offset = Math.max(0, offset - 30); loadHome(); };
  byId("next-page").onclick = function () { offset += 30; loadHome(); };
  refresh.onclick = function () { view = "home"; offset = 0; loadHome(); };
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
      if (code === 13 && event.target === window && document.activeElement !== season) {
        event.preventDefault(); document.activeElement.click();
      } else if (code >= 37 && code <= 40 && !(event.target === season && (code === 37 || code === 39))) {
        var position = detailButtons.indexOf(document.activeElement);
        event.preventDefault();
        focus(detailButtons[Math.max(0, Math.min(detailButtons.length - 1, position + (code === 37 || code === 38 ? -1 : 1)))]);
      }
      return;
    }
    if (!login.hidden) {
      if (code === 38 || code === 40) {
        event.preventDefault();
        focus(rows[0][Math.max(0, Math.min(2, column + (code === 38 ? -1 : 1)))]);
      }
      return;
    }
    if (event.target === byId("query") && (code === 37 || code === 39 || code === 13)) return;
    var nextRow = row, nextColumn = column;
    if (((view === "search" && row === 6) || (view === "watchlist" && row === 3)) && (code === 38 || code === 40)) {
      var columns = window.innerWidth < 1500 ? 5 : 6;
      var target = column + (code === 38 ? -columns : columns);
      if (target >= 0 && target < rows[row].length) {
        event.preventDefault(); focus(rows[row][target]); return;
      }
    }
    if (code === 37) nextColumn = Math.max(0, column - 1);
    else if (code === 39) nextColumn = Math.min(rows[row].length - 1, column + 1);
    else if (code === 38 || code === 40) {
      var step = code === 38 ? -1 : 1;
      for (var index = row + step; index >= 0 && index < rows.length; index += step) {
        if (rows[index] && rows[index].length) { nextRow = index; nextColumn = index === 1 && view === "home" ? Math.min(1, remembered[index]) : remembered[index]; break; }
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
