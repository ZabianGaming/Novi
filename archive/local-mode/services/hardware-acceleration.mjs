const BACKENDS = {
  nvenc: { hardware: "cuda", h264: "h264_nvenc", hevc: "hevc_nvenc" }, qsv: { hardware: "qsv", h264: "h264_qsv", hevc: "hevc_qsv" },
  vaapi: { hardware: "vaapi", h264: "h264_vaapi", hevc: "hevc_vaapi" }, videotoolbox: { hardware: "videotoolbox", h264: "h264_videotoolbox", hevc: "hevc_videotoolbox" },
  amf: { hardware: "amf", h264: "h264_amf", hevc: "hevc_amf" },
};

export function selectHardwareBackend(capabilities, preference = "auto", codec = "h264", needsToneMapping = false) {
  const candidates = preference === "auto" ? ["nvenc", "qsv", "vaapi", "videotoolbox", "amf"] : [preference];
  for (const key of candidates) { const backend = BACKENDS[key]; if (!backend || !capabilities.hardware.includes(backend.hardware) || !capabilities.encoders.includes(backend[codec])) continue; if (needsToneMapping && !capabilities.toneMapping.length) continue; return { key, encoder: backend[codec], toneMapping: needsToneMapping ? capabilities.toneMapping[0] : null }; }
  return { key: "software", encoder: codec === "hevc" ? "libx265" : "libx264", toneMapping: needsToneMapping && capabilities.toneMapping.includes("tonemap") ? "tonemap" : null };
}
