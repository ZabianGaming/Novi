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
  var detailRows = [], featured = byId("featured"), search = byId("search"), settings = byId("settings");

  var storageKey = "novi.tv.auth.v1:" + origin;
  var refreshToken = null, refreshRequest = null, authRevision = 0;
  var retrySession = byId("retry-session");

  function storeRefreshToken(token) {
    refreshToken = token;
    try {
      if (token) window.localStorage.setItem(storageKey, token);
      else window.localStorage.removeItem(storageKey);
    } catch (error) { /* Storage can be unavailable on the TV. */ }
  }

  function authRequest(path, options) {
    return request(endpoint + "config").then(function (config) {
      if (!imageUrl(config.url) || typeof config.publishableKey !== "string") throw new Error("Sign-in unavailable");
      options.headers.apikey = config.publishableKey;
      return request(config.url + "/auth/v1/" + path, options);
    });
  }

  function exchangeToken(grant, credentials) {
    return authRequest("token?grant_type=" + grant, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
    }).then(function (data) {
      if (typeof data.access_token !== "string" || !data.access_token ||
          typeof data.refresh_token !== "string" || !data.refresh_token) throw new Error("Missing session");
      return data;
    });
  }

  function refreshSession() {
    if (refreshRequest) return refreshRequest;
    var revision = authRevision;
    refreshRequest = exchangeToken("refresh_token", { refresh_token: refreshToken }).then(function (data) {
      if (revision === authRevision) {
        session = data.access_token;
        storeRefreshToken(data.refresh_token);
      }
      return data.access_token;
    }).catch(function (error) {
      if (revision === authRevision && ["refresh_token_not_found", "refresh_token_already_used",
          "session_not_found", "session_expired", "user_not_found", "user_banned"].indexOf(error.code) >= 0) {
        storeRefreshToken(null);
        showLogin("Session expired. Sign in again.");
      }
      throw error;
    }).finally(function () { refreshRequest = null; });
    return refreshRequest;
  }

  function authorized(section, signal, options) {
    var token = session, revision = authRevision;
    options = options || {};
    function send(accessToken) {
      if (revision !== authRevision || (signal && signal.aborted)) return Promise.reject(new Error("Request cancelled"));
      options.headers = options.headers || {};
      options.headers.Authorization = "Bearer " + accessToken;
      options.signal = signal;
      return request(endpoint + section, options);
    }
    return send(token).catch(function (error) {
      if (error.status !== 401 || !refreshToken || revision !== authRevision || (signal && signal.aborted)) throw error;
      return (token === session ? refreshSession() : Promise.resolve(session)).then(send);
    });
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
      if (response.status === 204) return;
      return response.json().then(function (data) {
        if (!response.ok) {
          var error = new Error("Request failed");
          error.status = response.status;
          error.code = data && data.error_code;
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

  function focus(button, smooth) {
    if (!button) return;
    button.focus({ preventScroll: true });
    var behavior = smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto";
    var rail = button.closest(".rail");
    var target = button.getBoundingClientRect();
    if (rail) {
      var railBounds = rail.getBoundingClientRect();
      // Allow room for the focus ring and the card's scale animation.
      var inset = 24;
      if (target.left < railBounds.left + inset) rail.scrollLeft += target.left - railBounds.left - inset;
      else if (target.right > railBounds.right - inset) rail.scrollLeft += target.right - railBounds.right + inset;
    }

    var dialogActive = detail.open && detail.contains(button);
    var scroller = dialogActive ? detail : window;
    var viewport = dialogActive ? detail.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    var top = viewport.top + (dialogActive ? 24 : nav.parentElement.offsetHeight + 16);
    var bottom = viewport.bottom - Math.round(window.innerHeight * 0.15);
    var hero = button.closest(".hero");
    var heroTop = hero ? hero.getBoundingClientRect().top : top;
    var position = dialogActive ? detail.scrollTop : window.scrollY;
    var delta = 0;
    if (!dialogActive && nav.contains(button)) delta = -position;
    else if (heroTop < top && target.bottom - heroTop <= bottom - top) delta = heroTop - top;
    else if (target.top < top) delta = target.top - top;
    else if (target.bottom > bottom) delta = target.bottom - bottom;
    if (delta) scroller.scrollTo({ top: Math.max(0, position + delta), behavior: behavior });
  }

  function showLogin(message) {
    generation++;
    authRevision++;
    if (requestController) requestController.abort();
    requestController = null;
    session = null;
    container.textContent = "";
    if (detail.open) detail.close();
    nav.hidden = featured.hidden = search.hidden = settings.hidden = byId("heading").hidden = byId("pages").hidden = true;
    byId("playlist-list").hidden = true;
    view = "home"; offset = 0; picks = []; currentTitle = null;
    backdrops = Object.create(null);
    login.hidden = false;
    signin.disabled = retrySession.disabled = false;
    retrySession.hidden = !refreshToken;
    status.textContent = message;
    var controls = [byId("email"), byId("password"), signin];
    if (refreshToken) controls.push(retrySession);
    setRow(0, controls);
    rows.length = 1;
    focus(refreshToken ? retrySession : byId("email"));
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
    byId("feature-meta").textContent = [item.year, item.mediaType === "movie" ? "Movie" : "Series"].filter(Boolean).join(" Â· ");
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

  var saveTitle = byId("save-title"), markTitle = byId("mark-title"), playlistTitle = byId("playlist-title");
  var picker = byId("playlist-picker"), playlistChoice = byId("playlist-choice"), playlistAdd = byId("playlist-add");
  var actionStatus = byId("action-status"), saved = false, watched = false, writing = false;
  var episodeRows = [];

  function rebuildDetailRows() {
    detailRows = [[back], [watch, saveTitle, playlistTitle, markTitle].filter(function (button) { return !button.disabled; })];
    if (!picker.hidden) detailRows.push([playlistChoice, playlistAdd].filter(function (button) { return !button.disabled; }));
    if (!episodes.hidden) {
      detailRows.push([season]);
      detailRows = detailRows.concat(episodeRows);
      var pages = [previousEpisodes, nextEpisodes].filter(function (button) { return !button.hidden; });
      if (pages.length) detailRows.push(pages);
    }
  }

  function writeAction(action, value, extra, onSaved) {
    if (writing || !currentTitle) return;
    var item = currentTitle, revision = titleRequest;
    writing = true;
    actionStatus.textContent = "Saving...";
    var body = { action: action, value: value, mediaType: item.mediaType, tvdbId: item.tvdbId };
    Object.keys(extra).forEach(function (key) { body[key] = extra[key]; });
    authorized("action", null, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function () {
      if (!detail.open || currentTitle !== item || revision !== titleRequest) return;
      actionStatus.textContent = action === "playlist" ? "Added to playlist." : "";
      onSaved();
    }).catch(function (error) {
      if (error.status === 401 || error.status === 403) showLogin("Sign in again to update your library.");
      else if (detail.open && currentTitle === item) actionStatus.textContent = "Could not save the change. Try again.";
    }).then(function () { writing = false; });
  }

  saveTitle.onclick = function () {
    writeAction("watchlist", !saved, {}, function () {
      saved = !saved;
      saveTitle.textContent = saved ? "Remove from Watchlist" : "Add to Watchlist";
      saveTitle.setAttribute("aria-pressed", String(saved));
    });
  };
  markTitle.onclick = function () {
    writeAction("watched", !watched, {}, function () { loadTitle(season.value, episodePage); });
  };
  playlistTitle.onclick = function () {
    if (!picker.hidden) { picker.hidden = true; rebuildDetailRows(); return; }
    var item = currentTitle;
    picker.hidden = false;
    playlistChoice.textContent = "";
    playlistAdd.disabled = true;
    rebuildDetailRows();
    authorized("playlists").then(function (data) {
      if (!detail.open || currentTitle !== item || picker.hidden) return;
      (data.playlists || []).forEach(function (playlist) {
        var option = document.createElement("option");
        option.value = playlist.id;
        option.textContent = playlist.name;
        playlistChoice.appendChild(option);
      });
      playlistAdd.disabled = !playlistChoice.options.length;
      if (playlistAdd.disabled) actionStatus.textContent = "Create a playlist in Novi first.";
      rebuildDetailRows();
    }).catch(function () { if (detail.open && currentTitle === item) actionStatus.textContent = "Playlists could not load."; });
  };
  playlistAdd.onclick = function () {
    writeAction("playlist", true, { playlistId: playlistChoice.value }, function () {
      picker.hidden = true;
      rebuildDetailRows();
      focus(playlistTitle);
    });
  };

  function loadTitle(number, page) {
    var item = currentTitle, revision = ++titleRequest, list = byId("episode-list");
    if (list.contains(document.activeElement) || document.activeElement === previousEpisodes || document.activeElement === nextEpisodes) focus(season);
    list.textContent = "";
    episodeRows = [];
    previousEpisodes.hidden = nextEpisodes.hidden = true;
    rebuildDetailRows();
    episodeStatus.textContent = "Loading episodes...";
    authorized("title" + titleQuery(item) + "&season=" + number + "&page=" + page).then(function (data) {
      if (!detail.open || revision !== titleRequest) return;
      byId("synopsis").textContent = data.overview || item.overview || "";
      byId("title-meta").textContent = [data.year, data.runtime ? data.runtime + " min" : "", (data.genres || []).slice(0, 3).join(", ")].filter(Boolean).join(" Â· ");
      saved = data.saved === true;
      watched = data.watched === true;
      saveTitle.disabled = false;
      markTitle.disabled = !data.canMark;
      saveTitle.textContent = saved ? "Remove from Watchlist" : "Add to Watchlist";
      saveTitle.setAttribute("aria-pressed", String(saved));
      markTitle.textContent = watched ? "Mark unwatched" : "Mark watched";
      markTitle.setAttribute("aria-pressed", String(watched));
      if (!data.seasons || !data.seasons.length) { rebuildDetailRows(); return; }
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
      (data.episodes || []).forEach(function (episode) {
        var article = document.createElement("article"), copy = document.createElement("div");
        var heading = document.createElement("h3"), meta = document.createElement("small"), summary = document.createElement("p");
        article.className = "episode";
        var url = imageUrl(episode.imageUrl);
        if (url) {
          var thumb = document.createElement("img");
          thumb.src = url;
          thumb.alt = "";
          thumb.loading = "lazy";
          article.appendChild(thumb);
        }
        article.appendChild(copy);
        heading.textContent = episode.name || "Episode " + episode.episodeNumber;
        meta.textContent = ["S" + episode.seasonNumber + " E" + episode.episodeNumber, episode.runtimeMinutes ? episode.runtimeMinutes + " min" : "", episode.aired].filter(Boolean).join(" Â· ");
        summary.textContent = episode.overview || "";
        copy.appendChild(meta);
        copy.appendChild(heading);
        copy.appendChild(summary);
        var buttons = [];
        if (episode.available) {
          var link = document.createElement("a");
          link.href = origin + pathFor(item) + "?season=" + episode.seasonNumber + "&episode=" + episode.episodeNumber + "#episodes";
          link.className = "pill";
          link.textContent = episode.watched ? "Replay on Novi" : episode.progress > 0 ? "Resume on Novi" : "Play on Novi";
          copy.appendChild(link);
          buttons.push(link);
        }
        var mark = document.createElement("button");
        mark.textContent = episode.watched ? "Mark unwatched" : "Mark watched";
        mark.onclick = function () {
          writeAction("watched", !episode.watched, { season: episode.seasonNumber, episode: episode.episodeNumber }, function () {
            episode.watched = !episode.watched;
            mark.textContent = episode.watched ? "Mark unwatched" : "Mark watched";
            var progress = copy.querySelector(".episode-progress");
            progress.textContent = episode.watched ? "Watched" : "";
            if (link) link.textContent = episode.watched ? "Replay on Novi" : "Play on Novi";
          });
        };
        copy.appendChild(mark);
        buttons.push(mark);
        var progress = document.createElement("p");
        progress.className = "episode-progress";
        progress.textContent = episode.watched ? "Watched" : episode.progress > 0 ? episode.progress + "% watched" : "";
        copy.appendChild(progress);
        list.appendChild(article);
        episodeRows.push(buttons);
      });
      previousEpisodes.hidden = !episodePage;
      nextEpisodes.hidden = !data.hasNext;
      rebuildDetailRows();
      episodeStatus.textContent = data.episodes && data.episodes.length ? "" : "No episodes in this season.";
    }).catch(function () {
      if (detail.open && revision === titleRequest) {
        episodeStatus.textContent = "Episodes could not load.";
        actionStatus.textContent = "Title data could not load. Reopen this title to retry.";
      }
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
    picker.hidden = true;
    saveTitle.disabled = markTitle.disabled = true;
    actionStatus.textContent = "";
    rebuildDetailRows();
    detail.showModal();
    detail.scrollTop = 0;
    focus(watch);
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
      meta.textContent = item.detail || [item.year, item.mediaType === "movie" ? "Movie" : "Series"].filter(Boolean).join(" Â· ");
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
      view === "settings" || view === "playlists" ? [] : ["continue", "watchlist", "discovery"];
    var remaining = sections.length, failures = 0, itemCount = 0;
    login.hidden = featured.hidden = byId("pages").hidden = true;
    nav.hidden = false;
    search.hidden = view !== "search";
    settings.hidden = view !== "settings";
    byId("playlist-list").hidden = view !== "playlists";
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
      rail.className = view === "watchlist" || view === "search" || view === "playlists" ? "grid" : "rail";
      section.appendChild(rail);
      container.appendChild(section);
      return { section: section, rail: rail };
    });
    if (view === "playlists") loadPlaylists(current, signal);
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
  function loadPlaylists(current, signal) {
    var list = byId("playlist-list");
    list.textContent = "";
    status.textContent = "Loading playlists...";
    authorized("playlists", signal).then(function (data) {
      if (current !== generation) return;
      var buttons = (data.playlists || []).map(function (playlist) {
        var button = document.createElement("button");
        button.textContent = playlist.name;
        button.onclick = function () {
          var selection = ++playlistRevision;
          status.textContent = "Loading titles...";
          authorized("playlist&id=" + encodeURIComponent(playlist.id), signal).then(function (result) {
            if (current !== generation || selection !== playlistRevision) return;
            var rail = result.rails[0];
            slots[4].rail.textContent = "";
            slots[4].section.firstChild.textContent = rail.title;
            rows[6] = [];
            renderRail(4, rail.items);
            status.textContent = rail.items.length ? "" : "This playlist is empty.";
          }).catch(function () { if (current === generation && selection === playlistRevision) status.textContent = "Playlist could not load."; });
        };
        list.appendChild(button);
        return button;
      });
      setRow(1, buttons);
      status.textContent = buttons.length ? "" : "No playlists yet.";
    }).catch(function () { if (current === generation) status.textContent = "Playlists could not load."; });
  }
  var playlistRevision = 0;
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
  signout.onclick = function () {
    var token = session, savedToken = refreshToken;
    var pending = refreshRequest;
    storeRefreshToken(null);
    showLogin("Signed out.");
    function revoke(accessToken) {
      return authRequest("logout?scope=local", {
        method: "POST", headers: { Authorization: "Bearer " + accessToken },
      });
    }
    (pending ? pending.catch(function () { return token; }) : Promise.resolve(token)).then(revoke).catch(function (error) {
      if (error.status === 401 && savedToken && !pending) {
        return exchangeToken("refresh_token", { refresh_token: savedToken }).then(function (data) { return revoke(data.access_token); });
      }
    }).catch(function () { /* The local session is already cleared. */ });
  };

  function restoreSession() {
    signin.disabled = retrySession.disabled = true;
    login.hidden = true;
    status.textContent = "Restoring your session…";
    refreshSession().then(function () { loadHome(); }).catch(function () {
      if (refreshToken) showLogin("Could not restore your session. Try again when connected.");
    });
  }

  retrySession.onclick = restoreSession;
  login.onsubmit = function (event) {
    event.preventDefault();
    if (signin.disabled) return;
    signin.disabled = retrySession.disabled = true;
    status.textContent = "Signing in…";
    var email = byId("email").value.trim(), password = byId("password").value;
    byId("password").value = "";
    exchangeToken("password", { email: email, password: password }).then(function (data) {
      session = data.access_token;
      storeRefreshToken(data.refresh_token);
      loadHome();
    }).catch(function (error) {
      showLogin(error.status === 400 || error.status === 401 ? "Sign-in failed. Check your email and password." : "Sign-in unavailable. Try again.");
    });
  };
  window.addEventListener("keydown", function (event) {
    var code = event.keyCode || event.which;
    if (detail.open) {
      if (code === 461 || code === 27) { event.preventDefault(); closeTitle(); }
      if (code === 13 && event.target === window && document.activeElement.tagName !== "SELECT") {
        event.preventDefault(); document.activeElement.click();
      } else if (code >= 37 && code <= 40 && !(event.target && event.target.tagName === "SELECT" && (code === 37 || code === 39))) {
        var group = detailRows.findIndex(function (buttons) { return buttons.indexOf(document.activeElement) >= 0; });
        if (group < 0) return;
        var buttons = detailRows[group], position = buttons.indexOf(document.activeElement);
        event.preventDefault();
        if (code === 38 || code === 40) {
          if (code === 38 && group === 1 && event.repeat) return;
          var adjacent = detailRows[group + (code === 38 ? -1 : 1)];
          if (adjacent) focus(adjacent[0], true);
        } else focus(buttons[position + (code === 37 ? -1 : 1)]);
      }
      return;
    }
    if (!login.hidden) {
      if (code === 38 || code === 40) {
        event.preventDefault();
        focus(rows[0][Math.max(0, Math.min(rows[0].length - 1, column + (code === 38 ? -1 : 1)))]);
      }
      return;
    }
    if (!session) return;
    if (event.target === byId("query") && (code === 37 || code === 39 || code === 13)) return;
    var nextRow = row, nextColumn = column;
    if ((((view === "search" || view === "playlists") && row === 6) || (view === "watchlist" && row === 3)) && (code === 38 || code === 40)) {
      var columns = window.innerWidth < 1500 ? 5 : 6;
      var target = column + (code === 38 ? -columns : columns);
      if (target >= 0 && target < rows[row].length) {
        event.preventDefault(); focus(rows[row][target], true); return;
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
    if (view === "home" && row === 1 && code === 38 && event.repeat) return;
    if (nextRow !== row || nextColumn !== column) focus(rows[nextRow][nextColumn], nextRow !== row);
  });
  try { refreshToken = window.localStorage.getItem(storageKey); }
  catch (error) { /* Continue with manual sign-in. */ }
  if (refreshToken) restoreSession();
  else showLogin("Sign in to load your library.");
})();
