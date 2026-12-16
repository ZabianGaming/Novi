(function () {
  "use strict";

  // Back: LG (461), Samsung Tizen (10009) and Escape for browsers.
  function isBack(code) { return code === 461 || code === 10009 || code === 27; }

  window.createNoviPlayer = function (api, restoreFocus, onCompleted, captionsEnabled, onCloseProgress, report) {
    function byId(id) { return document.getElementById(id); }
    var panel = byId("player"), video = byId("player-video"), controls = byId("player-controls");
    var notice = byId("player-notice"), timeline = byId("player-timeline"), toggle = byId("player-toggle");
    var closeButton = byId("player-close"), replace = byId("player-replace"), next = byId("player-next");
    var skipIntro = byId("player-skip-intro");
    var settings = byId("player-settings"), menu = byId("player-menu"), menuClose = byId("player-menu-close");
    var rewind = byId("player-rewind"), forward = byId("player-forward"), restart = byId("player-restart");
    var captions = byId("player-captions"), captionsNext = byId("player-captions-next"), audio = byId("player-audio"), state, hideTimer, device;
    // Redesigned overlay (matches web): Audio & Subtitles panel, settings pages, speed and fit.
    var mediaPanel = byId("player-media"), mediaClose = byId("player-media-close");
    var subsOff = byId("player-subs-off"), subsOn = byId("player-subs-on"), audioNote = byId("player-audio-note");
    var menuTitle = byId("player-menu-title"), remaining = byId("player-remaining"), buffered = byId("player-buffered");
    var pages = { main: byId("player-page-main"), speed: byId("player-page-speed"), fit: byId("player-page-fit"), info: byId("player-page-info") };
    var pageTitles = { main: "Playback Settings", speed: "Playback Speed", fit: "Aspect Ratio", info: "Playback Information" };
    var menuPage = "main", playbackRate = 1, fit = "contain";
    function panelOpen() { return !menu.hidden || !mediaPanel.hidden; }
    var queueStorage = "novi.tv.progress-outbox.v1";
    var pendingProgress = Object.create(null), sendingProgress = Object.create(null);
    try {
      var storedProgress = JSON.parse(localStorage.getItem(queueStorage) || "[]");
      if (Array.isArray(storedProgress)) storedProgress.slice(0, 24).forEach(function (record) {
        if (record && typeof record.expectedUserId === "string" && typeof record.key === "string" && Number.isFinite(Date.parse(record.watchedAt))) {
          pendingProgress[progressKey(record.expectedUserId, record.key)] = record;
        }
      });
    } catch { /* Continue with an in-memory queue when storage is unavailable. */ }

    function progressKey(owner, key) { return owner + ":" + key; }
    /** Records a playback failure for Settings > Diagnostics (issue #18); the launcher queues and limits them. */
    function fail(code, severity, message, current, detail, subject) {
      if (!report) return;
      try { report(code, "playback", severity, message, subject !== undefined ? subject : failureSubject(current), detail || null); }
      catch { /* Reporting never affects playback. */ }
    }
    function failureSubject(current) {
      if (!current) return null;
      if (current.custom) return current.item ? "my-content:" + current.item.id : null;
      var c = current.context || {};
      return c.tvdbId ? c.mediaType + ":" + c.tvdbId + (c.season != null && c.episode != null ? ":s" + c.season + ":e" + c.episode : "") : null;
    }
    function persistProgress() {
      var keys = Object.keys(pendingProgress).sort(function (a, b) {
        return String(pendingProgress[b].watchedAt).localeCompare(String(pendingProgress[a].watchedAt));
      });
      keys.slice(24).forEach(function (key) { delete pendingProgress[key]; });
      try { localStorage.setItem(queueStorage, JSON.stringify(keys.slice(0, 24).map(function (key) { return pendingProgress[key]; }))); }
      catch { /* Live checkpoints still work. */ }
    }
    function sendProgress(record, keepalive) {
      var key = progressKey(record.expectedUserId, record.key);
      var previous = sendingProgress[key];
      if (previous && previous.record === record && (!keepalive || previous.keepalive)) return previous.request;
      var request = api("progress", record, null, null, keepalive).catch(function (error) {
        // Older TV browsers (Chromium before 81) refuse keepalive requests that need a CORS
        // preflight, so exit and completion saves failed outright there (issue #26). Retry
        // as an ordinary request; the app stays open after closing the player.
        if (keepalive && !error.status) {
          fail("keepalive_refused", "warning", "This TV refused a keepalive progress save; Novi resent it normally.", null, null, null);
          return api("progress", record, null, null, false);
        }
        throw error;
      }).then(function (result) {
        if (!result || result.state !== "saved") throw new Error("Progress was not acknowledged.");
        return result;
      }).then(function (result) {
        if (pendingProgress[key] === record) { delete pendingProgress[key]; persistProgress(); }
        return result;
      }, function (error) {
        // Invalid or oversized payloads cannot succeed on replay. Retain transient failures.
        if ((error.status === 400 || error.status === 413) && pendingProgress[key] === record) {
          fail("progress_rejected", "warning", "Novi refused a watch-progress save from this TV.", null, { status: error.status }, record.key);
          delete pendingProgress[key]; persistProgress();
        }
        throw error;
      });
      sendingProgress[key] = { record: record, request: request, keepalive: keepalive };
      function cleanup() { if (sendingProgress[key] && sendingProgress[key].request === request) delete sendingProgress[key]; }
      request.then(cleanup, cleanup);
      return request;
    }
    function syncProgress(owner) {
      return Promise.all(Object.keys(pendingProgress).map(function (key) {
        var record = pendingProgress[key];
        var ageHours = (Date.now() - Date.parse(record.watchedAt)) / 3600000;
        if (ageHours >= 24) fail("progress_stuck", "warning", "A watch-progress save has waited over a day to send.", null, { ageHours: Math.round(ageHours) }, record.key);
        if (record.expectedUserId === owner) return sendProgress(record, false).catch(function () {});
      }));
    }

    function getDevice() {
      if (device) return device;
      var id;
      try { id = localStorage.getItem("novi.tv.playback-device"); } catch { /* Session-only identity. */ }
      if (!/^device_[a-f0-9]{32}$/.test(id || "")) {
        var bytes = crypto.getRandomValues(new Uint8Array(16));
        id = "device_" + Array.prototype.map.call(bytes, function (byte) { return ("0" + byte.toString(16)).slice(-2); }).join("");
        try { localStorage.setItem("novi.tv.playback-device", id); } catch { /* Session-only identity. */ }
      }
      function supported(types) {
        return Object.keys(types).filter(function (name) { return !!video.canPlayType(types[name]); });
      }
      device = {
        id: id, name: "Novi TV", client: "Novi Standalone", clientVersion: "0.6.5", platform: (window.NOVI_TV_CONFIG || {}).platform === "tizen" ? "Tizen" : "webOS",
        profile: {
          profileVersion: 4, maxStreamingBitRate: 40000000, maxStaticBitRate: 100000000,
          maxWidth: Math.max(1280, screen.width), maxHeight: Math.max(720, screen.height),
          supportsHdr10: matchMedia("(dynamic-range: high)").matches && !!video.canPlayType('video/mp4; codecs="hvc1.2.4.L153.B0"'),
          directPlayProfiles: [{
            container: ["mp4", "mkv", "webm"],
            videoCodecs: supported({ h264: 'video/mp4; codecs="avc1.42E01E"', hevc: 'video/mp4; codecs="hvc1.1.6.L120.B0"', vp9: 'video/webm; codecs="vp9"' }),
            audioCodecs: supported({ aac: 'audio/mp4; codecs="mp4a.40.2"', ac3: 'audio/mp4; codecs="ac-3"', eac3: 'audio/mp4; codecs="ec-3"', mp3: "audio/mpeg" }),
            conditions: [],
          }],
        },
      };
      return device;
    }

    function active(current) { return state === current && !current.controller.signal.aborted; }
    function call(op, body, current, query) {
      return api(op, body, current && current.controller.signal, query);
    }
    function show(message, loading) {
      byId("player-spinner").hidden = !loading;
      notice.textContent = message || "";
      reveal();
    }
    function reveal() {
      clearTimeout(hideTimer);
      controls.classList.remove("controls-hidden");
      // Keep the overlay up while the spinner shows (buffering, starting, loading
      // captions) so its text stays readable; it auto-hides once that clears.
      if (!video.paused && !panelOpen() && !loadingShown()) {
        hideTimer = setTimeout(function () {
          if (!video.paused && !panelOpen() && !loadingShown() && document.activeElement !== skipIntro) {
            controls.classList.add("controls-hidden");
            // Once the overlay fades, a showing Next Episode offer becomes the selection.
            if (!next.hidden) next.focus();
          }
        }, 3500);
      }
    }
    function loadingShown() { return !byId("player-spinner").hidden; }
    function setPlaying(playing) {
      toggle.classList.toggle("playing", playing);
      toggle.setAttribute("aria-label", playing ? "Pause" : "Play");
    }
    function seekBy(seconds) {
      if (state) {
        samplePosition(state);
        seek(playbackPosition(state) + seconds);
      }
    }
    function seek(position) {
      if (!state || state.pendingPosition > 0 || !Number.isFinite(position) || !Number.isFinite(video.duration) || video.duration <= 0) return;
      var target = Math.max(0, Math.min(video.duration, position));
      try {
        video.currentTime = target;
        state.seekTarget = video.seeking || Math.abs(video.currentTime - target) > 0.1 ? target : null;
        if (state.seekTarget == null) state.position = video.currentTime;
      } catch { /* This stream may not be seekable. */ }
      updateTimeline();
      reveal();
    }
    function time(seconds) {
      var total = Math.max(0, Math.floor(seconds || 0)), hours = Math.floor(total / 3600), minutes = Math.floor(total % 3600 / 60);
      var rest = ("0" + total % 60).slice(-2);
      return hours ? hours + ":" + ("0" + minutes).slice(-2) + ":" + rest : minutes + ":" + rest;
    }
    function updateTimeline() {
      var duration = Number.isFinite(video.duration) ? video.duration : 0;
      timeline.disabled = !duration;
      timeline.max = duration || 1;
      var position = state ? playbackPosition(state) : 0;
      timeline.value = duration ? Math.min(position, duration) : 0;
      timeline.style.setProperty("--seek-progress", (duration ? Math.min(100, position / duration * 100) : 0) + "%");
      byId("player-time").textContent = time(position);
      remaining.textContent = duration ? "−" + time(Math.max(0, duration - position)) : "";
      buffered.style.width = (duration ? Math.min(100, Math.max(position, bufferedEnd(position)) / duration * 100) : 0) + "%";
      if (state) findCommunityIntro(state);
      updateIntro();
    }
    /** End of the buffered range holding the playhead, on the displayed timeline. */
    function bufferedEnd(position) {
      try {
        for (var index = 0; index < video.buffered.length; index++) {
          if (video.buffered.start(index) <= video.currentTime + 0.5 && video.buffered.end(index) >= video.currentTime) return position + Math.max(0, video.buffered.end(index) - video.currentTime);
        }
      } catch { /* Buffer ranges are a visual hint only. */ }
      return position;
    }
    function introMatchesDuration(marker, duration) {
      return marker && Number.isFinite(marker.startSeconds) && Number.isFinite(marker.endSeconds) && Number.isFinite(marker.durationSeconds) &&
        Number.isFinite(duration) && marker.startSeconds >= 0 && marker.endSeconds - marker.startSeconds > 2 &&
        Math.abs(duration - marker.durationSeconds) <= 1 && marker.endSeconds <= marker.durationSeconds && marker.endSeconds <= duration;
    }
    function introTarget() {
      if (!state || !state.streamReady || state.pendingPosition > 0 || panelOpen() || loadingShown() || video.seeking || video.error || video.ended) return null;
      var duration = video.duration, position = video.currentTime, lookup = state.introLookup;
      var community = lookup && lookup.durationMs === Math.round(duration * 10) * 100 ? lookup.marker : null;
      var marker = introMatchesDuration(state.intro, duration) ? state.intro : community;
      if (!introMatchesDuration(marker, duration)) return null;
      var target = marker.endSeconds - 2;
      return position >= marker.startSeconds && position < target ? target : null;
    }
    function updateIntro() {
      if (introTarget() !== null && next.hidden) { skipIntro.hidden = false; return; }
      if (!skipIntro.hidden && document.activeElement === skipIntro) { reveal(); toggle.focus(); }
      skipIntro.hidden = true;
    }
    function findCommunityIntro(current) {
      var duration = video.duration;
      if (!current.id || current.context.mediaType !== "series" || video.readyState < 1 || introMatchesDuration(current.intro, duration) ||
          !Number.isFinite(duration) || duration < 10 || duration > 21600) return;
      var durationMs = Math.round(duration * 10) * 100;
      if (current.introLookup && current.introLookup.durationMs === durationMs) return;
      var lookup = { durationMs: durationMs, marker: null };
      current.introLookup = lookup;
      call("community-intro", null, current, { id: current.id, durationMs: durationMs }).then(function (result) {
        if (active(current) && current.introLookup === lookup && result.status === "matched" && result.intro) {
          lookup.marker = result.intro;
          updateIntro();
        }
      }).catch(function () {});
    }
    skipIntro.onclick = function () {
      var target = introTarget();
      if (target !== null) seek(target);
    };
    function delay(current, ms) {
      return new Promise(function (resolve) { setTimeout(resolve, ms); }).then(function () {
        if (current.controller.signal.aborted) throw new Error("Playback closed");
      });
    }
    function stopSession(id) {
      if (id) call("stop", {}, null, { id: id }).catch(function () {});
    }
    function playbackDuration(current) {
      if (Number.isFinite(video.duration) && video.duration > 0) return video.duration;
      return Number.isFinite(current.duration) && current.duration > 0 ? current.duration : 0;
    }
    function playbackPosition(current) {
      if (current.seekTarget != null) return current.seekTarget;
      if (current.pendingPosition != null) return current.pendingPosition;
      return current.position || 0;
    }
    function samplePosition(current) {
      if (current && current.pendingPosition == null && current.seekTarget == null && !video.seeking && !video.error &&
          Number.isFinite(video.currentTime) && video.currentTime >= 0) current.position = video.currentTime;
    }
    /** My Content keeps its own progress (never Continue watching): at most every five seconds, always on finish or exit. */
    function saveCustom(current, ended, exiting) {
      if (!current.item || (!current.started && !ended)) return;
      samplePosition(current);
      var duration = playbackDuration(current);
      if (!(duration > 0)) return;
      var position = ended ? duration : current.position || 0, now = Date.now();
      if (current.customSaved != null && Math.abs(position - current.customSaved) < 1) return;
      if (!ended && !exiting && now - (current.customSavedAt || 0) < 5000) return;
      current.customSaved = position;
      current.customSavedAt = now;
      var completed = !!ended || position / duration >= 0.9;
      if ((completed || position >= 5) && current.onProgress) {
        current.onProgress(current.item.id, { positionSeconds: Math.floor(position), durationSeconds: Math.round(duration), completed: completed });
      }
      // Not tied to the playback request, so a save on exit still completes.
      call("custom-progress", { id: current.item.id, positionSeconds: position, durationSeconds: duration, ended: !!ended }, null).catch(function () {});
    }
    function save(current, ended, exiting) {
      if (current && current.custom) { saveCustom(current, ended, exiting); return; }
      if (!current || !current.href || !current.started || !current.owner || current.completed) return;
      if (current.completionPending) return;
      samplePosition(current);
      var duration = playbackDuration(current);
      var position = ended && duration > 0 ? duration : current.position || 0;
      var completed = !!current.completionRecord || ended || duration > 0 && position / duration >= 0.9;
      if (!completed && position <= 0) return;
      var key = progressKey(current.owner, current.key);
      var queued = pendingProgress[key];
      if (!completed && current.savedPosition === position && !queued) return;
      current.completionPending = completed;
      if (completed) current.completionAttempt = Date.now();
      var context = current.context;
      var record = current.completionRecord;
      if (!record && !completed && current.savedPosition === position && queued && !queued.completed) record = queued;
      if (!record) {
        current.savedAt = Math.max(Date.now(), (current.savedAt || 0) + 1, queued ? Date.parse(queued.watchedAt) + 1 : 0);
        record = {
          key: current.key, tvdbId: context.tvdbId, mediaType: context.mediaType, name: context.name,
          year: context.year, imdbId: context.imdbId, imageUrl: context.imageUrl,
          seasonNumber: context.season, episodeNumber: context.episode, episodeTvdbId: context.episodeTvdbId,
          episodeName: context.episodeName, playbackHref: current.href, positionSeconds: position,
          durationSeconds: duration, completed: completed, explicitCheckpoint: !completed,
          watchedAt: new Date(current.savedAt).toISOString(), resumeGeneration: current.generation, expectedUserId: current.owner,
        };
        current.savedPosition = position;
        if (completed) current.completionRecord = record;
        pendingProgress[key] = record;
        persistProgress();
      }
      function write() { return sendProgress(record, Boolean(exiting || completed)); }
      trackSave(write().catch(function (error) {
        if ((completed || exiting) && pendingProgress[key] === record && (!error.status || error.status >= 500)) return write();
        throw error;
      }).then(function (result) {
        var fence = (result.resumeStates || []).find(function (item) { return item.key === current.key; });
        var currentGeneration = !fence || fence.generation === current.generation;
        if (completed) {
          current.completed = true;
          if (currentGeneration && onCompleted) onCompleted(context);
        }
      }).catch(function () { /* The outbox retries an unsent checkpoint. */ })
        .then(function () { if (completed) current.completionPending = false; }));
    }
    var savesInFlight = [];
    function trackSave(promise) {
      savesInFlight.push(promise);
      promise.then(function () { savesInFlight.splice(savesInFlight.indexOf(promise), 1); });
    }
    /** Resolves once the progress saves in flight settle (at most 8 seconds), so Continue Watching reloads after them. */
    function whenSaved() {
      return Promise.race([
        Promise.all(savesInFlight.slice()),
        new Promise(function (resolve) { setTimeout(resolve, 8000); }),
      ]);
    }
    function heartbeat(current) {
      if (!current || !current.id || !current.started) return;
      samplePosition(current);
      call("heartbeat", { sequence: ++current.sequence, positionSeconds: current.position || 0, paused: video.paused },
        current, { id: current.id }).catch(function () {});
    }
    function resetMedia(current) {
      cancelNextCountdown(current);
      next.hidden = true;
      skipIntro.hidden = true;
      clearTimeout(current.watchdog);
      clearTimeout(current.resumeTimer);
      clearTimeout(current.renewal);
      clearInterval(current.heartbeat);
      video.pause();
      setPlaying(false);
      video.removeAttribute("src");
      video.load();
      stopSession(current.id);
      if (current.track) {
        current.track.remove();
        URL.revokeObjectURL(current.trackUrl);
      }
      captions.setAttribute("aria-pressed", "false");
      captionsNext.hidden = true;
      audio.hidden = true;
      updateSubtitleChoices(false);
      updateAudio();
      hidePanels();
    }
    function close() {
      if (!state) return;
      var previous = state;
      save(previous, video.ended, true);
      var duration = playbackDuration(previous);
      var position = previous.position || 0;
      var completed = Boolean(previous.completed || previous.completionRecord || video.ended);
      state = null;
      previous.controller.abort();
      resetMedia(previous);
      clearTimeout(hideTimer);
      panel.close();
      if (!previous.custom && previous.started && (position > 0 || completed) && onCloseProgress) {
        onCloseProgress(previous.context, position, duration, completed, previous.completed);
      }
      restoreFocus(previous.returnTo);
    }
    function streamUrl(value) {
      var url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password) throw new Error("Novi did not return a playable stream.");
      return url.href;
    }
    function setStream(current, source, position, paused) {
      clearTimeout(current.resumeTimer);
      skipIntro.hidden = true;
      current.pendingPosition = position;
      current.seekTarget = null;
      current.stayPaused = paused;
      current.streamReady = current.resumeFailed = false;
      video.preload = position > 0 ? "auto" : "metadata";
      video.src = streamUrl(source);
      video.load();
      clearTimeout(current.watchdog);
      current.watchdog = setTimeout(function () {
        if (!active(current)) return;
        if (convertCustom(current)) return;
        current.resumeFailed = true;
        if (!current.custom && current.pendingPosition > 0) fail("resume_unreachable", "error", "Playback could not reach the saved position.", current, { position: Math.round(current.pendingPosition) });
        else fail("playback_timeout", "error", "Playback took too long to start.", current, null);
        clearTimeout(current.resumeTimer);
        show(current.custom ? "Playback is taking too long. Try again." : current.pendingPosition > 0 ? "Could not reach the saved position. Try a new version or Start over." : "Playback is taking too long. Try a new version.");
      }, 25000);
    }
    function renew(current, seconds) {
      clearTimeout(current.renewal);
      if (!(seconds > 0)) return;
      current.renewal = setTimeout(function () {
        if (!active(current) || video.ended) return;
        call("renew", {}, current, { id: current.id }).then(function (data) {
          if (!active(current)) return;
          samplePosition(current);
          setStream(current, data.streamUrl, playbackPosition(current), video.paused);
          renew(current, data.refreshAfterSeconds);
          current.renewFailures = 0;
        }).catch(function () {
          if (!active(current)) return;
          current.renewFailures = (current.renewFailures || 0) + 1;
          if (current.renewFailures === 3) fail("stream_renew_failed", "warning", "The TV could not renew its playback link three times in a row.", current, null);
          renew(current, 30);
        });
      }, Math.max(5, seconds) * 1000);
    }
    function acquire(current, input, report) {
      function poll(data, count) {
        if (data.streamHref) return data.streamHref;
        if (data.state === "incompatible" && data.rejectedSource && input.excludedSources.length < 8 &&
            input.excludedSources.indexOf(data.rejectedSource) < 0) {
          input.excludedSources.push(data.rejectedSource);
          return call("acquire", Object.assign({}, input, { retryReason: "incompatible-file", previousJobId: data.jobId }), current)
            .then(function (result) { return poll(result, count + 1); });
        }
        if (count >= 40 || !data.jobId) throw new Error(data.detail || "No compatible version is ready. Try again.");
        report(data.detail || "Preparing playback...", true);
        return delay(current, 3000).then(function () {
          return call("acquire", null, current, {
            title: input.title, mediaType: input.mediaType, tvdbId: input.tvdbId, year: input.year,
            season: input.season, episode: input.episode, absoluteEpisode: input.absoluteEpisode, episodeName: input.episodeName,
            isAnime: input.isAnime ? "1" : "0", directOnly: "1", preferCompatible: "1",
            deviceId: input.deviceId, jobId: data.jobId, excludedSources: JSON.stringify(input.excludedSources),
          });
        }).then(function (result) { result.jobId = result.jobId || data.jobId; return poll(result, count + 1); });
      }
      return call("acquire", input, current).then(function (data) { return poll(data, 0); });
    }
    function hrefWithContext(path, c) {
      var query = new URLSearchParams({
        tvdbId: String(c.tvdbId), mediaType: c.mediaType, name: c.name,
      });
      [["year", c.year], ["imdbId", c.imdbId], ["imageUrl", c.imageUrl], ["season", c.season],
        ["episode", c.episode], ["episodeName", c.episodeName], ["episodeTvdbId", c.episodeTvdbId],
        ["absoluteEpisode", c.absoluteEpisode], ["isAnime", c.isAnime ? "1" : null]].forEach(function (pair) {
        if (pair[1] != null) query.set(pair[0], String(pair[1]));
      });
      return path + "?" + query.toString();
    }
    function acquisitionInput(c, profile, excluded) {
      return {
        tvdbId: c.tvdbId, mediaType: c.mediaType, title: c.name, year: c.year, imdbId: c.imdbId,
        season: c.season, episode: c.episode, episodeName: c.episodeName, absoluteEpisode: c.absoluteEpisode,
        isAnime: c.isAnime, runtimeMinutes: c.runtimeMinutes, deviceId: profile.id, directOnly: true,
        preferCompatible: true, phase: "acquire", excludedSources: excluded,
        query: (c.name + (c.episode != null ? " S" + ("0" + c.season).slice(-2) + "E" + ("0" + c.episode).slice(-2) : c.year ? " " + c.year : "")).slice(0, 240),
      };
    }
    function findCloudCopy(context, controller, report) {
      var current = { controller: controller }, profile = getDevice();
      return call("register", profile, current).then(function () {
        return acquire(current, acquisitionInput(context, profile, []), report);
      });
    }
    function prepare(current, newVersion) {
      var c = current.context, profile = getDevice();
      var position, pending;
      var input = acquisitionInput(c, profile, current.excluded);
      show("Finding a playable version...", true);
      return call("register", profile, current).then(function () {
        return call("progress", null, current);
      }).then(function (history) {
        current.owner = history.userId;
        pending = pendingProgress[progressKey(current.owner, current.key)];
        var fence = (history.resumeStates || []).find(function (item) { return item.key === current.key; });
        current.generation = fence ? fence.generation : 0;
        var saved = (history.items || []).find(function (item) { return item.key === current.key; });
        if (pending && pending.expectedUserId === current.owner && pending.resumeGeneration === current.generation &&
            (!saved || pending.watchedAt >= saved.watchedAt)) saved = pending;
        if (current.resume && current.resume.owner === current.owner && current.resume.generation === current.generation) {
          position = current.resume.position;
        }
        if (c.startOver && !current.resume) position = 0;
        if (position == null && saved && !saved.completed && (saved.resumeGeneration || 0) === current.generation &&
            Number.isFinite(saved.positionSeconds) && saved.positionSeconds > 0) position = saved.positionSeconds;
        current.resume = { owner: current.owner, generation: current.generation, position: position };
        current.pendingPosition = position;
        if (newVersion) return acquire(current, Object.assign(input, { retryReason: "version-switch", previousJobId: current.torrentId }), show);
        return call("resume", { tvdbId: c.tvdbId, mediaType: c.mediaType, season: c.season, episode: c.episode, deviceId: profile.id }, current)
          .then(function (data) { return data.streamHref || acquire(current, input, show); },
            function () { return acquire(current, Object.assign(input, { retryReason: "resume-unavailable" }), show); });
      }).then(function (href) {
        if (!active(current)) return;
        var match = /^(\/watch\/(\d+)\/(\d+))(?:\?|$)/.exec(href);
        if (!match) throw new Error("This version is unavailable in the TV player.");
        current.sourcePath = match[1];
        current.torrentId = match[2];
        current.fileId = match[3];
        current.href = hrefWithContext(match[1], c);
        return call("resolve", { href: current.href }, current).then(function (resolved) {
          return call("delivery", { deviceId: profile.id, sourceId: resolved.sourceId, delivery: "torbox-direct",
            startPositionSeconds: position || 0, quality: "auto", subtitleStreamIndex: "off" }, null, { id: resolved.canonicalItemId });
        }).then(function (delivery) { begin(current, delivery, position); });
      }).catch(function (error) {
        if (!active(current)) return;
        fail("playback_start_failed", "error", error.message || "Playback could not start.", current, { status: error.status || null, newVersion: Boolean(newVersion) });
        show(error.message || "Playback could not start. Try a new version.");
      });
    }
    function begin(current, delivery, position) {
      if (!active(current)) { stopSession(delivery.playSessionId); return; }
      current.id = delivery.playSessionId;
      current.duration = delivery.durationSeconds;
      current.intro = delivery.episodeMarkers && delivery.episodeMarkers.intro;
      current.introLookup = null;
      setStream(current, delivery.streamUrl, position || 0, false);
      renew(current, delivery.refreshAfterSeconds);
      current.heartbeat = setInterval(function () {
        if (!active(current) || document.hidden || document.webkitHidden) return;
        heartbeat(current);
        save(current, video.ended);
      }, 10000);
      show("Starting playback...", true);
    }
    function prepareCustom(current, position) {
      var profile = getDevice();
      show("Starting playback...", true);
      call("register", profile, current).then(function () {
        return call("resolve", { href: current.href }, current);
      }).then(function (resolved) {
        if (!active(current)) return;
        current.sourceId = resolved.sourceId;
        current.itemId = resolved.canonicalItemId;
        return call("delivery", { deviceId: profile.id, sourceId: resolved.sourceId, delivery: "torbox-direct",
          startPositionSeconds: position, quality: "auto", subtitleStreamIndex: "off" }, null, { id: resolved.canonicalItemId })
          .then(function (delivery) { begin(current, delivery, position); });
      }).catch(function (error) {
        if (!active(current)) return;
        if (error.status !== 404) fail("playback_start_failed", "error", error.message || "Playback could not start.", current, { status: error.status || null });
        show(error.status === 404 ? "This video is no longer saved in AirLock." : error.message || "Playback could not start.");
      });
    }
    /** My Content videos get one retry through TorBox's converted (H.264/AAC) stream when the TV can't decode the file. */
    function convertCustom(current) {
      if (!current || !current.custom || current.converted || !current.itemId || !active(current)) return false;
      current.converted = true;
      fail("converted_stream", "warning", "The TV could not play this file directly, so it switched to TorBox's converted stream.", current, null);
      var profile = getDevice(), position = current.started ? playbackPosition(current) : 0;
      clearTimeout(current.watchdog);
      clearTimeout(current.renewal);
      clearInterval(current.heartbeat);
      stopSession(current.id);
      current.id = null;
      current.started = false;
      show("Preparing a compatible TorBox stream from this same file...", true);
      call("delivery", { deviceId: profile.id, sourceId: current.sourceId, delivery: "torbox-direct", providerStreaming: true,
        startPositionSeconds: position || 0, quality: "auto", subtitleStreamIndex: "off" }, null, { id: current.itemId })
        .then(function (delivery) { begin(current, delivery, position); })
        .catch(function (error) { if (active(current)) show(error.message || "This video could not play in this TV's player."); });
      return true;
    }
    /** "S2 E5 \u00b7 Episode name" for episodes; empty for movies and My Content. */
    function episodeLabel(context) {
      if (context.season == null || context.episode == null) return "";
      return "S" + context.season + " E" + context.episode + (context.episodeName ? " \u00b7 " + context.episodeName : "");
    }
    /** The overlay's top-left heading: the title, with the season and episode underneath. */
    function setHeading(title, episode) {
      var line = byId("player-episode");
      byId("player-title").textContent = title;
      line.textContent = episode;
      line.hidden = !episode;
    }
    function stopCurrent() {
      if (!state) return;
      var previous = state;
      save(previous, video.ended, true);
      state = null;
      previous.controller.abort();
      resetMedia(previous);
    }
    /**
     * Personal videos from My Content: no catalog title, versions or captions. Progress is
     * their own; `startAt` is where to begin and `onProgress` hears each saved place.
     */
    function openCustom(item, returnTo, startAt, onProgress) {
      stopCurrent();
      state = {
        custom: true, context: { name: item.title }, returnTo: returnTo, following: null, controller: new AbortController(),
        sequence: 0, key: "custom:" + item.id, excluded: [], href: item.href, item: item, onProgress: onProgress,
      };
      setHeading(item.title, "");
      next.hidden = true;
      hidePanels();
      replace.hidden = true;
      captions.hidden = true;
      if (!panel.open) panel.showModal();
      updateTimeline();
      toggle.focus();
      prepareCustom(state, startAt > 0 ? startAt : 0);
    }
    function open(context, returnTo, following, newVersion, resume, excluded) {
      stopCurrent();
      state = {
        context: context, returnTo: returnTo, following: following, controller: new AbortController(), sequence: 0,
        key: context.mediaType === "movie" ? "movie:" + context.tvdbId : "series:" + context.tvdbId + ":s" + context.season + ":e" + context.episode,
        excluded: excluded || [],
        resume: resume,
      };
      setHeading(context.name, episodeLabel(context));
      replace.hidden = false;
      captions.hidden = false;
      next.hidden = true;
      hidePanels();
      if (!panel.open) panel.showModal();
      updateTimeline();
      toggle.focus();
      prepare(state, newVersion);
    }

    closeButton.onclick = close;
    panel.addEventListener("cancel", function (event) { event.preventDefault(); close(); });
    panel.addEventListener("pointerdown", function () { cancelNextCountdown(state); });
    panel.onpointermove = reveal;
    // Next Episode takes focus quietly when offered, so it must not bring up the overlay.
    panel.onfocusin = function (event) {
      if (event && event.target === next && controls.classList.contains("controls-hidden")) return;
      reveal();
    };
    toggle.onclick = function () {
      if (!state || !video.src) return;
      if (state.pendingPosition > 0) { tryResume(state); return; }
      if (video.paused) video.play().catch(function () { show("Playback could not start. Try a new version."); });
      else video.pause();
    };
    rewind.onclick = function () { seekBy(-15); };
    forward.onclick = function () { seekBy(15); };
    timeline.oninput = function () { seek(Number(timeline.value)); };
    replace.onclick = function () {
      if (!state) return;
      var excluded = state.excluded.slice();
      if (state.sourcePath && excluded.indexOf(state.sourcePath) < 0) excluded.push(state.sourcePath);
      if (excluded.length > 8) excluded.shift();
      // More than two new versions for one title points at a bad release choice.
      if (excluded.length >= 3) fail("version_retries", "warning", "Try a New Version was used " + excluded.length + " times for one title.", state, { versions: excluded.length });
      samplePosition(state);
      open(state.context, state.returnTo, state.following, true, {
        owner: state.owner, generation: state.generation,
        position: state.started ? playbackPosition(state) : state.pendingPosition,
      }, excluded);
    };
    function cancelNextCountdown(current) {
      if (!current || !current.nextCountdown) return;
      current.nextCountdown = false;
      next.classList.remove("counting-down");
    }
    function playNext(current) {
      if (!current || next.hidden || current.advancing) return;
      cancelNextCountdown(current);
      current.advancing = true;
      current.following(function () { return active(current); }, function () {
        if (active(current)) save(current, video.ended, true);
      });
    }
    function offerNext(current) {
      var episode = current.context.nextEpisode;
      if (!current.following || !episode || !next.hidden) return;
      current.advancing = false;
      next.textContent = "Next Episode: S" + episode.seasonNumber + " E" + episode.episodeNumber;
      next.classList.remove("counting-down");
      next.hidden = false;
      updateIntro();
      // Select the offer so OK plays it, unless the viewer is using other overlay controls.
      var selected = document.activeElement;
      if (!panelOpen() && (video.ended || controls.classList.contains("controls-hidden") || selected === toggle || !panel.contains(selected))) next.focus();
      if (current.context.episodeAutoplay === false || current.nextOffered || document.hidden || document.webkitHidden) return;
      current.nextOffered = true;
      current.nextCountdown = true;
      next.classList.add("counting-down");
    }
    function updateNextOffer() {
      if (!state || !state.started || state.pendingPosition > 0 || video.seeking) return;
      var duration = playbackDuration(state), leadSeconds = 60;
      if (!video.ended && (duration <= 0 || !Number.isFinite(video.currentTime))) return;
      var remaining = video.ended ? 0 : duration - video.currentTime;
      if (remaining > leadSeconds) {
        cancelNextCountdown(state);
        if (document.activeElement === next) toggle.focus();
        next.hidden = true;
        return;
      }
      offerNext(state);
      if (!state.nextCountdown) return;
      next.style.setProperty("--next-fill", Math.max(0, Math.min(100, (leadSeconds - remaining) / leadSeconds * 100)) + "%");
      if (video.ended && !video.error && !document.hidden && !document.webkitHidden) {
        playNext(state);
      }
    }
    next.onclick = function () { playNext(state); };
    function captionQuery(current) {
      var c = current.context;
      return { title: c.name, mediaType: c.mediaType, tvdbId: c.tvdbId, year: c.year, imdbId: c.imdbId, season: c.season,
        episode: c.episode, torrentId: current.torrentId, fileId: current.fileId };
    }
    // Replaces any current subtitle track; remembers which subtitles this file has already shown.
    function attachTrack(current, result) {
      if (current.track) {
        current.track.remove();
        URL.revokeObjectURL(current.trackUrl);
      }
      var track = document.createElement("track");
      current.trackUrl = URL.createObjectURL(new Blob([result.vtt], { type: "text/vtt" }));
      track.kind = "subtitles";
      track.srclang = "en";
      track.label = "English";
      track.src = current.trackUrl;
      current.track = track;
      video.appendChild(track);
      track.track.mode = "showing";
      current.subtitleTried = current.subtitleTried || [];
      if (result.id && current.subtitleTried.indexOf(result.id) < 0) current.subtitleTried.push(result.id);
      updateSubtitleChoices(true);
      captionsNext.hidden = false;
    }
    /**
     * A subtitle that could not be loaded goes to the error log, and Try Another Subtitle
     * stays offered so the viewer can search again (issue #43).
     */
    function captionsFailed(current, error, step) {
      var status = error && error.status || null;
      fail("captions_failed", status === 404 ? "warning" : "error", (error && error.message) || "Subtitles could not be loaded.", current,
        { status: status, step: step, torrentId: current.torrentId || null, fileId: current.fileId || null });
      captionsNext.hidden = false;
    }
    function enableCaptions(current, manual) {
      if (!current.id || current.custom || current.loadingCaptions) return;
      current.loadingCaptions = true;
      if (manual) show("Loading captions...", true);
      call("captions", null, current, captionQuery(current)).then(function (result) {
        if (!active(current)) return;
        attachTrack(current, result);
        if (manual) show("");
      }).catch(function (error) {
        if (!active(current)) return;
        captionsFailed(current, error, manual ? "manual" : "automatic");
        if (manual) show(error && error.status === 404 ? "No English subtitles were found." : "Captions unavailable.");
      }).then(function () { current.loadingCaptions = false; });
    }
    // "Try Another Subtitle": the server picks the next-best subtitle not yet shown for this file.
    captionsNext.onclick = function () {
      var current = state;
      if (!current || !current.id || current.custom || current.loadingCaptions) return;
      current.loadingCaptions = true;
      show(current.track ? "Finding another subtitle..." : "Searching for subtitles...", true);
      var query = captionQuery(current);
      if (current.subtitleTried && current.subtitleTried.length) query.tried = current.subtitleTried.slice(-20).join(",");
      call("captions", {}, current, query).then(function (result) {
        if (!active(current)) return;
        attachTrack(current, result);
        show(result.release ? "Subtitles: " + result.release : "Using another subtitle.");
      }).catch(function (error) {
        if (!active(current)) return;
        captionsFailed(current, error, "another");
        show(error && error.status === 404 ? (current.track ? "No other subtitles found." : "No English subtitles were found.") : "Another subtitle could not be loaded.");
      }).then(function () { current.loadingCaptions = false; });
    };
    function subtitlesShowing() { return Boolean(state && state.track && state.track.track.mode === "showing"); }
    function updateSubtitleChoices(showing) {
      subsOff.setAttribute("aria-checked", String(!showing));
      subsOn.setAttribute("aria-checked", String(showing));
      captions.setAttribute("aria-pressed", String(showing));
      captions.classList.toggle("active", showing);
    }
    function setSubtitles(enabled) {
      var current = state;
      if (!current || !current.id || current.loadingCaptions) return;
      if (current.track) {
        current.track.track.mode = enabled ? "showing" : "disabled";
        updateSubtitleChoices(enabled);
      } else if (enabled) enableCaptions(current, true);
      else updateSubtitleChoices(false);
    }
    subsOff.onclick = function () { setSubtitles(false); };
    subsOn.onclick = function () { setSubtitles(true); };
    function updateAudio() {
      var tracks = video.audioTracks;
      audio.hidden = !tracks || tracks.length < 2;
      audioNote.hidden = !audio.hidden;
      audio.textContent = "Audio";
      if (!audio.hidden) {
        for (var index = 0; index < tracks.length; index++) {
          if (tracks[index].enabled) audio.textContent = "Audio track: " + (tracks[index].label || tracks[index].language || index + 1);
        }
      }
    }
    /** Visible, enabled buttons of an open panel, in remote (top-to-bottom) order. */
    function panelButtons(target) {
      var page = target === menu ? pages[menuPage] : target.querySelector(".player-page");
      var buttons = choices(page).filter(function (button) { return !button.hidden && !button.disabled; });
      return buttons.concat(target.querySelector(".player-panel-close"));
    }
    function showPage(name) {
      menuPage = name;
      Object.keys(pages).forEach(function (key) { pages[key].hidden = key !== name; });
      menuTitle.textContent = pageTitles[name];
      if (name === "info") byId("player-info").textContent = video.videoWidth ? "Resolution " + video.videoWidth + " × " + video.videoHeight : "Waiting for video";
      var checked = name === "main" ? null : pages[name].querySelector('[aria-checked="true"]');
      (checked || panelButtons(menu)[0]).focus();
    }
    function hidePanels() {
      menu.hidden = true;
      mediaPanel.hidden = true;
      settings.setAttribute("aria-expanded", "false");
      captions.setAttribute("aria-expanded", "false");
    }
    /** Opens one panel (or none) and returns focus to the button that opened it. */
    function setPanel(target) {
      var wasOpen = !menu.hidden ? settings : !mediaPanel.hidden ? captions : null;
      hidePanels();
      if (target) {
        target.hidden = false;
        (target === menu ? settings : captions).setAttribute("aria-expanded", "true");
        if (target === menu) showPage("main");
        else { updateSubtitleChoices(subtitlesShowing()); updateAudio(); panelButtons(mediaPanel)[0].focus(); }
      } else if (wasOpen) wasOpen.focus();
      updateIntro();
      reveal();
    }
    function setMenu(open) { setPanel(open ? menu : null); }
    captions.onclick = function () { setPanel(mediaPanel.hidden ? mediaPanel : null); };
    settings.onclick = function () { setPanel(menu.hidden ? menu : null); };
    menuClose.onclick = function () { setPanel(null); };
    mediaClose.onclick = function () { setPanel(null); };
    byId("player-speed-row").onclick = function () { showPage("speed"); };
    byId("player-fit-row").onclick = function () { showPage("fit"); };
    byId("player-info-row").onclick = function () { showPage("info"); };
    function choices(page) { return page && page.querySelectorAll ? Array.prototype.slice.call(page.querySelectorAll("button")) : []; }
    function rateLabel(rate) { return (rate % 1 ? String(rate) : rate.toFixed(1)) + "×"; }
    choices(pages.speed).forEach(function (button) {
      button.onclick = function () {
        playbackRate = Number(button.getAttribute("data-rate")) || 1;
        try { video.playbackRate = playbackRate; } catch { /* Some streams ignore rate changes. */ }
        choices(pages.speed).forEach(function (choice) { choice.setAttribute("aria-checked", String(choice === button)); });
        byId("player-speed-value").textContent = rateLabel(playbackRate);
        showPage("main");
      };
    });
    choices(pages.fit).forEach(function (button) {
      button.onclick = function () {
        fit = button.getAttribute("data-fit") || "contain";
        video.style.objectFit = fit;
        choices(pages.fit).forEach(function (choice) { choice.setAttribute("aria-checked", String(choice === button)); });
        byId("player-fit-value").textContent = button.getAttribute("data-label");
        showPage("main");
      };
    });
    restart.onclick = function () {
      if (state && state.pendingPosition > 0) {
        state.stayPaused = false;
        startStream(state);
        seek(0);
      } else seek(0);
      setMenu(false);
    };
    audio.onclick = function () {
      var tracks = video.audioTracks;
      if (!tracks || tracks.length < 2) return;
      var selected = -1;
      for (var index = 0; index < tracks.length; index++) if (tracks[index].enabled) { selected = index; break; }
      for (index = 0; index < tracks.length; index++) tracks[index].enabled = index === (selected + 1) % tracks.length;
      updateAudio();
    };
    function startStream(current) {
      if (current.streamReady) return;
      current.streamReady = true;
      current.pendingPosition = null;
      clearTimeout(current.watchdog);
      clearTimeout(current.resumeTimer);
      samplePosition(current);
      try { video.playbackRate = playbackRate; } catch { /* Some streams ignore rate changes. */ }
      updateTimeline();
      updateAudio();
      if (current.stayPaused || document.hidden || document.webkitHidden) show("");
      else video.play().catch(function () { if (active(current)) show("Press Play to start."); });
    }
    function tryResume(current) {
      if (!active(current) || current.streamReady || current.resumeFailed || !(current.pendingPosition > 0)) return;
      clearTimeout(current.resumeTimer);
      if (video.readyState >= 2 && Number.isFinite(video.duration) && video.duration > 0 && !video.seeking) {
        var target = Math.min(current.pendingPosition, Math.max(0, video.duration - 1));
        if (Math.abs(video.currentTime - target) <= 0.25) { startStream(current); return; }
        try { video.currentTime = target; } catch { /* Retry after the stream becomes seekable. */ }
      }
      current.resumeTimer = setTimeout(function () { tryResume(current); }, 400);
    }
    video.ondurationchange = updateTimeline;
    video.onloadedmetadata = function () {
      if (!state) return;
      updateTimeline();
      if (state.pendingPosition > 0) tryResume(state);
      else startStream(state);
    };
    video.oncanplay = function () { if (state) tryResume(state); };
    video.ontimeupdate = function () {
      // Some TV engines resume after a stall without firing "playing".
      if (state && notice.textContent === "Buffering..." && !video.paused && !video.seeking && video.readyState >= 3) show("");
      samplePosition(state);
      updateTimeline();
      updateNextOffer();
      if (!state || state.completed || state.completionPending || Date.now() - (state.completionAttempt || 0) < 3000) return;
      var duration = playbackDuration(state);
      if (state.completionRecord || duration > 0 && state.position / duration >= 0.9) save(state, false);
    };
    video.onseeking = function () { cancelNextCountdown(state); };
    video.onseeked = function () {
      if (!state || video.seeking) return;
      if (state.pendingPosition > 0) { tryResume(state); return; }
      state.seekTarget = null;
      samplePosition(state);
      updateTimeline();
      updateNextOffer();
      save(state, video.ended);
    };
    video.onplaying = function () {
      if (!state) return;
      // Sound but no picture: the TV has no decoder for this video track.
      if (state.custom && video.videoWidth === 0 && convertCustom(state)) return;
      if (state.pendingPosition > 0) { video.pause(); tryResume(state); return; }
      if (!state.started) {
        state.started = true;
        call("start", {}, state, { id: state.id }).catch(function () {});
        if (!state.track && captionsEnabled && captionsEnabled()) enableCaptions(state, false);
      }
      setPlaying(true);
      updateNextOffer();
      updateAudio();
      show("");
      updateIntro();
    };
    video.onpause = function () {
      setPlaying(false);
      if (notice.textContent === "Buffering...") show("");
      heartbeat(state);
      save(state, video.ended);
      reveal();
    };
    video.onwaiting = function () { if (state && !video.paused && !video.error) { show("Buffering...", true); updateIntro(); } };
    video.onended = function () {
      if (!state) return;
      updateIntro();
      save(state, true);
      show("Playback finished.");
      updateNextOffer();
    };
    video.onerror = function () {
      if (state && video.getAttribute("src") && convertCustom(state)) return;
      if (state && video.getAttribute("src")) fail("playback_error", "error", "This TV's player could not play the stream.", state, { mediaError: video.error ? video.error.code : null, started: Boolean(state.started) });
      if (state && video.getAttribute("src")) show(state.custom ? "This video could not play in this TV's player." : "This version could not play. Try a new version.");
    };
    function visibilityChanged() {
      if (state && (document.hidden || document.webkitHidden)) {
        cancelNextCountdown(state);
        save(state, video.ended, true);
        video.pause();
      }
    }
    document.addEventListener("visibilitychange", visibilityChanged);
    document.addEventListener("webkitvisibilitychange", visibilityChanged);
    window.addEventListener("pagehide", function (event) {
      if (!state) return;
      cancelNextCountdown(state);
      save(state, video.ended, true);
      video.pause();
      if (!event.persisted) stopSession(state.id);
    });

    function keydown(event) {
      if (!state) return false;
      var code = event.keyCode || event.which, selected = document.activeElement;
      // OK on the offered Next Episode plays it straight away, without showing the overlay.
      if (code === 13 && selected === next && !next.hidden && !panelOpen()) {
        if (!event.repeat) playNext(state);
        if (event.preventDefault) event.preventDefault();
        return true;
      }
      cancelNextCountdown(state);
      var hidden = controls.classList.contains("controls-hidden");
      reveal();
      if (panelOpen() && (isBack(code) || code >= 37 && code <= 40)) {
        var openPanel = !menu.hidden ? menu : mediaPanel;
        // Back (or Left) leaves a settings sub-page first, then closes the panel.
        if ((isBack(code) || code === 37) && openPanel === menu && menuPage !== "main") showPage("main");
        else if (isBack(code)) setPanel(null);
        else if (code === 38 || code === 40) {
          var menuButtons = panelButtons(openPanel);
          var menuIndex = menuButtons.indexOf(selected) + (code === 38 ? -1 : 1);
          menuButtons[Math.max(0, Math.min(menuButtons.length - 1, menuIndex))].focus();
        } else if (code === 39 && openPanel === menu && menuPage === "main" && selected && selected.querySelector && selected.querySelector(".player-chevron")) selected.click();
        event.preventDefault();
      } else if (isBack(code) || code === 413) { close(); event.preventDefault(); }
      else if (code === 13 && selected === skipIntro && !skipIntro.hidden) { skipIntro.click(); event.preventDefault(); }
      else if (code === 415 || code === 19 || code === 179 || code === 10252 || (code === 13 && hidden)) {
        if (code === 415 && video.paused || code === 19 && !video.paused || code === 179 || code === 10252 || code === 13) toggle.click();
        event.preventDefault();
      } else if (code === 412 || code === 417 || (selected === timeline || hidden) && (code === 37 || code === 39)) {
        seekBy(code === 412 || code === 37 ? -15 : 15);
        event.preventDefault();
      } else if (code >= 37 && code <= 40) {
        var groups = [[closeButton], [rewind, toggle, forward], [skipIntro, next], [timeline], [captions, settings, replace]].map(function (group) {
          return group.filter(function (button) { return !button.hidden && !button.disabled; });
        }).filter(function (group) { return group.length; });
        var groupIndex = groups.findIndex(function (group) { return group.indexOf(selected) >= 0; });
        if (groupIndex < 0 || hidden) toggle.focus();
        else {
          var group = groups[groupIndex], index = group.indexOf(selected);
          if (code === 38 || code === 40) {
            var adjacent = groups[groupIndex + (code === 38 ? -1 : 1)];
            if (adjacent) (adjacent === groups[1] ? toggle : adjacent[Math.min(index, adjacent.length - 1)]).focus();
          } else group[Math.max(0, Math.min(group.length - 1, index + (code === 37 ? -1 : 1)))].focus();
        }
        event.preventDefault();
      } else if (code === 13 && event.target !== selected && selected && selected.click) { selected.click(); event.preventDefault(); }
      return true;
    }
    return {
      open: open, openCustom: openCustom, keydown: keydown, findCloudCopy: findCloudCopy, syncProgress: syncProgress,
      hasPendingProgress: function () { return Object.keys(pendingProgress).length > 0; }, whenSaved: whenSaved,
    };
  };
})();
