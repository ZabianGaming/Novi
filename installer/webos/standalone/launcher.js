(function () {
  "use strict";

  function byId(id) { return document.getElementById(id); }
  // Back: LG (461), Samsung Tizen (10009) and Escape for browsers.
  function isBack(code) { return code === 461 || code === 10009 || code === 27; }
  var origin = window.NOVI_TV_CONFIG.origin;
  var hosted = window.NOVI_TV_CONFIG.hosted === true;
  var tizen = window.NOVI_TV_CONFIG.platform === "tizen";
  var endpoint = origin + (hosted ? "/api/v1/tv/browser?section=" : "/api/v1/tv/standalone?section=");
  var login = byId("login"), status = byId("status"), detail = byId("detail");
  var refresh = byId("refresh"), signout = byId("signout"), signin = byId("signin");
  var watch = byId("watch"), back = byId("back"), container = byId("rows");
  var nav = byId("nav"), tabs = Array.prototype.slice.call(nav.querySelectorAll("button"));
  var sidebar = byId("sidebar"), shade = byId("shade"), preview = byId("preview");
  var homeScrollFrame, homePreviewTimer;
  var sidebarOpen = false, sidebarReturn, previewKey, previewTimer, previewController;
  var backdrops = Object.create(null), summaries = Object.create(null);
  var view = "home", offset = 0, genre = null, returnGenre = null, currentTitle, titleRequest = 0;
  var detailRows = [], search = byId("search"), searchBack = byId("back-to-search"), recentSearches = byId("recent-searches"), settings = byId("settings");
  var defaultCaptions = byId("default-captions"), autoUpdateCheck = byId("auto-update-check");
  var episodeAutoplay = byId("episode-autoplay"), autoplayStatus = byId("episode-autoplay-status");
  var autoplayEnabled, autoplayRequest;
  function updateEpisodeAutoplay(method) {
    if (autoplayRequest) return;
    var revision = authRevision;
    var options = method === "POST" ? {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !autoplayEnabled }),
    } : undefined;
    episodeAutoplay.setAttribute("aria-disabled", "true");
    autoplayStatus.textContent = options ? "Saving…" : "Loading autoplay setting…";
    autoplayRequest = authorized("episode-autoplay", null, options).then(function (data) {
      if (revision !== authRevision) return;
      autoplayEnabled = data.enabled;
      episodeAutoplay.setAttribute("aria-pressed", String(autoplayEnabled));
      episodeAutoplay.querySelector("span").textContent = autoplayEnabled ? "On" : "Off";
      autoplayStatus.textContent = "";
    }).catch(function () {
      if (revision === authRevision) autoplayStatus.textContent = "Autoplay setting unavailable. Select to retry.";
    }).then(function () {
      if (revision !== authRevision) return;
      autoplayRequest = null;
      episodeAutoplay.removeAttribute("aria-disabled");
    });
  }
  episodeAutoplay.onclick = function () { updateEpisodeAutoplay(autoplayEnabled === undefined ? "GET" : "POST"); };

  function bindTvPreference(button, name) {
    var key = "novi.tv.preference:" + name, enabled = false;
    try { enabled = window.localStorage.getItem(key) === "on"; }
    catch { /* Keep the preference in memory when storage is unavailable. */ }
    function render() {
      button.setAttribute("aria-pressed", String(enabled));
      button.querySelector("span").textContent = enabled ? "On" : "Off";
    }
    button.onclick = function () {
      enabled = !enabled;
      render();
      try { window.localStorage.setItem(key, enabled ? "on" : "off"); }
      catch { /* The current launch still uses the selected preference. */ }
    };
    render();
    return function () { return enabled; };
  }

  var captionsEnabled = bindTvPreference(defaultCaptions, "captions");
  var checkOnLaunch = bindTvPreference(autoUpdateCheck, "update-check");
  var updateButton = byId("check-for-updates"), updateStatus = byId("update-availability");
  var updateNotice = byId("update-notice"), launchUpdateChecked = false, updateRequest = null;
  var installedVersion = window.NOVI_TV_CONFIG.version;

  var storageKey = "novi.tv.auth.v1:" + origin;
  var catalogKey = "novi.tv.home-catalog.v1:" + origin + (hosted ? ":" + window.NOVI_TV_CONFIG.accountId : ""), homeCatalog;
  var refreshToken = null, refreshRequest = null, authRevision = 0;
  var retrySession = byId("retry-session");
  var qrPairing = window.createNoviTvPairing ? window.createNoviTvPairing(byId("tv-pairing"), {
    origin: origin, target: hosted ? "browser" : "ipk", onChange: updateLoginRows,
    onSignInState: function (signing) {
      byId("login-layout").hidden = signing;
      byId("auth-spinner").hidden = !signing;
      status.textContent = signing ? "Logging in…" : "";
      if (signing) {
        signin.disabled = retrySession.disabled = true;
        if (document.activeElement && typeof document.activeElement.blur === "function") document.activeElement.blur();
      } else {
        signin.disabled = retrySession.disabled = false;
        updateLoginRows();
      }
    },
    onSession: function (data, isCurrent) {
      if (hosted) return data.signedIn ? Promise.resolve() : Promise.reject(new Error("Sign-in incomplete"));
      var grant = data.grant, revision = authRevision;
      if (!grant || typeof grant.tokenHash !== "string" || !grant.userId) return Promise.reject(new Error("Missing sign-in grant"));
      return authRequest("verify", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token_hash: grant.tokenHash, type: "email" }),
      }).then(function (token) {
        if (!isCurrent() || revision !== authRevision || !token.user || token.user.id !== grant.userId ||
          !token.access_token || !token.refresh_token) throw new Error("Sign-in changed");
        return request(endpoint + "identity", { headers: { Authorization: "Bearer " + token.access_token } }).then(function (identity) {
          if (!isCurrent() || revision !== authRevision || identity.userId !== grant.userId) throw new Error("Sign-in changed");
          session = token.access_token; storeRefreshToken(token.refresh_token);
        });
      });
    },
    onSignedIn: function () { if (hosted) window.location.reload(); else loadHome(); },
  }) : null;
  function updateLoginRows() {
    if (login.hidden) return;
    var controls = [byId("email"), byId("password"), signin];
    if (!retrySession.hidden) controls.push(retrySession);
    if (qrPairing) controls = controls.concat(qrPairing.buttons());
    setRow(0, controls); rows.length = 1;
  }
  window.addEventListener("pagehide", function () { if (qrPairing) qrPairing.hide(); });
  window.addEventListener("pageshow", function (event) { if (event.persisted && qrPairing && !login.hidden) qrPairing.show(); });


  function storeRefreshToken(token) {
    refreshToken = token;
    try {
      if (token) window.localStorage.setItem(storageKey, token);
      else window.localStorage.removeItem(storageKey);
    } catch { /* Storage can be unavailable on the TV. */ }
  }

  function authRequest(path, options) {
    return request(endpoint + "config").then(function (config) {
      if (!imageUrl(config.url) || typeof config.publishableKey !== "string") throw new Error("Sign-in unavailable");
      options.headers.apikey = config.publishableKey;
      return request(config.url + "/auth/v1/" + path, options).catch(function (error) {
        error.tokenExchange = path.indexOf("token?") === 0;
        throw error;
      });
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

  function savedSessionRejected(error) {
    return error.tokenExchange && (error.status === 400 || error.status === 401 || error.status === 403) &&
      ["invalid_grant", "bad_jwt", "refresh_token_not_found", "refresh_token_already_used",
        "session_not_found", "session_expired", "user_not_found", "user_banned"].indexOf(error.code) >= 0;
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
    }).then(function (token) {
      refreshRequest = null;
      return token;
    }, function (error) {
      refreshRequest = null;
      throw error;
    });
    return refreshRequest;
  }

  function expireRejectedSession(error, revision) {
    if (revision !== authRevision || !savedSessionRejected(error)) return false;
    reportTvError("signed_out", "accounts", "warning", "The TV's saved sign-in was rejected, so it asked to sign in again.", null, null);
    storeRefreshToken(null);
    showLogin("Session expired. Sign in again.");
    return true;
  }

  function authorized(section, signal, options, timeoutMs) {
    var token = session, revision = authRevision;
    options = options || {};
    function send(accessToken) {
      if (revision !== authRevision || (signal && signal.aborted)) return Promise.reject(new Error("Request cancelled"));
      options.headers = options.headers || {};
      if (hosted) options.headers["X-Novi-TV-Account"] = window.NOVI_TV_CONFIG.accountId;
      else options.headers.Authorization = "Bearer " + accessToken;
      options.signal = signal;
      return request(endpoint + section, options, timeoutMs);
    }
    return send(token).catch(function (error) {
      if (hosted && error.code === "tv_account_changed") { window.location.reload(); throw error; }
      if (hosted && (error.status === 401 || error.status === 403)) { window.location.replace("/login?returnTo=" + encodeURIComponent(window.location.pathname + window.location.search)); throw error; }
      if (error.status !== 401 || !refreshToken || revision !== authRevision || (signal && signal.aborted)) throw error;
      return (token === session ? refreshSession() : Promise.resolve(session)).then(send, function (error) {
        if (section !== "updates" && !(signal && signal.aborted)) expireRejectedSession(error, revision);
        throw error;
      });
    });
  }

  // Rooted TVs with Homebrew Channel can download and install a newer IPK in
  // place. Anything else (stock webOS, browsers, tests) keeps the manual notice.
  var updatePrompt = byId("update-prompt"), updatePromptMessage = byId("update-prompt-message");
  var updateYes = byId("update-yes"), updateNo = byId("update-no");
  var pendingUpdate = null, updateInstalling = false, updateBridge = null;
  var manualUpdateText = " Install the IPK from GitHub Releases using webOS Dev Manager.";
  function homebrewAvailable() { return typeof window.PalmServiceBridge === "function"; }
  function installable(release) {
    return Boolean(release && homebrewAvailable() && /^https:\/\/github\.com\//.test(release.ipkUrl || "") && /^[0-9a-f]{64}$/.test(release.sha256 || ""));
  }
  function lunaCall(uri, params, onMessage) {
    var bridge = new window.PalmServiceBridge();
    bridge.onservicecallback = function (raw) {
      var message;
      try { message = JSON.parse(raw); } catch { message = { returnValue: false, errorText: "Unreadable installer response" }; }
      onMessage(message);
    };
    bridge.call(uri, JSON.stringify(params));
    return bridge;
  }
  function showUpdatePrompt(release) {
    pendingUpdate = release;
    updatePromptMessage.textContent = "A new update is found. Would you like to update now?";
    updateYes.hidden = updateNo.hidden = false;
    updateNo.textContent = "No";
    if (!updatePrompt.open) updatePrompt.showModal();
    updateYes.focus();
  }
  function closeUpdatePrompt() {
    if (updateInstalling) return;
    pendingUpdate = null;
    if (updatePrompt.open) updatePrompt.close();
    if (view === "settings") updateButton.focus();
  }
  // Holding the bridge keeps the subscription alive until the install ends.
  function releaseUpdateBridge() {
    var bridge = updateBridge;
    updateBridge = null;
    if (bridge && typeof bridge.cancel === "function") try { bridge.cancel(); } catch { /* Already closed. */ }
  }
  function updateFailed(text) {
    updateInstalling = false;
    releaseUpdateBridge();
    updatePromptMessage.textContent = "The update could not be installed" + (text ? ": " + text : ".") + manualUpdateText;
    updateYes.hidden = true;
    updateNo.hidden = false;
    updateNo.textContent = "Close";
    updateNo.focus();
    reportTvError("update_install_failed", "tv", "warning", "The TV could not install an app update through Homebrew Channel.", null, { errorText: text ? String(text).slice(0, 200) : null });
  }
  function installUpdate() {
    var release = pendingUpdate;
    if (!release || updateInstalling) return;
    updateInstalling = true;
    updateYes.hidden = updateNo.hidden = true;
    updatePromptMessage.textContent = "Downloading Novi " + release.version + "...";
    try {
      updateBridge = lunaCall("luna://org.webosbrew.hbchannel.service/install", { ipkUrl: release.ipkUrl, ipkHash: release.sha256, subscribe: true }, function (message) {
        if (!updateInstalling) return;
        if (message.returnValue === false || message.errorText) { updateFailed(message.errorText || message.statusText); return; }
        if (message.finished) {
          updateInstalling = false;
          releaseUpdateBridge();
          updatePromptMessage.textContent = "Novi " + release.version + " is installed. Restarting...";
          setTimeout(function () { window.location.reload(); }, 1500);
          return;
        }
        var progress = typeof message.progress === "number" && message.progress >= 0 ? " " + Math.min(100, Math.round(message.progress)) + "%" : "";
        updatePromptMessage.textContent = (message.statusText || "Installing Novi " + release.version) + progress;
      });
    } catch (error) { updateFailed(error && error.message); }
  }
  updateYes.onclick = installUpdate;
  updateNo.onclick = closeUpdatePrompt;
  updatePrompt.addEventListener("cancel", function (event) { event.preventDefault(); closeUpdatePrompt(); });

  function checkForUpdates(event) {
    if (!session || !installedVersion || updateRequest || tizen) return;
    var revision = authRevision, manual = Boolean(event);
    updateButton.setAttribute("aria-disabled", "true");
    updateStatus.textContent = "Checking for updates...";
    function versionNumber(version) {
      return version.split(".").reduce(function (value, part) { return value * 10000 + Number(part); }, 0);
    }
    updateRequest = authorized("updates").then(function (data) {
      if (revision !== authRevision) return;
      var release = data.release;
      var releasePattern = window.NOVI_TV_CONFIG.releaseChannel === "production" ? /^webos-production-v/ : /^webos-v/;
      if (release && !releasePattern.test(release.tag || "")) release = null;
      if (release && versionNumber(release.version) > versionNumber(installedVersion)) {
        var canInstall = installable(release);
        updateNotice.textContent = "Novi " + release.version + " is available." + (canInstall ? " Open Settings and choose Check for Updates to install it." : manualUpdateText);
        updateNotice.hidden = view === "settings";
        updateStatus.textContent = "Novi " + release.version + " is available." + (canInstall ? "" : manualUpdateText);
        if (manual && canInstall) showUpdatePrompt(release);
      } else {
        updateNotice.textContent = "";
        updateNotice.hidden = true;
        updateStatus.textContent = release ? "Novi " + installedVersion + " is up to date." : "No TV releases are published yet.";
      }
    }).catch(function (error) {
      if (revision === authRevision) {
        updateStatus.textContent = error.code === "release_access_missing" ? "GitHub release access is not configured for this server." :
          error.code === "release_access_rejected" ? "GitHub denied access to the release feed. Check the server's GitHub token." :
          "Could not check for updates. Try again later.";
        reportTvError("update_check_failed", "tv", "warning", "The TV could not check for app updates.", null, { errorCode: error.code || null, status: error.status || null });
      }
    }).then(function () {
      updateRequest = null;
      updateButton.setAttribute("aria-disabled", "false");
    });
  }
  updateButton.onclick = checkForUpdates;
  updateStatus.textContent = installedVersion ? "Installed version " + installedVersion : "";
  var railNames = ["Continue Watching", "My Watchlist", "Movies", "TV Shows", "Search results", "New releases", "Browse categories"];
  var session = null, generation = 0, requestController = null;
  var searchState = null;
  var rows = [], slots = [], remembered = [], row = 0, column = 0, returnFocus;
  var colors = ["#385773", "#59476e", "#34615e", "#674650"];

  function request(url, options, timeoutMs) {
    options = options || {};
    options.credentials = hosted && new URL(url, origin).origin === origin ? "same-origin" : "omit";
    options.redirect = "error";
    var controller = new AbortController();
    var upstream = options.signal;
    function abort() { controller.abort(); }
    if (upstream) {
      if (upstream.aborted) abort();
      else upstream.addEventListener("abort", abort);
    }
    options.signal = controller.signal;
    var timeout = setTimeout(abort, timeoutMs || 18000);
    function cleanup() {
      clearTimeout(timeout);
      if (upstream) upstream.removeEventListener("abort", abort);
    }
    return fetch(url, options).then(function (response) {
      if (response.status === 204) return;
      return response.json().catch(function (error) {
        if (response.ok) throw error;
        return null;
      }).then(function (data) {
        if (!response.ok) {
          var error = new Error("Request failed");
          error.status = response.status;
          if (data && typeof data.detail === "string") error.message = data.detail;
          error.code = data && (data.error_code || data.code || data.error);
          throw error;
        }
        return data;
      });
    }).then(function (data) { cleanup(); return data; }, function (error) { cleanup(); throw error; });
  }

  function playerRequest(operation, body, signal, query, keepalive) {
    var parameters = new URLSearchParams();
    Object.keys(query || {}).forEach(function (key) {
      if (query[key] != null) parameters.set(key, String(query[key]));
    });
    var options = body == null ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
    if ((keepalive || operation === "stop") && typeof Request !== "undefined" && "keepalive" in Request.prototype) options.keepalive = true;
    return authorized("player&op=" + operation + "&" + parameters.toString(), signal, options,
      operation === "acquire" ? 65000 : 35000);
  }


  /**
   * TV error reports for Settings > Diagnostics (issue #18). Reports wait in a small
   * outbox, so a crash or a sign-out does not lose them; they go out once signed in.
   * At most 10 per launch and one per code and subject, so a loop cannot flood the log.
   */
  var errorOutboxKey = "novi.tv.error-outbox.v1", errorsThisLaunch = 0, errorsSeen = {}, errorFlush = null;
  function readErrorOutbox() {
    try { var saved = JSON.parse(localStorage.getItem(errorOutboxKey) || "[]"); return Array.isArray(saved) ? saved.slice(-20) : []; }
    catch { return []; }
  }
  function writeErrorOutbox(list) {
    try { localStorage.setItem(errorOutboxKey, JSON.stringify(list.slice(-20))); } catch { /* Reports are best effort. */ }
  }
  function reportTvError(code, category, severity, message, subject, detail) {
    try {
      var key = code + "|" + (subject || "");
      if (errorsSeen[key] || errorsThisLaunch >= 10) return;
      errorsSeen[key] = true;
      errorsThisLaunch++;
      var list = readErrorOutbox();
      list.push({ code: "tv." + code, category: category, severity: severity, message: String(message || code).slice(0, 500),
        subject: subject ? String(subject).slice(0, 200) : null, detail: detail || null });
      writeErrorOutbox(list);
      flushTvErrors();
    } catch { /* Reporting never breaks the app. */ }
  }
  function flushTvErrors() {
    if (!session || errorFlush) return;
    var list = readErrorOutbox();
    if (!list.length) return;
    var batch = list.slice(0, 10), device = null;
    try { device = localStorage.getItem("novi.tv.playback-device"); } catch { /* Report without a device. */ }
    errorFlush = playerRequest("errors", { source: "tv", deviceId: /^device_[a-f0-9]{32}$/.test(device || "") ? device : undefined, reports: batch })
      .then(function () { writeErrorOutbox(readErrorOutbox().slice(batch.length)); }, function (error) {
        // An invalid batch can never succeed; anything else stays queued for later.
        if (error.status === 400) writeErrorOutbox(readErrorOutbox().slice(batch.length));
      }).then(function () { errorFlush = null; });
  }
  window.addEventListener("error", function (event) {
    var message = event && (event.message || event.error && event.error.message);
    if (!message || /^Script error\.?$/i.test(message)) return;
    reportTvError("crash", "tv", "error", message, view, { line: event.lineno || null, file: String(event.filename || "").split("/").pop().slice(0, 60) });
  });
  window.addEventListener("unhandledrejection", function (event) {
    var reason = event && event.reason, message = reason && reason.message || (typeof reason === "string" ? reason : "");
    if (!message || reason && reason.name === "AbortError" || /Request cancelled|Playback closed/.test(message)) return;
    reportTvError("unhandled_rejection", "tv", "error", message, view, null);
  });

  var progressSyncing = false;
  function retryTvProgress() {
    if (!session || !player || !player.hasPendingProgress() || progressSyncing) return Promise.resolve();
    var revision = authRevision;
    progressSyncing = true;
    return authorized("identity").then(function (identity) {
      if (revision === authRevision) return player.syncProgress(identity.userId);
    }).catch(function () {}).then(function () { progressSyncing = false; });
  }
  window.addEventListener("online", retryTvProgress);
  window.addEventListener("pageshow", retryTvProgress);
  function retryVisibleProgress() {
    if (!document.hidden && !document.webkitHidden) retryTvProgress();
  }
  document.addEventListener("visibilitychange", retryVisibleProgress);
  document.addEventListener("webkitvisibilitychange", retryVisibleProgress);

  var player = window.createNoviPlayer ? window.createNoviPlayer(playerRequest, function (button) {
    focus(button && document.body.contains(button) ? button : detail.open ? watch : null);
  }, function (context) {
    continueStale = true;
    if (!detail.open || !currentTitle || currentTitle.tvdbId !== context.tvdbId || currentTitle.mediaType !== context.mediaType) return;
    var card = context.mediaType === "series" && episodeCards.find(function (entry) {
      return entry.episode.seasonNumber === context.season && entry.episode.episodeNumber === context.episode;
    });
    if (card) {
      card.episode.watched = true;
      updateEpisodeWatched(card);
    }
    if (!byId("player").open) loadTitle("");
  }, captionsEnabled, function (context, position, duration, completed, completionSaved) {
    continueStale = true;
    var item = currentTitle;
    if (!detail.open || !item || item.tvdbId !== context.tvdbId || item.mediaType !== context.mediaType) return;
    var episode = context.mediaType === "series" ? {
      tvdbId: context.episodeTvdbId, seasonNumber: context.season, episodeNumber: context.episode,
      name: context.episodeName, runtimeMinutes: context.runtimeMinutes, absoluteNumber: context.absoluteEpisode,
    } : null;
    if (completed) {
      closedTitleProgress = null;
      showTitleProgress(0);
      setTitlePlaybackActions(item, episode, context.nextEpisode, false, false);
      rebuildDetailRows();
      if (completionSaved) loadTitle("");
      return;
    }
    closedTitleProgress = { episode: episode, next: context.nextEpisode, position: position };
    showTitleProgress(position, episode);
    var card = episode && episodeCards.find(function (entry) {
      return entry.episode.seasonNumber === episode.seasonNumber && entry.episode.episodeNumber === episode.episodeNumber;
    });
    if (card) {
      card.episode.watched = false;
      card.episode.progress = duration > 0 ? Math.min(99, Math.max(1, Math.round(position / duration * 100))) : null;
      selectEpisode(card.episode, card);
      updateEpisodeWatched(card);
    }
    setTitlePlaybackActions(item, episode, context.nextEpisode, true, true);
    rebuildDetailRows();
  }, reportTvError) : null;
  var titlePlayback, closedTitleProgress;
  function watchedTimeLabel(position) {
    return position > 0 ? position < 60 ? "Under 1 min watched" : Math.floor(position / 60) + " min watched" : "";
  }
  function showTitleProgress(position, episode) {
    var progress = byId("title-progress"), label = watchedTimeLabel(position);
    progress.textContent = label && episode ? "S" + episode.seasonNumber + " E" + episode.episodeNumber + " \u00b7 " + label : label;
    progress.hidden = !label;
  }

  function playbackContext(item, episode) {
    return {
      name: item.name, tvdbId: item.tvdbId, mediaType: item.mediaType, year: item.year, imageUrl: item.imageUrl,
      imdbId: titlePlayback && titlePlayback.imdbId, isAnime: titlePlayback && titlePlayback.isAnime,
      runtimeMinutes: episode ? episode.runtimeMinutes : titlePlayback && titlePlayback.runtime,
      season: episode ? episode.seasonNumber : null, episode: episode ? episode.episodeNumber : null,
      episodeTvdbId: episode ? episode.tvdbId : null, episodeName: episode ? episode.name : null,
      absoluteEpisode: episode ? episode.absoluteNumber : null,
    };
  }
  function playTitle(item, episode, button, nextEpisode, startOver) {
    if (!player) return;
    continueRemoved = null;
    var context = playbackContext(item, episode);
    context.startOver = startOver === true;
    context.nextEpisode = nextEpisode;
    context.episodeAutoplay = titlePlayback && titlePlayback.episodeAutoplay !== false;
    player.open(context, button, nextEpisode ? function (isCurrent, commit) {
      authorized("next-episode" + titleQuery(item) + "&episodeId=" + nextEpisode.tvdbId, requestController.signal)
        .catch(function () { return {}; }).then(function (data) {
          if (isCurrent()) { commit(); playTitle(item, nextEpisode, button, data.next); }
        });
    } : null);
  }

  function setRow(index, buttons, append) {
    var start = append && rows[index] ? rows[index].length : 0;
    rows[index] = start ? rows[index].concat(buttons) : buttons;
    if (!start) remembered[index] = 0;
    buttons.forEach(function (button, offset) {
      var position = start + offset;
      button.onfocus = function () {
        row = index; column = position; remembered[index] = position;
        var slot = slots[index - 2];
        if (slot && slot.moreCards && position >= rows[index].length - 4) {
          clearTimeout(slot.cardTimer);
          slot.cardTimer = setTimeout(function () {
            if (slots[index - 2] === slot && slot.rail.contains(document.activeElement)) slot.moreCards();
          }, 100);
        }
        if (slot && slot.rail.loadMore && position >= rows[index].length - 4) slot.rail.loadMore();
        if (button.mediaItem) {
          clearTimeout(homePreviewTimer);
          if (view === "home" && !preview.hidden) {
            homePreviewTimer = setTimeout(function () { showPreview(button.mediaItem); }, 120);
          } else showPreview(button.mediaItem);
        }
        if (searchState && index === 6 && position >= rows[index].length - 12) loadSearchPage(searchState);

      };
    });
  }

  function scrollRailToItem(button, behavior, direction, target, bounds) {
    var rail = button.closest(".rail");
    if (!rail || rail.scrollWidth <= rail.clientWidth) return;
    button = button.closest(".episode-tile") || button;
    target = target || button.getBoundingClientRect();
    bounds = bounds || rail.getBoundingClientRect();
    var inset = 24;
    var previous = button.previousElementSibling, next = button.nextElementSibling;
    var left = previous ? previous.getBoundingClientRect().left : target.left;
    var right = next ? next.getBoundingClientRect().right : target.right;
    var room = bounds.width - 2 * inset;
    if (right - left > room) {
      if (direction < 0) right = target.right;
      else left = target.left;
    }
    if (right - left > room) { left = target.left; right = target.right; }
    var delta = left < bounds.left + inset ? left - bounds.left - inset :
      right > bounds.right - inset ? right - bounds.right + inset : 0;
    if (delta) rail.scrollTo({ left: rail.scrollLeft + delta, behavior: behavior });
  }

  function focus(button, smooth, direction, rowStep) {
    if (!button) return;
    button.focus({ preventScroll: true });
    if (button === searchBack) return;
    if (nav.contains(button)) return;
    var behavior = smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto";
    var rail = button.closest(".rail");
    if (rail && direction) {
      if (rail.id !== "episode-list") scrollRailToItem(button, behavior, direction);
      return;
    }
    if (rail && view === "home" && !genre && !detail.open) {
      window.cancelAnimationFrame(homeScrollFrame);
      homeScrollFrame = window.requestAnimationFrame(function () {
        var active = document.activeElement;
        if (view !== "home" || detail.open || !rail.contains(active)) return;
        var rect = active.getBoundingClientRect();
        var bounds = rail.getBoundingClientRect();
        var top = preview.hidden ? 24 : preview.offsetHeight + 12;
        var bottom = window.innerHeight - Math.round(window.innerHeight * 0.15);
        var heading = rail.previousElementSibling;
        var rowTop = heading ? heading.getBoundingClientRect().top : rect.top;
        var delta = rowTop < top ? rowTop - top : Math.max(0, rect.bottom - bottom);
        var scrollY = window.scrollY;
        var scrollTop = Math.max(0, scrollY + delta);
        // A remembered card normally remains visible in its own rail.
        if (active === button && rowStep < 0) {
          if (rail.scrollLeft) rail.scrollTo({ left: 0, behavior: "auto" });
        } else if (active === button && (!rowStep || rect.left < bounds.left || rect.right > bounds.right)) {
          scrollRailToItem(active, "auto", 0, rect, bounds);
        }
        if (Math.abs(scrollTop - scrollY) > 2) window.scrollTo({ top: scrollTop, behavior: behavior });
      });
      return;
    }
    var target = button.getBoundingClientRect();
    if (rail && rail.id !== "episode-list") scrollRailToItem(button, "auto");

    var activeDialog = detail.open && detail.contains(button) ? detail : playlistPage.open && playlistPage.contains(button) ? playlistPage : null;
    var dialogActive = Boolean(activeDialog);
    var scroller = activeDialog || window;
    var viewport = dialogActive ? activeDialog.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    var mediaHead = activeDialog === playlistPage && playlistPage.classList.contains("media-page") ? playlistPage.querySelector(".playlist-page-head") : null;
    var top = viewport.top + (mediaHead && !mediaHead.contains(button) ? mediaHead.offsetHeight + 12 : dialogActive ? 24 : preview.hidden ? 24 : preview.offsetHeight + 12);
    var bottom = viewport.bottom - Math.round(window.innerHeight * 0.15);
    var hero = button.closest(".hero");
    var heroTop = hero ? hero.getBoundingClientRect().top : top;
    var position = dialogActive ? activeDialog.scrollTop : window.scrollY;
    var delta = 0;
    if (!dialogActive && rail && button.mediaItem) {
      delta = (target.top + target.bottom) / 2 - window.innerHeight * 0.63;
    } else if (!dialogActive && view === "search" && rail && !button.mediaItem) {
      var heading = rail.previousElementSibling;
      if (heading) delta = heading.getBoundingClientRect().top - top - 12;
    } else if (heroTop < top && target.bottom - heroTop <= bottom - top) delta = heroTop - top;
    else if (target.top < top) delta = target.top - top;
    else if (target.bottom > bottom) delta = target.bottom - bottom;
    if (!dialogActive && view === "search" && button.mediaItem && rows[6] && rows[6][0] === button && rows[2]) {
      var playlistHeading = slots[0].section.firstChild;
      delta = Math.min(delta, playlistHeading.getBoundingClientRect().top - top - 12);
    }
    if (Math.abs(delta) > 2) scroller.scrollTo({ top: Math.max(0, position + delta), behavior: behavior });
  }

  function showLogin(message) {
    updateNotice.hidden = true;
    byId("auth-spinner").hidden = true;
    generation++;
    authRevision++;
    autoplayEnabled = autoplayRequest = undefined;
    episodeAutoplay.setAttribute("aria-pressed", "true");
    episodeAutoplay.querySelector("span").textContent = "On";
    if (requestController) requestController.abort();
    requestController = null;
    session = null;
    container.textContent = "";
    closePlaylistPicker();
    if (cloudRequest) cloudRequest.abort();
    cloudRequest = null;
    resetRelatedMovies();
    movieTrail = [];
    if (detail.open) detail.close();
    closePlaylistPage(false);
    setSidebar(false);
    clearPreview();
    document.body.classList.remove("search-results");
    sidebar.hidden = nav.hidden = search.hidden = searchBack.hidden = recentSearches.hidden = settings.hidden = byId("heading").hidden = byId("pages").hidden = true;
    byId("playlist-list").hidden = true;
    view = "home"; offset = 0; genre = returnGenre = null; byId("back-to-genres").hidden = true; currentTitle = null;
    backdrops = Object.create(null);
    summaries = Object.create(null);
    document.body.classList.add("signing-in");
    login.hidden = false;
    byId("login-layout").hidden = false;
    signin.disabled = retrySession.disabled = false;
    retrySession.hidden = !refreshToken;
    status.textContent = message;
    updateLoginRows();
    if (qrPairing) qrPairing.show();
    focus(refreshToken ? retrySession : byId("email"));
  }

  function imageUrl(value) {
    try { var url = new URL(value); return url.protocol === "https:" ? url.href : ""; }
    catch { return ""; }
  }

  function appendCardImage(card, item) {
    var original = imageUrl(item.imageUrl);
    var thumbnail = imageUrl(item.thumbnailUrl);
    var sources = [];
    if (thumbnail) sources.push(thumbnail);
    if (original && original !== thumbnail) {
      if (/^https:\/\/artworks\.thetvdb\.com\//.test(original)) {
        if (!thumbnail && /^https:\/\/artworks\.thetvdb\.com\/banners\/posters\/\d+-\d+\.jpg$/.test(original)) {
          sources.push(original.replace(/\.jpg$/, "_t.jpg"));
        }
        sources.push(origin + "/api/v1/tv/poster?src=" + encodeURIComponent(original));
      }
      sources.push(original);
    }
    if (!sources.length) return;
    var img = document.createElement("img");
    img.alt = "";
    img.loading = "lazy";
    img.onerror = function () {
      if (sources.length) img.src = sources.shift();
      else img.remove();
    };
    img.src = sources.shift();
    card.appendChild(img);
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

  function clearPreview() {
    clearTimeout(homePreviewTimer);
    clearTimeout(previewTimer);
    if (previewController) previewController.abort();
    previewKey = null;
    preview.hidden = true;
    document.body.classList.remove("has-preview");
  }

  function showPreview(item) {
    var key = pathFor(item);
    if (!key) return;
    byId("preview-name").textContent = item.name;
    var detail = item.detail && !/^\d+% watched$/.test(item.detail) ? item.detail : "";
    var watchedTime = watchedTimeLabel(item.positionSeconds);
    byId("preview-meta").textContent = [item.year, detail || (item.mediaType === "movie" ? "Movie" : "TV Show"), watchedTime].filter(Boolean).join(" \u00b7 ");
    byId("preview-overview").textContent = item.overview || summaries[key] || "";
    if (key === previewKey) return;
    clearTimeout(previewTimer);
    if (previewController) previewController.abort();
    previewKey = key;
    var firstPreview = preview.hidden;
    if (firstPreview) {
      preview.hidden = false;
      document.body.classList.add("has-preview");
    }
    var art = byId("preview-art");
    art.onload = function () {
      if (art.animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        art.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 180 });
      }
    };
    if (firstPreview) image("preview-art", backdrops[key] || item.imageUrl);
    previewTimer = setTimeout(function () {
      if (backdrops[key]) image("preview-art", backdrops[key]);
      if (backdrops[key] && (item.overview || summaries[key] || item.mediaType !== "movie")) return;
      previewController = new AbortController();
      if (!backdrops[key]) authorized("artwork" + titleQuery(item), previewController.signal).then(function (data) {
        if (previewKey !== key) return;
        backdrops[key] = imageUrl(data.imageUrl) || item.imageUrl || "";
        image("preview-art", backdrops[key]);
      }).catch(function () { if (previewKey === key) image("preview-art", item.imageUrl); });
      if (!item.overview && !summaries[key] && item.mediaType === "movie") {
        authorized("summary" + titleQuery(item), previewController.signal).then(function (data) {
          if (typeof data.overview !== "string" || !data.overview) return;
          summaries[key] = data.overview;
          if (previewKey === key) byId("preview-overview").textContent = data.overview;
        }).catch(function () {});
      }
    }, 240);
  }

  function setSidebar(open) {
    sidebarOpen = open;
    sidebar.classList.toggle("expanded", open);
    shade.hidden = !open;
  }

  function firstContent() {
    for (var index = 1; index < rows.length; index++) {
      if (rows[index] && rows[index].length) return rows[index][0];
    }
  }

  function openSidebar() {
    sidebarReturn = document.activeElement;
    setSidebar(true);
    focus(nav.querySelector('[aria-current="page"]'));
  }

  function closeSidebar() {
    setSidebar(false);
    focus(sidebarReturn && !nav.contains(sidebarReturn) && document.body.contains(sidebarReturn) ? sidebarReturn : firstContent());
  }
  shade.onclick = closeSidebar;
  var shuffleSeason = byId("shuffle-season"), relatedMovies = byId("related-movies");
  var relatedRows = [], movieTrail = [], relatedRequest;
  var seasonMark = byId("season-mark"), season = byId("season"), episodeStatus = byId("episode-status"), episodes = byId("episodes");
  var episodeList = byId("episode-list");

  var saveTitle = byId("save-title"), markTitle = byId("mark-title"), playlistTitle = byId("playlist-title");
  var restartTitle = byId("restart-title"), cloudTitle = byId("cloud-title"), continueTitle = byId("continue-title");
  var continueRemoved = null, continueRequest = false;
  var picker = byId("playlist-picker"), playlistChoices = byId("playlist-choices"), playlistCancel = byId("playlist-cancel");
  var playlistStatus = byId("playlist-picker-status"), pickerRequest, cloudRequest;
  var actionStatus = byId("action-status"), saved = false, watched = false, writing = false;
  var episodeCards = [], episodeActions = [], selectedEpisode = null;
  var episodePreview = byId("episode-preview"), retryTitle = byId("retry-title");

  var seasonOptions = byId("season-options");

  function closeSeasonOptions(restore) {
    seasonOptions.hidden = true;
    season.setAttribute("aria-expanded", "false");
    if (restore) focus(season);
  }

  season.onclick = function () {
    if (!seasonOptions.hidden) { closeSeasonOptions(true); return; }
    if (!seasonOptions.children.length) return;
    seasonOptions.hidden = false;
    season.setAttribute("aria-expanded", "true");
    (seasonOptions.querySelector('[aria-current="true"]') || seasonOptions.firstElementChild).focus();
  };

  seasonOptions.addEventListener("focusout", function (event) {
    if (event.relatedTarget && !seasonOptions.contains(event.relatedTarget)) closeSeasonOptions(false);
  });

  function alignEpisode(tile, behavior) {
    var left = tile.getBoundingClientRect().left - episodeList.getBoundingClientRect().left;
    var inset = parseFloat(window.getComputedStyle(episodeList).paddingLeft) || 0;
    episodeList.scrollTo({ left: episodeList.scrollLeft + left - inset, behavior: behavior });
  }

  function selectEpisode(episode, card) {
    selectedEpisode = { episode: episode, card: card };
    episodePreview.hidden = false;
    byId("synopsis").hidden = true;
    byId("episode-name").textContent = episode.name || "Episode " + episode.episodeNumber;
    byId("episode-meta").textContent = [
      "S" + episode.seasonNumber + " E" + episode.episodeNumber,
      episode.runtimeMinutes ? episode.runtimeMinutes + " min" : "",
      episode.aired,
      episode.watched ? "Watched" : episode.progress > 0 ? episode.progress + "% watched" : "",
    ].filter(Boolean).join(" \u00b7 ");
    byId("episode-overview").textContent = episode.overview || "";
  }

  var WATCHED_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>';
  function setSeasonMarkLabel(watched) {
    seasonMark.innerHTML = WATCHED_ICON + "<span></span>";
    seasonMark.lastChild.textContent = watched ? "Season watched" : "Mark season as watched";
    seasonMark.classList.toggle("is-watched", Boolean(watched));
  }
  function updateEpisodeWatched(card) {
    var episode = card.episode, action = card.watchedAction;
    card.classList.toggle("episode-watched", episode.watched);
    var label = episode.watched ? "Mark unwatched" : "Mark watched";
    action.innerHTML = WATCHED_ICON + "<span></span>";
    action.lastChild.textContent = label;
    action.setAttribute("aria-pressed", String(Boolean(episode.watched)));
    action.setAttribute("aria-label", label + ", season " + episode.seasonNumber + ", episode " + episode.episodeNumber);
    if (selectedEpisode && selectedEpisode.card === card) selectEpisode(episode, card);
  }

  seasonMark.onclick = function () {
    if (seasonMark.disabled || !season.value) return;
    var seasonNumber = Number(season.value);
    writeAction("watched", true, { season: seasonNumber }, function () {
      if (Number(season.value) === seasonNumber) reloadSelectedSeason();
    });
  };

  function rebuildDetailRows() {
    detailRows = [[back], [watch, restartTitle, continueTitle, markTitle, saveTitle, playlistTitle, cloudTitle].filter(function (button) { return !button.disabled && !button.hidden; })];
    if (!retryTitle.hidden) detailRows.push([retryTitle]);
    if (!episodes.hidden) {
      detailRows.push([season, shuffleSeason, seasonMark].filter(function (button) { return !button.disabled; }));
      if (episodeCards.length) detailRows.push(episodeCards, episodeActions);
    }
    detailRows = detailRows.concat(relatedRows);
  }

  function writeAction(action, value, extra, onSaved, feedback) {
    if (writing || !currentTitle) return;
    var item = currentTitle, revision = titleRequest;
    writing = true;
    feedback = feedback || actionStatus;
    feedback.textContent = "Saving...";
    var body = { action: action, value: value, mediaType: item.mediaType, tvdbId: item.tvdbId };
    Object.keys(extra).forEach(function (key) { body[key] = extra[key]; });
    authorized("action", null, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function () {
      if (action === "watched") continueStale = true;
      if (!detail.open || currentTitle !== item || revision !== titleRequest) return;
      if (action === "watched" && closedTitleProgress) {
        var resumeEpisode = closedTitleProgress.episode;
        if (extra.season == null || resumeEpisode && extra.season === resumeEpisode.seasonNumber &&
            (extra.episode == null || extra.episode === resumeEpisode.episodeNumber)) {
          closedTitleProgress = null;
          showTitleProgress(0);
        }
      }
      feedback.textContent = "";
      onSaved();
    }).catch(function (error) {
      if (error.status === 401 || error.status === 403) showLogin("Sign in again to update your library.");
      else if (detail.open && currentTitle === item) feedback.textContent = "Could not save the change. Try again.";
      if (error.status !== 401 && error.status !== 403) reportTvError("library_action_failed", "library", "error", error.message || "A library change failed.", action + ":" + item.mediaType + ":" + item.tvdbId, { status: error.status || null });
    }).then(function () { writing = false; });
  }

  saveTitle.onclick = function () {
    writeAction("watchlist", !saved, {}, function () {
      saved = !saved;
      labelTitleAction(saveTitle, saved ? "Remove from Watchlist" : "Add to Watchlist");
      saveTitle.setAttribute("aria-pressed", String(saved));
    });
  };
  markTitle.onclick = function () {
    writeAction("watched", !watched, {}, reloadSelectedSeason);
  };
  function closePlaylistPicker() {
    if (pickerRequest) pickerRequest.abort();
    pickerRequest = null;
    if (!picker.open) return;
    picker.close();
    if (detail.open) focus(playlistTitle);
  }
  var playlistNew = byId("playlist-new"), playlistForm = byId("playlist-new-form");
  var playlistName = byId("playlist-name"), playlistCreate = byId("playlist-create");
  function showPlaylistForm(show) {
    playlistForm.hidden = !show;
    playlistChoices.hidden = playlistNew.hidden = show;
    (show ? playlistName : playlistNew).focus();
  }
  playlistNew.onclick = function () {
    if (!writing) { playlistStatus.textContent = ""; showPlaylistForm(true); }
  };
  playlistForm.onsubmit = function (event) {
    event.preventDefault();
    var name = playlistName.value.trim(), signal = pickerRequest && pickerRequest.signal;
    if (!name || !signal || signal.aborted) return;
    writeAction("create-playlist", true, { playlistName: name }, function () {
      if (!signal.aborted) closePlaylistPicker();
      actionStatus.textContent = "Added to " + name + ".";
    }, playlistStatus);
  };
  playlistCancel.onclick = closePlaylistPicker;
  picker.addEventListener("cancel", function (event) { event.preventDefault(); closePlaylistPicker(); });
  playlistTitle.onclick = function () {
    if (picker.open || !currentTitle || writing) return;
    pickerRequest = new AbortController();
    var signal = pickerRequest.signal;
    playlistChoices.textContent = "";
    playlistForm.reset();
    playlistForm.hidden = true;
    playlistChoices.hidden = playlistNew.hidden = false;
    playlistStatus.textContent = "Loading your playlists...";
    picker.showModal();
    playlistNew.focus();
    authorized("playlists", signal).then(function (data) {
      if (signal.aborted) return;
      (data.playlists || []).forEach(function (playlist) {
        var option = document.createElement("button");
        option.type = "button";
        option.textContent = playlist.name;
        option.onclick = function () {
          writeAction("playlist", true, { playlistId: playlist.id }, function () {
            if (!signal.aborted) closePlaylistPicker();
            actionStatus.textContent = "Added to " + playlist.name + ".";
          }, playlistStatus);
        };
        playlistChoices.appendChild(option);
      });
      if (!playlistForm.hidden || writing) return;
      playlistStatus.textContent = playlistChoices.firstElementChild ? "" : "No playlists yet.";
      if (playlistChoices.firstElementChild && document.activeElement === playlistNew) playlistChoices.firstElementChild.focus();
    }).catch(function () { if (!signal.aborted && playlistForm.hidden) playlistStatus.textContent = "Playlists could not load. Close and reopen to retry."; });
  };

  function saveInCloud(item, episode) {
    if (!player || cloudRequest) return;
    var controller = new AbortController();
    cloudRequest = controller;
    var signal = controller.signal, context = playbackContext(item, episode);
    var target = episode ? {
      kind: "episode", seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber,
      absoluteNumber: episode.absoluteNumber, episodeName: episode.name,
    } : { kind: "title" };
    function report(message) {
      if (!signal.aborted && currentTitle === item) actionStatus.textContent = message;
    }
    function storage(action, torrentId) {
      return playerRequest("airlock", {
        action: action, torrentId: torrentId, target: target,
        title: { tvdbId: item.tvdbId, mediaType: item.mediaType, name: item.name, year: item.year, isAnime: context.isAnime },
      }, signal);
    }
    report("Checking cloud storage...");
    storage("status").then(function (data) {
      if (data.saved && data.saved.length) { report("Already saved in cloud."); return; }
      var copy = data.candidate ? Promise.resolve(data.candidate.id) : player.findCloudCopy(context, controller, report).then(function (href) {
        var match = /^\/watch\/(\d+)\/\d+(?:\?|$)/.exec(href);
        if (!match) throw new Error("A ready TorBox copy is required.");
        return Number(match[1]);
      });
      return copy.then(function (id) {
        report("Saving in cloud...");
        return storage("save", id);
      }).then(function (data) {
        report(data.pending ? "TorBox accepted the save. Cloud storage is updating." : "Saved in cloud.");
      });
    }).catch(function (error) {
      report(error.message || "Could not save in cloud. Try again.");
    }).then(function () { if (cloudRequest === controller) cloudRequest = null; });
  }

  var titleActionLabel = byId("title-action-label"), watchLabel = byId("watch-label");
  function showTitleActionLabel(button) {
    // The play button carries its own visible label; icon buttons show theirs below the row.
    titleActionLabel.textContent = button && button !== watch ? button.getAttribute("aria-label") : "";
  }
  function labelTitleAction(button, label) {
    button.setAttribute("aria-label", label);
    button.title = label;
    if (button === watch) watchLabel.textContent = /^Continue/.test(label) ? "Resume" : "Play";
    if (document.activeElement === button) showTitleActionLabel(button);
  }
  Array.prototype.forEach.call(detail.querySelectorAll(".title-icon-action"), function (button) {
    button.addEventListener("focus", function () { showTitleActionLabel(button); });
    button.addEventListener("blur", function () { showTitleActionLabel(null); });
  });

  function setTitlePlaybackActions(item, episode, nextEpisode, continuing, canStartOver) {
    var playable = item.mediaType === "movie" || Boolean(episode);
    labelTitleAction(watch, continuing ? "Continue Watching" : "Play on Novi");
    watch.setAttribute("aria-disabled", String(!playable));
    watch.onclick = function (event) {
      event.preventDefault();
      if (playable) playTitle(item, episode, watch, nextEpisode);
    };
    restartTitle.hidden = !playable || !canStartOver;
    restartTitle.onclick = function () { playTitle(item, episode, restartTitle, nextEpisode, true); };
    continueTitle.hidden = !continuing || continueRemoved === item.mediaType + ":" + item.tvdbId;
    continueTitle.onclick = function () { removeFromContinue(item); };
  }

  /** Remove from Continue Watching (issue #36): an account dismissal that a new playback undoes. */
  function removeFromContinue(item) {
    if (continueRequest || continueTitle.hidden) return;
    continueRequest = true;
    actionStatus.textContent = "Saving...";
    authorized("continue-dismiss", null, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mediaType: item.mediaType, tvdbId: item.tvdbId }),
    }).then(function () {
      continueStale = true;
      continueRemoved = item.mediaType + ":" + item.tvdbId;
      if (!detail.open || currentTitle !== item) return;
      var hadFocus = document.activeElement === continueTitle;
      continueTitle.hidden = true;
      rebuildDetailRows();
      if (hadFocus) focus(watch);
      actionStatus.textContent = "Removed from Continue Watching.";
    }).catch(function (error) {
      if (error.status === 401 || error.status === 403) showLogin("Sign in again to update your library.");
      else if (detail.open && currentTitle === item) actionStatus.textContent = "Could not update Continue Watching. Try again.";
    }).then(function () { continueRequest = false; });
  }

  function reloadSelectedSeason() {
    loadTitle(season.value, selectedEpisode && selectedEpisode.episode.episodeNumber);
  }

  function loadTitle(number, episodeNumber) {
    var item = currentTitle, revision = ++titleRequest, list = episodeList;
    closeSeasonOptions(false);
    if (list.contains(document.activeElement)) focus(season);
    if (document.activeElement === seasonMark || document.activeElement === shuffleSeason) focus(season);
    seasonMark.disabled = shuffleSeason.disabled = true;
    shuffleSeason.onclick = null;
    list.textContent = "";
    episodeCards = [];
    episodeActions = [];
    selectedEpisode = null;
    episodePreview.hidden = retryTitle.hidden = true;
    byId("synopsis").hidden = false;
    rebuildDetailRows();
    episodeStatus.textContent = "Loading episodes...";
    var section = "title" + titleQuery(item) + "&season=" + number + "&fullSeason=1" +
      (number === "" ? "&resume=1" : "") + (episodeNumber != null ? "&episode=" + episodeNumber : "");
    var titleSignal = requestController.signal;
    function readTitle() { return authorized(section, titleSignal, null, 35000); }
    retryTitle.onclick = function () { actionStatus.textContent = "Loading title details..."; focus(watch); loadTitle(number, episodeNumber); };
    readTitle().catch(function (error) {
      if (!detail.open || revision !== titleRequest || titleSignal.aborted ||
          (error.status && error.status < 500 && error.status !== 429)) throw error;
      return readTitle();
    }).then(function (data) {
      if (!detail.open || revision !== titleRequest) return;
      if (data.name) { item.name = data.name; byId("title").textContent = data.name; }
      if (data.imageUrl) item.imageUrl = data.imageUrl;
      if (actionStatus.textContent === "Loading title details...") actionStatus.textContent = "";
      byId("synopsis").textContent = data.overview || item.overview || "";
      byId("title-meta").textContent = [data.year, data.runtime ? data.runtime + " min" : "", (data.genres || []).slice(0, 3).join(", ")].filter(Boolean).join(" \u00b7 ");
      titlePlayback = data.playback || {};
      titlePlayback.episodeAutoplay = data.episodeAutoplay;
      titlePlayback.runtime = data.runtime;
      var startEpisode = closedTitleProgress ? closedTitleProgress.episode : data.resumeEpisode || data.firstEpisode;
      var nextEpisode = closedTitleProgress ? closedTitleProgress.next : data.resumeEpisode ? data.resumeNext : data.firstNext;
      showTitleProgress(closedTitleProgress ? closedTitleProgress.position : data.resumePositionSeconds, startEpisode);
      var playable = item.mediaType === "movie" || Boolean(startEpisode);
      setTitlePlaybackActions(item, startEpisode, nextEpisode, Boolean(closedTitleProgress || data.continueHref), Boolean(closedTitleProgress || data.canStartOver));
      cloudTitle.hidden = !playable || !data.canSaveInCloud;
      cloudTitle.onclick = function () { saveInCloud(item, selectedEpisode && selectedEpisode.episode.available ? selectedEpisode.episode : startEpisode); };
      saved = data.saved === true;
      watched = data.watched === true;
      saveTitle.disabled = false;
      markTitle.disabled = !data.canMark;
      labelTitleAction(saveTitle, saved ? "Remove from Watchlist" : "Add to Watchlist");
      saveTitle.setAttribute("aria-pressed", String(saved));
      labelTitleAction(markTitle, watched ? "Mark as unwatched" : "Mark as watched");
      markTitle.setAttribute("aria-pressed", String(watched));
      if (!data.seasons || !data.seasons.length) { rebuildDetailRows(); return; }
      episodes.hidden = false;
      season.value = String(data.season);
      byId("season-label").textContent = data.season === 0 ? "Specials" : "Season " + data.season;
      seasonOptions.textContent = "";
      data.seasons.forEach(function (number) {
        var option = document.createElement("button");
        option.type = "button";
        option.textContent = number === 0 ? "Specials" : "Season " + number;
        if (number === data.season) option.setAttribute("aria-current", "true");
        option.onclick = function () {
          closeSeasonOptions(true);
          if (number !== data.season) loadTitle(number);
        };
        seasonOptions.appendChild(option);
      });
      seasonMark.disabled = !data.canMarkSeason || data.seasonWatched;
      setSeasonMarkLabel(data.seasonWatched);
      var initialCard;
      (data.episodes || []).forEach(function (episode) {
        var tile = document.createElement("div"), action = document.createElement("button");
        var card = document.createElement("button");
        card.episode = episode;
        card.className = episode.watched ? "episode-card episode-watched" : "episode-card";
        card.setAttribute("aria-label", "Season " + episode.seasonNumber + ", episode " + episode.episodeNumber + ", " + (episode.name || "Untitled"));
        appendCardImage(card, episode);
        var badge = document.createElement("span");
        badge.textContent = "EP " + episode.episodeNumber;
        card.appendChild(badge);
        card.onfocus = function () {
          selectEpisode(episode, card);
          // Keep a hovered episode under the pointer; remote arrows still align the rail.
          if (!pointerFocusing) alignEpisode(tile, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
        };
        card.onclick = function () {
          selectEpisode(episode, card);
          if (episode.available) playTitle(item, episode, card, episode.next);
          else episodeStatus.textContent = "This episode is unavailable for playback.";
        };
        tile.className = "episode-tile";
        action.className = "episode-watch-action";
        card.watchedAction = action;
        action.onfocus = card.onfocus;
        action.onclick = function () {
          var nextWatched = !episode.watched;
          writeAction("watched", nextWatched, { season: episode.seasonNumber, episode: episode.episodeNumber }, function () {
            episode.watched = nextWatched;
            episode.progress = 0;
            updateEpisodeWatched(card);
          });
        };
        updateEpisodeWatched(card);
        tile.appendChild(card);
        tile.appendChild(action);
        list.appendChild(tile);
        episodeCards.push(card);
        episodeActions.push(action);
        if (!initialCard || episode.tvdbId === data.selectedEpisode) initialCard = { episode: episode, card: card };
      });
      var playableCards = episodeCards.filter(function (card) { return card.episode.available; });
      shuffleSeason.disabled = !playableCards.length;
      shuffleSeason.onclick = function () {
        if (!playableCards.length) return;
        var card = playableCards[Math.floor(Math.random() * playableCards.length)];
        selectEpisode(card.episode, card);
        alignEpisode(card.parentElement, "auto");
        playTitle(item, card.episode, shuffleSeason, card.episode.next);
      };
      list.scrollLeft = 0;
      if (initialCard) {
        selectEpisode(initialCard.episode, initialCard.card);
        alignEpisode(initialCard.card.parentElement, "auto");
      }
      watchRail(list);
      rebuildDetailRows();
      episodeStatus.textContent = data.episodes && data.episodes.length ? "" : "No episodes in this season.";
    }).catch(function (error) {
      if (detail.open && revision === titleRequest) {
        reportTvError("title_failed", "catalog", "error", "Title details could not load.", currentTitle ? currentTitle.mediaType + ":" + currentTitle.tvdbId : null, { status: error && error.status || null });
        episodeStatus.textContent = "Episodes could not load.";
        actionStatus.textContent = "Title details could not load.";
        retryTitle.hidden = false;
        rebuildDetailRows();
      }
    });
  }

  function resetRelatedMovies() {
    if (relatedRequest) relatedRequest.abort();
    relatedRequest = null;
    relatedMovies.textContent = "";
    relatedMovies.hidden = true;
    relatedRows = [];
  }

  function showRelatedMovies(item, restore) {
    var controller = new AbortController();
    relatedRequest = controller;
    relatedMovies.hidden = false;
    relatedMovies.textContent = "Finding related movies...";
    var collection = null, recommendations = null;
    // Separate requests keep each within the server's per-request budget; the collection pages.
    function load(part, offset) {
      return authorized("related-movies" + titleQuery(item) + "&part=" + part + (offset ? "&collectionOffset=" + offset : ""), controller.signal, null, 35000);
    }
    function current() { return !controller.signal.aborted && detail.open && currentTitle === item; }
    function status(text) {
      var message = document.createElement("p");
      message.textContent = text;
      relatedMovies.appendChild(message);
    }
    function render(restoreTarget) {
      relatedMovies.textContent = "";
      relatedRows = [];
      var restoredCard, lastCollectionCard;
      function renderRelatedRail(key, heading, items, message, more) {
        var section = document.createElement("section"), title = document.createElement("h2");
        title.textContent = heading;
        section.appendChild(title);
        var rail = document.createElement("div");
        rail.className = "rail";
        var buttons = items.map(function (movie, index) {
          var card = posterButton(movie, index, "art full-poster");
          card.onclick = function () {
            movieTrail.push({ item: item, row: key, tvdbId: movie.tvdbId });
            openTitle(movie);
          };
          if (restoreTarget && restoreTarget.row === key && restoreTarget.tvdbId === movie.tvdbId) restoredCard = card;
          rail.appendChild(card);
          return card;
        });
        if (key === "collection") lastCollectionCard = buttons[buttons.length - 1];
        if (more) {
          var moreCard = document.createElement("button"), art = document.createElement("span"), label = document.createElement("span");
          moreCard.className = "card";
          art.className = "art full-poster";
          label.className = "poster-label";
          label.textContent = "Show more (" + more.remaining + ")";
          art.appendChild(label);
          moreCard.appendChild(art);
          moreCard.onclick = function () { more.load(moreCard, label); };
          rail.appendChild(moreCard);
          buttons.push(moreCard);
        }
        if (buttons.length) {
          section.appendChild(rail);
          relatedRows.push(buttons);
        }
        if (message) {
          var note = document.createElement("p");
          note.textContent = message;
          section.appendChild(note);
        }
        relatedMovies.appendChild(section);
        if (buttons.length) watchRail(rail);
      }
      if (collection && (collection.collection.length || collection.collectionUnavailable)) {
        var remaining = collection.collectionTotal - collection.collection.length;
        renderRelatedRail("collection", "More in this collection", collection.collection, collection.collectionUnavailable ? "Some collection movies could not load." : "",
          collection.collectionNextOffset != null ? { remaining: remaining, load: showMore } : null);
      } else if (!collection) status("Collection movies could not load.");
      if (recommendations) {
        renderRelatedRail("recommendations", "Recommended movies", recommendations.recommendations,
          recommendations.recommendations.length ? "" : recommendations.recommendationsUnavailable ? "Recommendations could not load." : "No recommendations are available for this movie yet.");
        if (recommendations.recommendationSource === "tmdb") status("This product uses the TMDB API but is not endorsed or certified by TMDB.");
      } else status("Recommendations could not load.");
      rebuildDetailRows();
      if (restoreTarget && restoreTarget.focusNow) focus(restoredCard || lastCollectionCard || watch);
      else if (restoredCard && document.activeElement === watch) focus(restoredCard);
    }
    function showMore(card, label) {
      if (card.disabled) return;
      card.disabled = true;
      label.textContent = "Loading...";
      load("collection", collection.collectionNextOffset).then(function (page) {
        if (!current()) return;
        var first = page.collection[0];
        collection.collection = collection.collection.concat(page.collection);
        collection.collectionNextOffset = page.collectionNextOffset;
        collection.collectionUnavailable = collection.collectionUnavailable || page.collectionUnavailable;
        render({ row: "collection", tvdbId: first ? first.tvdbId : null, focusNow: true });
      }).catch(function () {
        if (!current()) return;
        card.disabled = false;
        label.textContent = "Could not load. Try again";
      });
    }
    Promise.all([
      load("collection").catch(function () { return null; }),
      load("recommendations").catch(function () { return null; }),
    ]).then(function (results) {
      if (!current()) return;
      collection = results[0];
      recommendations = results[1];
      if (!collection && !recommendations) {
        reportTvError("related_failed", "catalog", "error", "Related movies could not load.", currentTitle ? "movie:" + currentTitle.tvdbId : null, null);
        relatedMovies.textContent = "Related movies could not load.";
        return;
      }
      render(restore);
    });
  }

  function openTitle(item, button, initialSeason, initialEpisode, restoreRelated) {
    var path = pathFor(item);
    if (!path) return;
    if (!detail.open) {
      movieTrail = [];
      returnFocus = button;
    }
    resetRelatedMovies();
    currentTitle = item;
    byId("title").textContent = item.name;
    byId("title-meta").textContent = item.year || "";
    byId("synopsis").textContent = item.overview || item.detail || "";
    episodes.hidden = retryTitle.hidden = episodePreview.hidden = true;
    byId("synopsis").hidden = false;
    labelTitleAction(watch, "Play on Novi");
    titlePlayback = closedTitleProgress = null;
    showTitleProgress(item.positionSeconds, initialEpisode != null ? { seasonNumber: initialSeason, episodeNumber: initialEpisode } : null);
    watch.href = "#";
    watch.setAttribute("aria-disabled", item.mediaType === "series" ? "true" : "false");
    watch.onclick = function (event) {
      event.preventDefault();
      if (item.mediaType === "movie") playTitle(item, null, watch);
    };
    restartTitle.hidden = cloudTitle.hidden = continueTitle.hidden = true;
    saveTitle.disabled = markTitle.disabled = true;
    actionStatus.textContent = "Loading title details...";
    rebuildDetailRows();
    if (!detail.open) detail.showModal();
    detail.scrollTop = 0;
    focus(watch);
    backdrop("title-art", item, function () { return detail.open && currentTitle === item; });
    loadTitle(initialSeason == null ? "" : initialSeason, initialEpisode);
    if (item.mediaType === "movie") showRelatedMovies(item, restoreRelated);
  }

  function closeTitle() {
    if (!seasonOptions.hidden) { closeSeasonOptions(true); return; }
    closePlaylistPicker();
    if (cloudRequest) cloudRequest.abort();
    cloudRequest = null;
    if (movieTrail.length) {
      var parent = movieTrail.pop();
      openTitle(parent.item, null, null, null, parent);
      return;
    }
    resetRelatedMovies();
    titleRequest++;
    currentTitle = null;
    detail.close();
    focus(returnFocus);
    refreshContinueRail();
  }

  /**
   * The home page stays mounted under the title page, so Continue Watching kept the
   * times from before playback (issue #25). After watching or marking episodes, reload
   * just that rail once the progress saves land, keeping focus on the same title.
   */
  var continueStale = false;
  function refreshContinueRail() {
    if (!continueStale || !session || view !== "home" || genre || !requestController) return;
    continueStale = false;
    var current = generation, signal = requestController.signal;
    (player ? player.whenSaved() : Promise.resolve()).then(retryTvProgress).then(function () {
      if (current !== generation || signal.aborted) return;
      return authorized("continue&view=home&layout=sidebar&genre=&offset=0&q=", signal);
    }).then(function (data) {
      if (!data || current !== generation || signal.aborted) return;
      if (detail.open) { continueStale = true; return; }
      var slot = slots[0], rail = (data.rails || []).find(function (entry) { return entry.id === "continue"; });
      if (!rail) return;
      var active = document.activeElement, hadFocus = slot.rail.contains(active);
      var focusedItem = hadFocus && active.mediaItem, focusedIndex = hadFocus ? (rows[2] || []).indexOf(active) : -1;
      clearTimeout(slot.cardTimer);
      slot.moreCards = null;
      slot.rail.textContent = "";
      slot.section.hidden = true;
      rows[2] = [];
      renderRail(0, rail.items);
      if (!hadFocus) return;
      function sameTitle(button) {
        return focusedItem && button.mediaItem.tvdbId === focusedItem.tvdbId && button.mediaItem.mediaType === focusedItem.mediaType;
      }
      // Cards mount in batches; mount on until the title (or its old position) is there.
      while (slot.moreCards && !(rows[2] || []).some(sameTitle)) slot.moreCards();
      var buttons = rows[2] || [];
      focus(buttons.find(sameTitle) || buttons[Math.min(Math.max(0, focusedIndex), buttons.length - 1)] || firstContent());
    }).catch(function () { continueStale = true; });
  }
  back.onclick = closeTitle;
  detail.addEventListener("cancel", function (event) { event.preventDefault(); closeTitle(); });


  function updateRailEdge(rail) {
    var more = rail.id === "episode-list" ?
      rail.lastElementChild && rail.lastElementChild.getBoundingClientRect().right > rail.getBoundingClientRect().right :
      rail.scrollWidth - rail.clientWidth - rail.scrollLeft > 4;
    rail.classList.toggle("has-more", Boolean(more));
  }

  function watchRail(rail) {
    if (!rail.onscroll) {
      var frame = null;
      rail.onscroll = function () {
        if (frame !== null) return;
        frame = window.requestAnimationFrame(function () {
          frame = null;
          if (!document.body.contains(rail)) return;
          updateRailEdge(rail);
          var remaining = rail.scrollWidth - rail.clientWidth - rail.scrollLeft;
          if (rail.loadMore && rail.scrollLeft > 0 && remaining <= rail.clientWidth / 2) rail.loadMore();
        });
      };
    }
    updateRailEdge(rail);
  }
  window.addEventListener("resize", function () {
    Array.prototype.forEach.call(document.querySelectorAll(".rail"), updateRailEdge);
  });

  function renderRail(index, items, append) {
    var slot = slots[index];
    if (!Array.isArray(items) || !items.length) { slot.section.hidden = true; return; }
    var cards = items.slice(0, 36);
    if (view === "home" && !genre && slot.rail.className === "rail") {
      var mounted = 0, batchSize = 10;
      slot.moreCards = function () {
        clearTimeout(slot.cardTimer);
        var start = mounted;
        mounted = Math.min(cards.length, mounted + batchSize);
        if (mounted === cards.length) slot.moreCards = null;
        mountRailCards(index, slot, cards.slice(start, mounted), start > 0);
      };
      slot.moreCards();
      return;
    }
    mountRailCards(index, slot, cards, append);
  }

  function posterButton(item, index, artClass) {
    var button = document.createElement("button"), art = document.createElement("span");
    button.className = "card";
    button.mediaItem = item;
    button.setAttribute("aria-label", item.name);
    art.className = artClass;
    art.style.backgroundColor = colors[index % colors.length];
    var fallback = document.createElement("span");
    fallback.className = "poster-label";
    fallback.textContent = item.name;
    fallback.setAttribute("aria-hidden", "true");
    art.appendChild(fallback);
    appendCardImage(art, item);
    button.appendChild(art);
    return button;
  }

  function mountRailCards(index, slot, items, append) {
    var fragment = document.createDocumentFragment();
    var start = append ? (rows[index + 2] || []).length : 0;
    var buttons = items.map(function (item, position) {
      var isCategory = Boolean(genre) || index >= 8;
      var artClass = isCategory ? "art category-art" : "art";
      if (view === "search" || view === "playlists" || view === "watchlist") artClass += " full-poster";
      var button = posterButton(item, index + start + position, artClass);
      var art = button.firstElementChild;
      if (isCategory) {
        var tag = document.createElement("span");
        tag.className = "media-type-tag";
        tag.textContent = item.mediaType === "movie" ? "Movie" : "Series";
        art.appendChild(tag);
      }
      if (index === 0 && typeof item.progress === "number") {
        var track = document.createElement("span"), progress = document.createElement("span");
        track.className = "progress-track";
        track.setAttribute("aria-hidden", "true");
        progress.className = "progress";
        progress.style.width = Math.min(100, Math.max(0, item.progress)) + "%";
        track.appendChild(progress);
        art.appendChild(track);
      }
      button.onclick = function () { openTitle(item, button); };
      fragment.appendChild(button);
      return button;
    });
    slot.rail.appendChild(fragment);
    setRow(index + 2, buttons, append);
    slot.section.hidden = false;
    if (slot.rail.classList.contains("rail")) watchRail(slot.rail);
  }

  function cachedHomeCatalog() {
    try {
      if (!homeCatalog) homeCatalog = JSON.parse(window.localStorage.getItem(catalogKey));
    } catch { /* Storage can be unavailable on the TV. */ }
    if (homeCatalog && Date.now() - homeCatalog.savedAt < 86400000 && Array.isArray(homeCatalog.rails) &&
        homeCatalog.rails.every(function (rail) { return rail && Array.isArray(rail.items) && rail.items.every(Boolean); }) &&
        (!homeCatalog.genres || Array.isArray(homeCatalog.genres) && homeCatalog.genres.every(Boolean))) return homeCatalog;
  }

  function renderHomeCatalog(data, cached, signal) {
    if (!cached || (!detail.open && !slots[6].rail.contains(document.activeElement) && !slots[6].rail.contains(sidebarReturn) &&
        JSON.stringify(data.genres) !== JSON.stringify(cached.genres))) {
      slots[6].rail.textContent = "";
      slots[6].section.hidden = true;
      rows[8] = [];
      if (data.genres && data.genres.length) renderGenres(data.genres);
    }
    [["movies", 2], ["shows", 3], ["releases", 5]].forEach(function (entry) {
      var id = entry[0], index = entry[1], slot = slots[index];
      var rail = data.rails.find(function (entry) { return entry.id === id; });
      if (cached) {
        var old = cached.rails.find(function (entry) { return entry.id === id; });
        if (detail.open || slot.rail.contains(document.activeElement) || slot.rail.contains(sidebarReturn) ||
            JSON.stringify(old) === JSON.stringify(rail)) return;
        clearTimeout(slot.cardTimer);
        slot.moreCards = null;
        slot.rail.loadMore = null;
        slot.rail.textContent = "";
        slot.section.hidden = true;
        rows[index + 2] = [];
      }
      if (rail) {
        renderRail(index, rail.items);
        startPagedRail(index, "discovery-page&rail=" + id, { nextCursor: "0:0" }, signal, rail.items);
      }
    });
  }

  function loadHome(term) {
    if (!session) return;
    retryTvProgress();
    flushTvErrors();
    if (qrPairing) qrPairing.hide();
    byId("login-layout").hidden = true;
    if (!launchUpdateChecked) {
      launchUpdateChecked = true;
      if (checkOnLaunch()) checkForUpdates();
    }
    updateNotice.hidden = !updateNotice.textContent || view === "settings";
    if (requestController) requestController.abort();
    requestController = new AbortController();
    var signal = requestController.signal, current = ++generation;
    searchState = null;
    var resultsPage = view === "search" && Boolean(term);
    var home = view === "home" && !genre;
    var cached = home ? cachedHomeCatalog() : null;
    var sections = genre ? ["genre"] : view === "watchlist" ? ["watchlist"] : view === "search" ? [] :
      view === "settings" || view === "playlists" || view === "my-content" ? [] : view === "home" ? ["continue", "discovery"] : ["discovery"];
    var remaining = sections.length, failures = 0, itemCount = 0;
    setSidebar(false);
    sidebarReturn = null;
    clearPreview();
    window.scrollTo(0, 0);
    document.body.classList.remove("signing-in");
    byId("auth-spinner").hidden = true;
    login.hidden = byId("pages").hidden = true;
    sidebar.hidden = false;
    nav.hidden = false;
    search.hidden = view !== "search" || resultsPage;
    searchBack.hidden = !resultsPage;
    document.body.classList.toggle("search-results", resultsPage);
    recentSearches.hidden = true;
    settings.hidden = view !== "settings";
    byId("playlist-list").hidden = view !== "playlists";
    var selected;
    tabs.forEach(function (button) {
      if (button.getAttribute("data-view") === view) {
        selected = button;
        button.setAttribute("aria-current", "page");
      } else button.removeAttribute("aria-current");
    });
    byId("heading").hidden = view === "home" && !genre;
    byId("heading").textContent = resultsPage ? "Search results for " + term : genre ? genre.name : selected.textContent;
    status.textContent = remaining && !cached ? "Loading your titles..." : "";
    container.textContent = "";
    rows = [];
    remembered = [];
    setRow(0, tabs);
    if (genre) setRow(1, [byId("back-to-genres")]);
    if (view === "settings") {
      setRow(1, [defaultCaptions]);
      setRow(2, [episodeAutoplay]);
      updateEpisodeAutoplay("GET");
      // Update controls are hidden on the website and on Tizen; hidden buttons cannot take focus.
      if (!hosted && !tizen) {
        setRow(3, [autoUpdateCheck]);
        setRow(4, [updateButton]);
      }
      setRow(5, [refresh, signout]);
    }
    if (view === "search") {
      setRow(1, resultsPage ? [searchBack] : [byId("query"), byId("submit-search")]);
    }
    byId("back-to-genres").hidden = !genre;
    focus(resultsPage ? searchBack : view === "search" ? byId("query") : view === "settings" ? defaultCaptions : selected);
    slots = railNames.map(function (name) {
      var section = document.createElement("section");
      section.hidden = true;
      var heading = document.createElement("h2");
      heading.textContent = name;
      section.appendChild(heading);
      var rail = document.createElement("div");
      rail.className = view === "watchlist" || view === "search" || view === "playlists" || view === "my-content" ? "grid" : "rail";
      section.appendChild(rail);
      container.appendChild(section);
      return { section: section, rail: rail };
    });
    if (cached) {
      try {
        renderHomeCatalog(cached, null, signal);
        itemCount = cached.rails.reduce(function (count, rail) { return count + rail.items.length; }, 0);
      } catch {
        homeCatalog = cached = null;
        slots.forEach(function (slot, index) {
          slot.rail.textContent = "";
          slot.section.hidden = true;
          slot.moreCards = null;
          rows[index + 2] = [];
        });
        status.textContent = "Loading your titles...";
      }
    }
    if (view === "playlists") loadPlaylists(current, signal);
    if (view === "my-content") loadMyContent(current, signal);
    if (view === "search" && !resultsPage) {
      Promise.resolve(recentSearchWrite).then(function () { return authorized("search-history", signal); }).then(function (data) {
        if (signal.aborted || current !== generation) return;
        var list = byId("recent-search-buttons");
        list.textContent = "";
        var buttons = (data.queries || []).map(function (term) {
          var button = document.createElement("button");
          button.type = "button";
          button.textContent = term;
          button.onclick = function () { submitTvSearch(term); };
          list.appendChild(button);
          return button;
        });
        recentSearches.hidden = !buttons.length;
        setRow(2, buttons);
      }).catch(function () { /* Search remains available without history. */ });
    }
    if (resultsPage) {
      searchState = { term: term, generation: current, signal: signal, next: 0, busy: false };
      loadSearchPage(searchState);
    }
    sections.forEach(function (section) {
      authorized(section + "&view=" + view + "&layout=sidebar&genre=" + encodeURIComponent(genre ? genre.slug : "") + "&offset=" + offset + "&q=" + encodeURIComponent(term || ""), signal).then(function (data) {
        if (current !== generation) return;
        if (home && section === "discovery") {
          if (data.notice) { failures++; return; }
          var catalog = { savedAt: Date.now(), rails: data.rails || [], genres: data.genres };
          renderHomeCatalog(catalog, cached, signal);
          homeCatalog = catalog;
          try { window.localStorage.setItem(catalogKey, JSON.stringify(catalog)); }
          catch { /* Keep the catalog in memory when storage is unavailable. */ }
          itemCount += catalog.rails.reduce(function (count, rail) { return count + rail.items.length; }, 0);
          return;
        }
        if (Array.isArray(data.genres) && data.genres.length) {
          if (view === "home") renderGenres(data.genres);
          else loadGenreRails(data.genres, current, signal);
        }
        (data.rails || []).forEach(function (rail) {
          var index = ["continue", "watchlist", "movies", "shows", "search", "releases"].indexOf(rail.id);
          if (rail.id === "trending") index = view === "series" ? 3 : 2;
          if (genre && index === 4) {
            slots[4].section.firstChild.textContent = "Movies and TV Shows";
            startGenreRail(4, genre.slug, view, data, signal);
          } else if (index !== -1) renderRail(index, rail.items);
          if (index !== -1) itemCount += rail.items.length;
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
          if (pages.length) setRow(9, pages);
        }
        if (data.notice) failures++;
      }).catch(function (error) {
        if (current !== generation) return;
        if (error.status === 401 || error.status === 403) {
          showLogin(error.status === 403 ? "This account cannot access Novi preview." : "Session expired. Sign in again.");
        } else {
          failures++;
          reportTvError("section_failed", "catalog", "error", "A " + section + " row could not load.", section + ":" + (genre ? genre.slug : view), { status: error.status || null });
        }
      }).then(function () {
        if (current !== generation) return;
        if (--remaining === 0) {
          status.textContent = failures ? "Some titles could not load. Select this page again to retry." : itemCount ? "" : "No titles found.";
          if (!sidebarOpen && document.activeElement === selected) {
            var previousGenre = returnGenre && rows[8] && rows[8].find(function (button) { return button.genreSlug === returnGenre; });
            focus(previousGenre || (genre && rows[6] && rows[6][0]) || firstContent());
          }
          returnGenre = null;
        }
      });
    });
  }
  function loadSearchPage(state) {
    if (state.busy || state.next === null || state.signal.aborted) return;
    var page = state.next;
    state.busy = true;
    if (page === 0) status.textContent = "Searching...";
    authorized("search&q=" + encodeURIComponent(state.term) + "&offset=" + page, state.signal).then(function (data) {
      if (state.generation !== generation) return;
      var titles = data.rails && data.rails[0] ? data.rails[0].items : [];
      if (titles.length) renderRail(4, titles, page > 0);
      state.next = typeof data.nextOffset === "number" && data.nextOffset > page ? data.nextOffset : null;
      if (page === 0 && data.playlists && data.playlists.length) renderSearchPlaylists(data.playlists);
      status.textContent = rows[6] || rows[2] ? "" : "No results found.";
      var active = document.activeElement;
      if (page === 0 && !sidebarOpen && active === searchBack) focus((rows[6] || rows[2] || [])[0], true);
    }).catch(function (error) {
      if (state.generation === generation && !(error && error.status === 401)) reportTvError("search_failed", "catalog", "error", "Search could not load.", null, { status: error && error.status || null });
      if (state.generation === generation) status.textContent = page === 0 ? "Search could not load. Go back to try again." : "More results could not load. Move to another result to retry.";
    }).then(function () { state.busy = false; });
  }

  function renderSearchPlaylists(playlists) {
    var slot = slots[0];
    slot.section.hidden = false;
    slot.section.firstChild.textContent = "Public playlists";
    slot.rail.className = "rail title-actions";
    setRow(2, playlists.map(function (playlist) {
      var button = document.createElement("button");
      button.textContent = playlist.name;
      if (playlist.publicKind === "series" || playlist.publicKind === "movie") {
        button.textContent += playlist.publicKind === "series" ? " (TV shows)" : " (Movies)";
      }
      button.onclick = function () { openPlaylistPage("public-playlist", playlist, button); };
      slot.rail.appendChild(button);
      return button;
    }));
    watchRail(slot.rail);
  }

  function loadGenreRails(genres, current, signal) {
    var start = slots.length + 1;
    slots.length = start; // Leave row 9 reserved for page controls.
    genres.forEach(function (category, index) {
      var section = document.createElement("section"), heading = document.createElement("h2"), rail = document.createElement("div");
      section.hidden = true;
      heading.textContent = category.name;
      rail.className = "rail";
      section.appendChild(heading);
      section.appendChild(rail);
      container.appendChild(section);
      slots[start + index] = { section: section, rail: rail };
    });
    function loadBatch(offset) {
      if (current !== generation || signal.aborted || offset >= genres.length) return;
      Promise.all(genres.slice(offset, offset + 3).map(function (category, index) {
        return authorized("genre&view=" + view + "&genre=" + encodeURIComponent(category.slug), signal).then(function (data) {
          if (current !== generation || signal.aborted || !data.rails || !data.rails[0]) return;
          startGenreRail(start + offset + index, category.slug, view, data, signal);
          if (!sidebarOpen && nav.contains(document.activeElement)) focus(firstContent());
        }).catch(function () {});
      })).then(function () { loadBatch(offset + 3); });
    }
    loadBatch(0);
  }

  function startGenreRail(index, slug, genreView, initial, signal) {
    startPagedRail(index, "genre&view=" + genreView + "&genre=" + encodeURIComponent(slug), initial, signal);
  }

  function startPagedRail(index, section, initial, signal, mountedItems) {
    var slot = slots[index], seen = new Set(), cursor, busy = false;
    if (mountedItems) mountedItems.forEach(function (item) { seen.add(item.mediaType + ":" + item.tvdbId); });
    function append(data) {
      var items = (data.rails && data.rails[0] ? data.rails[0].items : []).filter(function (item) {
        var key = item.mediaType + ":" + item.tvdbId;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      cursor = typeof data.nextCursor === "string" && data.nextCursor !== cursor ? data.nextCursor : null;
      if (items.length) {
        var hadItems = Boolean(rows[index + 2] && rows[index + 2].length);
        mountRailCards(index, slot, items, hadItems);
        if (!hadItems && genre && !sidebarOpen && document.activeElement === byId("back-to-genres")) focus(rows[index + 2][0], true);
        if (genre && status.textContent === "No titles found.") status.textContent = "";
      }
      return items.length;
    }
    function loadMore() {
      if (busy || !cursor || slot.moreCards || signal.aborted || slots[index] !== slot) return;
      busy = true;
      authorized(section + "&cursor=" + encodeURIComponent(cursor), signal).then(function (data) {
        if (signal.aborted || slots[index] !== slot || slot.rail.loadMore !== loadMore) return;
        var added = append(data);
        busy = false;
        if (!added && cursor) loadMore();
      }).catch(function () { busy = false; });
    }
    slot.rail.loadMore = loadMore;
    if (!append(initial) && cursor && (!mountedItems || !mountedItems.length)) loadMore();
  }

  function renderGenres(genres) {
    var categories = slots[6];
    categories.section.hidden = false;
    categories.rail.className = "rail categories title-actions";
    setRow(8, genres.map(function (category) {
      var button = document.createElement("button");
      button.genreSlug = category.slug;
      button.textContent = category.name;
      button.onclick = function () { genre = category; loadHome(); };
      categories.rail.appendChild(button);
      return button;
    }));
    watchRail(categories.rail);
  }

  function backToGenres() {
    returnGenre = genre.slug;
    genre = null;
    loadHome();
  }
  byId("back-to-genres").onclick = backToGenres;

  /** Personal videos saved to TorBox AirLock; they open in the player directly. */
  function loadMyContent(current, signal) {
    var slot = slots[0];
    status.textContent = "Loading My Content...";
    authorized("my-content", signal).then(function (data) {
      if (current !== generation || signal.aborted) return;
      status.textContent = "";
      var items = data.items || [];
      customProgress = data.progress && typeof data.progress === "object" ? data.progress : {};
      if (!items.length) {
        status.textContent = "No videos saved in AirLock yet. Save a web download to AirLock in TorBox and it will appear here.";
        return;
      }
      // Collections (in the order an admin set) as posters, then a card for every video.
      var collections = (data.collections || []).filter(function (collection) { return collection.items && collection.items.length; });
      slot.section.firstChild.textContent = collections.length ? "Collections" : "My Content";
      var buttons = collections.map(function (collection, index) {
        var button = posterButton({ name: collection.name, imageUrl: artworkUrl(collection.posterUrl) }, index, "art full-poster custom-poster");
        addCaption(button, collection.name, collectionSummary(collection.items));
        button.onclick = function () { openMyContentPage(collection.name, collection.description, collection.items, artworkUrl(collection.wallpaperUrl), button); };
        slot.rail.appendChild(button);
        return button;
      });
      var all = posterButton({ name: "View all content" }, buttons.length, "art full-poster");
      addCaption(all, "All content", collectionSummary(items));
      all.setAttribute("aria-label", "View all content");
      all.onclick = function () { openMyContentPage("All content", "", items, null, all); };
      slot.rail.appendChild(all);
      buttons.push(all);
      setRow(2, buttons);
      slot.section.hidden = false;
      if (!sidebarOpen && nav.contains(document.activeElement)) focus(buttons[0]);
    }).catch(function (error) {
      if (current !== generation || signal.aborted) return;
      if (error.status === 401 || error.status === 403) { showLogin("Sign in again to load My Content."); return; }
      reportTvError("my_content_failed", "my-content", "error", "My Content could not load.", null, { status: error.status || null });
      status.textContent = "My Content could not be loaded.";
      var retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "Retry";
      retry.onclick = function () { slot.rail.textContent = ""; loadMyContent(current, signal); };
      slot.rail.appendChild(retry);
      slot.section.hidden = false;
      setRow(2, [retry]);
    });
  }

  /** Collection artwork links are relative to Novi; thumbnails are already absolute. */
  function artworkUrl(value) {
    if (typeof value !== "string" || !value) return null;
    return value.charAt(0) === "/" ? origin + value : value;
  }

  /** A runtime as H:MM:SS, or M:SS under an hour. */
  function runtimeLabel(seconds) {
    if (typeof seconds !== "number" || !(seconds > 0)) return "";
    var total = Math.round(seconds), hours = Math.floor(total / 3600), minutes = Math.floor(total % 3600 / 60), rest = total % 60;
    function pad(value) { return (value < 10 ? "0" : "") + value; }
    return hours ? hours + ":" + pad(minutes) + ":" + pad(rest) : minutes + ":" + pad(rest);
  }

  /** "13 videos · 13:05:12"; the total only when every runtime is known. */
  function collectionSummary(items) {
    var total = 0, known = items.length > 0;
    items.forEach(function (item) { if (item.durationSeconds > 0) total += item.durationSeconds; else known = false; });
    return [items.length + (items.length === 1 ? " video" : " videos"), known ? runtimeLabel(total) : ""].filter(Boolean).join(" \u00b7 ");
  }

  function addedLabel(value) {
    var date = value ? new Date(value) : null;
    if (!date || isNaN(date.getTime())) return "";
    return "Added " + date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  }

  function addCaption(button, name, detail) {
    var caption = document.createElement("span"), strong = document.createElement("strong"), small = document.createElement("small");
    caption.className = "card-caption";
    caption.setAttribute("aria-hidden", "true");
    strong.textContent = name;
    small.textContent = detail;
    caption.appendChild(strong);
    if (detail) caption.appendChild(small);
    button.appendChild(caption);
    button.setAttribute("aria-label", detail ? name + ", " + detail : name);
  }

  /** Where to start a My Content video: its saved place, unless unwatched or finished. */
  function resumeAt(id) {
    var saved = customProgress[id];
    return saved && !saved.completed && saved.positionSeconds >= 5 ? saved.positionSeconds : 0;
  }

  /** "12:05 of 1:20:31", "Watched \u00b7 1:20:31", or just the runtime. */
  function progressLabel(item) {
    var saved = customProgress[item.id], runtime = runtimeLabel(item.durationSeconds || (saved && saved.durationSeconds));
    if (saved && saved.completed) return ["Watched", runtime].filter(Boolean).join(" \u00b7 ");
    if (resumeAt(item.id)) return runtimeLabel(saved.positionSeconds) + (runtime ? " of " + runtime : "");
    return runtime;
  }

  /** A card's progress bar and Watched tag, refreshed after playback. */
  function markProgress(button, item) {
    var art = button.firstElementChild, saved = customProgress[item.id];
    Array.prototype.slice.call(art.querySelectorAll(".custom-progress, .watched-tag")).forEach(function (old) { art.removeChild(old); });
    if (saved && saved.completed) {
      var tag = document.createElement("span");
      tag.className = "watched-tag";
      tag.textContent = "Watched";
      art.appendChild(tag);
    } else if (resumeAt(item.id) && saved.durationSeconds > 0) {
      var track = document.createElement("span"), fill = document.createElement("span");
      track.className = "custom-progress";
      fill.style.width = Math.max(2, Math.min(100, saved.positionSeconds / saved.durationSeconds * 100)) + "%";
      track.appendChild(fill);
      art.appendChild(track);
    }
  }

  /** Resume or Start over for a video that was left part way through. */
  function chooseStart(item, button) {
    var choices = byId("playlist-page-choices"), resume = document.createElement("button"), restart = document.createElement("button");
    choices.textContent = "";
    resume.type = restart.type = "button";
    resume.textContent = "Resume from " + runtimeLabel(resumeAt(item.id));
    restart.textContent = "Start over";
    resume.onclick = function () { hideChoices(); playCustom(item, button, resumeAt(item.id)); };
    restart.onclick = function () { hideChoices(); playCustom(item, button, 0); };
    choices.appendChild(resume);
    choices.appendChild(restart);
    choices.hidden = false;
    choices.returnTo = button;
    focus(resume);
  }
  function hideChoices() {
    var choices = byId("playlist-page-choices");
    choices.hidden = true;
    choices.textContent = "";
  }
  function playCustom(item, button, startAt) {
    if (!player) return;
    player.openCustom(item, button, startAt, function (id, saved) { customProgress[id] = saved; });
  }

  /** The selected video's title and runtime, in the information area above the grid. */
  function showMyContentItem(item, wallpaper) {
    byId("playlist-page-info").hidden = false;
    byId("playlist-page-item").textContent = item.title;
    byId("playlist-page-item-meta").textContent = [progressLabel(item), addedLabel(item.addedAt)].filter(Boolean).join(" \u00b7 ");
    // Without collection wallpaper the selected video's thumbnail is the backdrop, as on the home screen.
    if (!wallpaper) image("playlist-page-art", item.imageUrl);
  }

  /** A collection (or every video) on the playlist page, with its wallpaper as the backdrop. */
  function openMyContentPage(title, description, items, wallpaper, opener) {
    if (activePlaylistPage) return;
    activePlaylistPage = { opener: opener, media: true };
    playlistPage.classList.add("media-page");
    image("playlist-page-art", wallpaper);
    byId("playlist-page-title").textContent = title;
    playlistPageGrid.textContent = playlistPageControls.textContent = "";
    playlistPageStatus.textContent = items.length ? [description, collectionSummary(items)].filter(Boolean).join(" \u00b7 ") : "No videos yet.";
    byId("playlist-page-info").hidden = true;
    items.forEach(function (item, index) {
      var button = posterButton({ name: item.title, imageUrl: item.imageUrl }, index, "art custom-art");
      var label = progressLabel(item);
      if (label) button.setAttribute("aria-label", item.title + ", " + label);
      markProgress(button, item);
      button.addEventListener("focus", function () {
        hideChoices();
        markProgress(button, item);
        showMyContentItem(item, wallpaper);
      });
      button.onclick = function () {
        if (resumeAt(item.id)) chooseStart(item, button);
        else playCustom(item, button, 0);
      };
      playlistPageGrid.appendChild(button);
    });
    playlistPage.showModal();
    playlistPage.scrollTop = 0;
    focus(playlistPageGrid.firstElementChild || playlistPageBack);
  }

  function loadPlaylists(current, signal) {
    var list = byId("playlist-list");
    list.textContent = "";
    status.textContent = "Loading playlists...";
    var typeTabs = document.createElement("div"), curatedGroups = {};
    typeTabs.className = "playlist-type-tabs title-actions";
    typeTabs.setAttribute("role", "group");
    typeTabs.setAttribute("aria-label", "Public playlist type");
    list.appendChild(typeTabs);
    var typeButtons = ["movie", "series"].map(function (kind) {
      var button = document.createElement("button");
      button.type = "button";
      button.textContent = kind === "movie" ? "Movies" : "TV Shows";
      button.setAttribute("aria-controls", "tv-playlists-" + kind);
      button.setAttribute("aria-pressed", String(kind === publicPlaylistKind));
      button.onclick = function () {
        if (kind === publicPlaylistKind) return;
        publicPlaylistKind = kind;
        status.textContent = "";
        typeButtons.forEach(function (tab) { tab.setAttribute("aria-pressed", String(tab === button)); });
        ["movie", "series"].forEach(function (key) { curatedGroups[key].section.hidden = key !== kind; });
        var group = curatedGroups[kind];
        setRow(2, group.buttons);
        if (!group.started) group.load();
        else watchRail(group.rail);
      };
      typeTabs.appendChild(button);
      return button;
    });
    setRow(1, typeButtons);
    var sources = [
      { name: "Public movie playlists", list: "public-playlists&kind=movie", item: "public-playlist", kind: "movie", row: 2 },
      { name: "Public TV show playlists", list: "public-playlists&kind=series", item: "public-playlist", kind: "series", row: 2 },
      { name: "My playlists", list: "playlists", item: "playlist", row: 3 },
      { name: "Community playlists", list: "public-playlists&kind=community", item: "public-playlist", row: 4 },
    ];
    function readGroup(source) {
      return authorized(source.list, signal).catch(function (error) {
        if (signal.aborted || (error.status && error.status < 500 && error.status !== 429)) throw error;
        return new Promise(function (resolve) { setTimeout(resolve, 600); }).then(function () {
          return authorized(source.list, signal);
        });
      });
    }
    Promise.all(sources.map(function (source) {
      var section = document.createElement("section");
      var heading = document.createElement("h2"), rail = document.createElement("div");
      heading.textContent = source.name;
      rail.className = "rail";
      section.appendChild(heading);
      section.appendChild(rail);
      list.appendChild(section);
      var group = { section: section, rail: rail, buttons: [], load: loadGroup, started: false };
      if (source.kind) {
        section.id = "tv-playlists-" + source.kind;
        section.hidden = source.kind !== publicPlaylistKind;
        curatedGroups[source.kind] = group;
      }
      function updateGroup(buttons) {
        group.buttons = buttons;
        if (!section.hidden) {
          setRow(source.row, buttons);
          watchRail(rail);
        }
      }
      function loadGroup(retry) {
        group.started = true;
        if (!retry) rail.textContent = "Loading playlists...";
        return readGroup(source).then(function (data) {
          if (current !== generation || signal.aborted) return;
          var restore = retry && document.activeElement === retry;
          rail.textContent = "";
          var buttons = data.playlists.map(function (playlist) {
            var button = document.createElement("button");
            button.textContent = playlist.name;
            button.onclick = function () { openPlaylistPage(source.item, playlist, button); };
            rail.appendChild(button);
            return button;
          });
          if (!buttons.length) rail.textContent = "No playlists yet.";
          updateGroup(buttons);
          if (restore) focus(buttons[0] || firstContent() || nav.querySelector('[aria-current="page"]'));
        }).catch(function (error) {
          if (current !== generation || signal.aborted) return;
          if (error.status === 401 || error.status === 403) {
            showLogin("Sign in again to load playlists.");
            return;
          }
          if (retry) { retry.disabled = false; return; }
          rail.textContent = "";
          var button = document.createElement("button");
          button.textContent = "Could not load. Retry";
          button.setAttribute("aria-label", "Retry " + source.name);
          button.onclick = function () {
            if (button.disabled) return;
            button.disabled = true;
            loadGroup(button);
          };
          rail.appendChild(button);
          updateGroup([button]);
        });
      }
      if (!section.hidden) return loadGroup();
    })).then(function () {
      if (current !== generation) return;
      status.textContent = "";
      if (!sidebarOpen && nav.contains(document.activeElement)) focus(firstContent());
    });
  }
  var playlistPage = byId("playlist-page"), playlistPageBack = byId("playlist-page-back");
  var playlistPageGrid = byId("playlist-page-grid"), playlistPageControls = byId("playlist-page-controls");
  var playlistPageStatus = byId("playlist-page-status"), activePlaylistPage;
  /** This person's place in each My Content video, by item ID; the player updates it as you watch. */
  var customProgress = {};
  var publicPlaylistKind = "movie";

  function closePlaylistPage(restore) {
    if (!activePlaylistPage) return;
    if (activePlaylistPage.request) activePlaylistPage.request.abort();
    var opener = activePlaylistPage.opener;
    activePlaylistPage = null;
    playlistPage.classList.remove("media-page");
    byId("playlist-page-info").hidden = true;
    hideChoices();
    playlistPage.close();
    if (restore && document.body.contains(opener)) opener.focus({ preventScroll: true });
  }
  playlistPageBack.onclick = function () { closePlaylistPage(true); };
  playlistPage.addEventListener("cancel", function (event) { event.preventDefault(); closePlaylistPage(true); });

  function openPlaylistPage(source, playlist, opener) {
    if (activePlaylistPage) return;
    activePlaylistPage = { source: source, playlist: playlist, opener: opener };
    image("playlist-page-art", null);
    byId("playlist-page-title").textContent = playlist.name;
    playlistPage.showModal();
    loadPlaylistPage(0);
  }

  function loadPlaylistPage(page) {
    var state = activePlaylistPage;
    if (state.request) state.request.abort();
    var controller = new AbortController();
    state.request = controller;
    playlistPageGrid.textContent = playlistPageControls.textContent = "";
    playlistPageStatus.textContent = "Loading titles...";
    playlistPage.scrollTop = 0;
    playlistPageBack.focus();
    authorized(state.source + "&id=" + encodeURIComponent(state.playlist.id) + "&page=" + page, controller.signal).then(function (result) {
      if (controller.signal.aborted) return;
      var titles = result.rails[0];
      byId("playlist-page-title").textContent = titles.title;
      if (state.source === "public-playlist" && result.page === 0) {
        var featured = titles.items.find(pathFor);
        if (featured) {
          authorized("artwork" + titleQuery(featured), controller.signal).then(function (art) {
            if (!controller.signal.aborted) image("playlist-page-art", art.imageUrl);
          }).catch(function () {});
        }
      }
      titles.items.forEach(function (item, index) {
        var card = posterButton(item, index, "art full-poster");
        card.onclick = function () { openTitle(item, card); };
        playlistPageGrid.appendChild(card);
      });
      function pageButton(label, nextPage) {
        var button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.onclick = function () { loadPlaylistPage(nextPage); };
        playlistPageControls.appendChild(button);
      }
      if (result.page > 0) pageButton("Previous titles", result.page - 1);
      if (result.hasNext) pageButton("More titles", result.page + 1);
      playlistPageStatus.textContent = titles.items.length ? "" : "This playlist is empty.";
    }).catch(function (error) {
      if (controller.signal.aborted) return;
      reportTvError("playlist_failed", "playlists", "error", "A playlist could not load.", null, { status: error && error.status || null });
      playlistPageStatus.textContent = "Playlist could not load.";
      var retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "Retry";
      retry.onclick = function () { loadPlaylistPage(page); };
      playlistPageControls.appendChild(retry);
    });
  }

  function movePlaylistPageFocus(code) {
    var active = document.activeElement;
    var choices = byId("playlist-page-choices"), choiceButtons = Array.prototype.slice.call(choices.children), choice = choiceButtons.indexOf(active);
    if (choice >= 0) {
      if (code === 37 || code === 39) focus(choiceButtons[choice + (code === 37 ? -1 : 1)]);
      else { var returnCard = choices.returnTo; hideChoices(); focus(returnCard, true); }
      return;
    }
    var cards = Array.prototype.slice.call(playlistPageGrid.children);
    var controls = Array.prototype.slice.call(playlistPageControls.children);
    var columnCount = window.innerWidth < 1500 ? 5 : 6;
    var card = cards.indexOf(active), control = controls.indexOf(active), next;
    if (active === playlistPageBack && code === 40) next = cards[0] || controls[0];
    else if (card >= 0) {
      if (code === 38) next = cards[card - columnCount] || playlistPageBack;
      if (code === 40) next = cards[card + columnCount] || controls[0];
      if (code === 37 && card % columnCount !== 0) next = cards[card - 1];
      if (code === 39 && card % columnCount !== columnCount - 1) next = cards[card + 1];
    } else if (control >= 0) {
      if (code === 38) next = cards[cards.length - 1] || playlistPageBack;
      if (code === 37 || code === 39) next = controls[control + (code === 37 ? -1 : 1)];
    }
    if (next) focus(next, true);
  }
  tabs.forEach(function (button) {
    button.onpointerenter = function () { if (!sidebarOpen) { sidebarReturn = document.activeElement; setSidebar(true); } };
    button.onclick = function () { genre = returnGenre = null; view = button.getAttribute("data-view"); offset = 0; loadHome(); };
  });
  var recentSearchWrite;
  function submitTvSearch(term) {
    term = term.trim();
    if (term.length < 2) { status.textContent = "Enter at least two characters to search."; return; }
    byId("query").value = term;
    recentSearchWrite = authorized("search-history", null, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: term }),
    }).catch(function () {});
    loadHome(term);
  }
  search.onsubmit = function (event) {
    event.preventDefault();
    submitTvSearch(byId("query").value);
  };
  searchBack.onclick = function () { loadHome(); };
  byId("prev-page").onclick = function () { offset = Math.max(0, offset - 30); loadHome(); };
  byId("next-page").onclick = function () { offset += 30; loadHome(); };
  refresh.onclick = function () { view = "home"; offset = 0; loadHome(); };
  signout.onclick = function () {
    if (hosted) {
      signout.disabled = true;
      authorized("logout", null, { method: "POST" }).then(function () {
        window.location.replace("/login?returnTo=%2Ftv");
      }).catch(function () { signout.disabled = false; status.textContent = "Could not sign out. Try again."; });
      return;
    }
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
    if (qrPairing) qrPairing.hide();
    byId("login-layout").hidden = true;
    signin.disabled = retrySession.disabled = true;
    document.body.classList.add("signing-in");
    login.hidden = true;
    byId("auth-spinner").hidden = false;
    status.textContent = "Restoring your session...";
    var revision = authRevision;
    refreshSession().then(function () { if (revision === authRevision) loadHome(); }, function (error) {
      if (revision !== authRevision || expireRejectedSession(error, revision)) return;
      var rejected = error.tokenExchange && (error.status === 400 || error.status === 401 || error.status === 403);
      showLogin(rejected ? "Saved sign-in was rejected. Sign in again to replace it." :
        "Could not reach sign-in. Retry the saved session when connected.");
      if (rejected) {
        retrySession.hidden = true;
        setRow(0, [byId("email"), byId("password"), signin]);
        focus(byId("email"));
      }
    });
  }

  retrySession.onclick = restoreSession;
  login.onsubmit = function (event) {
    event.preventDefault();
    if (signin.disabled) return;
    if (qrPairing && !qrPairing.cancelForPassword()) return;
    byId("login-layout").hidden = true;
    signin.disabled = retrySession.disabled = true;
    byId("auth-spinner").hidden = false;
    status.textContent = "Signing in...";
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
  // Magic Remote and mouse pointers: moving over a control focuses it, so hover
  // highlights match remote focus and arrow keys continue from the hovered item.
  // Only real pointer movement counts; content scrolling under a still pointer
  // must not move focus, and focus never scrolls the page here.
  var pointerFocusing = false, pointerX = -1, pointerY = -1;
  var hoverFocusable = "button, a[href], select, input, [tabindex]:not([tabindex='-1'])";
  document.addEventListener("mousemove", function (event) {
    if (event.clientX === pointerX && event.clientY === pointerY) return;
    pointerX = event.clientX; pointerY = event.clientY;
    var target = event.target && event.target.closest ? event.target.closest(hoverFocusable) : null;
    var active = document.activeElement;
    if (!target || target === active || target.disabled || target.hidden) return;
    if (active && (active.tagName === "INPUT" && active.type !== "range" || active.tagName === "TEXTAREA")) return;
    var dialog = target.closest("dialog");
    if (document.querySelector("dialog[open]") && !(dialog && dialog.open)) return;
    pointerFocusing = true;
    try { target.focus({ preventScroll: true }); } finally { pointerFocusing = false; }
  }, true);
  window.addEventListener("keydown", function (event) {
    if (player && player.keydown(event)) return;
    var code = event.keyCode || event.which;
    if (updatePrompt.open) {
      event.preventDefault();
      if (isBack(code)) closeUpdatePrompt();
      else if (code >= 37 && code <= 40) {
        var updateChoices = [updateYes, updateNo].filter(function (button) { return !button.hidden; });
        var updateIndex = updateChoices.indexOf(document.activeElement);
        var nextChoice = updateChoices[Math.max(0, Math.min(updateChoices.length - 1, updateIndex + (code === 37 || code === 38 ? -1 : 1)))];
        if (nextChoice) nextChoice.focus();
      } else if (code === 13 && !updateInstalling && document.activeElement && document.activeElement.click) document.activeElement.click();
      return;
    }
    if (picker.open) {
      if (isBack(code)) {
        event.preventDefault();
        if (playlistForm.hidden) closePlaylistPicker(); else showPlaylistForm(false);
      } else if (code >= 37 && code <= 40) {
        if (document.activeElement === playlistName && (code === 37 || code === 39)) return;
        event.preventDefault();
        var choices = playlistForm.hidden ? Array.prototype.slice.call(playlistChoices.children).concat(playlistNew, playlistCancel) :
          [playlistName, playlistCreate, playlistCancel];
        var position = choices.indexOf(document.activeElement);
        choices[Math.max(0, Math.min(choices.length - 1, position + (code === 37 || code === 38 ? -1 : 1)))].focus();
      } else if (code === 13 && event.target !== document.activeElement) {
        event.preventDefault();
        document.activeElement.click();
      }
      return;
    }
    if (detail.open) {
      if (!seasonOptions.hidden) {
        if (isBack(code)) { event.preventDefault(); closeSeasonOptions(true); }
        else if (code >= 37 && code <= 40) {
          event.preventDefault();
          if (code === 38 || code === 40) {
            var options = Array.prototype.slice.call(seasonOptions.children);
            var nextOption = options.indexOf(document.activeElement) + (code === 38 ? -1 : 1);
            options[Math.max(0, Math.min(options.length - 1, nextOption))].focus();
          }
        } else if (code === 13 && event.target !== document.activeElement) {
          event.preventDefault();
          document.activeElement.click();
        }
        return;
      }
      if (isBack(code)) { event.preventDefault(); closeTitle(); return; }
      if (code === 13 && event.target === window) {
        event.preventDefault(); document.activeElement.click();
      } else if (code >= 37 && code <= 40) {
        var group = detailRows.findIndex(function (buttons) { return buttons.indexOf(document.activeElement) >= 0; });
        if (group < 0) return;
        var buttons = detailRows[group], buttonIndex = buttons.indexOf(document.activeElement);
        event.preventDefault();
        if (code === 38 || code === 40) {
          if (code === 38 && group === 1 && event.repeat) return;
          var adjacent = detailRows[group + (code === 38 ? -1 : 1)];
          if (adjacent) {
            var target = adjacent[0];
            if (adjacent === episodeActions) target = adjacent[buttonIndex];
            else if (adjacent === episodeCards && selectedEpisode) target = selectedEpisode.card;
            focus(target, true);
          }
        } else {
          var horizontalStep = code === 37 ? -1 : 1;
          focus(buttons[buttonIndex + horizontalStep], buttons === episodeCards || buttons === episodeActions || relatedRows.indexOf(buttons) >= 0, horizontalStep);
        }
      }
      return;
    }
    if (playlistPage.open) {
      var openChoices = byId("playlist-page-choices");
      if ((isBack(code) || code === 413) && !openChoices.hidden) { event.preventDefault(); var chosenCard = openChoices.returnTo; hideChoices(); focus(chosenCard, true); }
      else if (isBack(code) || code === 413) { event.preventDefault(); closePlaylistPage(true); }
      else if (code >= 37 && code <= 40) { event.preventDefault(); movePlaylistPageFocus(code); }
      else if (code === 13 && event.target !== document.activeElement) { event.preventDefault(); document.activeElement.click(); }
      return;
    }
    if (!login.hidden) {
      if ((code === 37 || code === 39) && event.target && event.target.tagName !== "INPUT") {
        var pairingButtons = qrPairing ? qrPairing.buttons() : [];
        if (pairingButtons.length) { event.preventDefault(); focus(code === 39 ? pairingButtons[0] : byId("email")); }
        return;
      }
      if (code === 38 || code === 40) {
        event.preventDefault();
        focus(rows[0][Math.max(0, Math.min(rows[0].length - 1, column + (code === 38 ? -1 : 1)))]);
      }
      return;
    }
    if (!session) return;
    if (sidebarOpen || nav.contains(document.activeElement)) {
      if (code === 38 || code === 40) {
        event.preventDefault();
        if (!sidebarOpen) openSidebar();
        else focus(tabs[Math.max(0, Math.min(tabs.length - 1, column + (code === 38 ? -1 : 1)))]);
      } else if (code === 39 || isBack(code)) {
        event.preventDefault();
        closeSidebar();
      } else if (code === 37) {
        event.preventDefault();
        if (!sidebarOpen) openSidebar();
      } else if (code === 13 && event.target !== document.activeElement) {
        event.preventDefault();
        document.activeElement.click();
      }
      return;
    }
    if (genre && (isBack(code))) { event.preventDefault(); backToGenres(); return; }
    if (searchState && (isBack(code))) { event.preventDefault(); searchBack.click(); return; }
    var query = byId("query");
    if (document.activeElement === query) {
      if (event.isComposing || code === 13 || (code === 37 && query.selectionStart > 0)) return;
      if (code === 39) {
        if (query.selectionEnd < query.value.length || query.selectionStart !== query.selectionEnd) return;
        event.preventDefault();
        focus(byId("submit-search"));
        return;
      }
    }
    var activeRow = rows[row];
    if (!activeRow || !activeRow.length) return;
    var slot = slots[row - 2];
    if (code === 39 && column === activeRow.length - 1 && slot && slot.moreCards) {
      // A held arrow can reach the end before the scheduled batch.
      slot.moreCards();
      activeRow = rows[row];
    }
    var grid = activeRow[column] && activeRow[column].closest(".grid");
    var columns = window.innerWidth < 1500 ? 5 : 6;
    if (code === 37 && (grid ? column % columns === 0 : column === 0)) {
      event.preventDefault();
      openSidebar();
      return;
    }
    var nextRow = row, nextColumn = column;
    if (grid && (code === 38 || code === 40)) {
      var gridIndex = column + (code === 38 ? -columns : columns);
      if (gridIndex >= 0 && gridIndex < activeRow.length) {
        event.preventDefault(); focus(activeRow[gridIndex], true); return;
      }
      // From the top results row, Up visits any rows above the grid (such as
      // public playlist matches) before reaching Back.
    }
    if (code === 37) nextColumn = column - 1;
    else if (code === 39) nextColumn = Math.min(activeRow.length - 1, column + 1);
    else if (code === 38 || code === 40) {
      var step = code === 38 ? -1 : 1;
      for (var index = row + step; index > 0 && index < rows.length; index += step) {
        if (rows[index] && rows[index].length) {
          nextRow = index;
          nextColumn = step < 0 && view === "home" && !genre ? 0 : remembered[index];
          break;
        }
      }
    } else if (code === 13 && event.target !== activeRow[column]) {
      event.preventDefault();
      activeRow[column].click();
      return;
    } else return;
    event.preventDefault();
    if (nextRow !== row || nextColumn !== column) {
      focus(rows[nextRow][nextColumn], true, code === 37 ? -1 : code === 39 ? 1 : 0, nextRow - row);
    } else if (code === 39) {
      var currentRail = activeRow[column].closest(".rail");
      if (currentRail && currentRail.loadMore) currentRail.loadMore();
    }
  });
  if (tizen) {
    // The release checker reads LG IPK releases; Samsung packages are installed from Tizen Studio.
    autoUpdateCheck.hidden = updateButton.hidden = true;
    byId("updates-heading").hidden = true;
    updateStatus.textContent = "Installed version " + installedVersion + ". Install updates with Tizen Studio.";
  }
  if (hosted) {
    // Website sessions stay in the existing Supabase cookies; never persist bearer tokens here.
    autoUpdateCheck.hidden = updateButton.hidden = true;
    byId("updates-heading").hidden = true;
    updateStatus.textContent = "The TV website updates automatically.";
    session = "browser-session";
    var parameters = new URLSearchParams(window.location.search || "");
    var initialView = parameters.get("view");
    if (["home", "search", "movie", "series", "watchlist", "playlists", "my-content", "settings"].indexOf(initialView) >= 0) view = initialView;
    offset = Math.max(0, Math.min(6000, parseInt(parameters.get("offset"), 10) || 0));
    var initialQuery = (parameters.get("q") || "").slice(0, 120);
    byId("query").value = initialQuery;
    loadHome(view === "search" && initialQuery.length >= 2 ? initialQuery : undefined);
    var initialType = parameters.get("mediaType"), initialId = parameters.get("tvdbId");
    if ((initialType === "movie" || initialType === "series") && /^[1-9]\d{0,11}$/.test(initialId || "")) {
      openTitle({ mediaType: initialType, tvdbId: Number(initialId), name: "Loading title..." }, tabs[1],
        /^\d{1,5}$/.test(parameters.get("season") || "") ? parameters.get("season") : undefined,
        /^[1-9]\d{0,4}$/.test(parameters.get("episode") || "") ? parameters.get("episode") : undefined);
    }
  } else {
    try { refreshToken = window.localStorage.getItem(storageKey); }
    catch { /* Continue with manual sign-in. */ }
    if (refreshToken) restoreSession();
    else showLogin("Sign in to load your library.");
  }
})();
