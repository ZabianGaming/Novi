const TEXT_CODECS = new Set(["subrip", "srt", "webvtt", "ass", "ssa", "mov_text"]);

export function selectSubtitleStream(streams, { languages = ["eng", "en"], preferForced = false, preferHearingImpaired = false } = {}) {
  const wanted = new Set(languages.map(normalizeLanguage));
  return streams.filter((stream) => stream.codec_type === "subtitle").map((stream) => {
    const language = normalizeLanguage(stream.tags?.language || ""); const title = String(stream.tags?.title || "");
    const forced = Boolean(stream.disposition?.forced) || /\bforced\b/i.test(title); const hearingImpaired = Boolean(stream.disposition?.hearing_impaired) || /\b(?:sdh|hearing impaired|cc)\b/i.test(title);
    let score = wanted.has(language) ? 10_000 : language ? -10_000 : 100;
    if (forced === preferForced) score += 1_000; else if (forced) score -= 500;
    if (hearingImpaired === preferHearingImpaired) score += 300; else if (hearingImpaired) score -= 200;
    if (stream.disposition?.default) score += 100;
    if (TEXT_CODECS.has(String(stream.codec_name).toLowerCase())) score += 50;
    return { index: stream.index, codec: stream.codec_name, language: language || null, forced, hearingImpaired, delivery: TEXT_CODECS.has(String(stream.codec_name).toLowerCase()) ? "external" : "burn-in", score };
  }).filter((stream) => stream.score >= 0).sort((left, right) => right.score - left.score || left.index - right.index)[0] || null;
}

function normalizeLanguage(value) { const language = String(value).toLowerCase(); return language === "english" || language === "en" ? "eng" : language; }
