import { browserPlaybackCodecs, smoothPlaybackCodecs } from "./watch/codec-capabilities";
import { experiencedPlaybackCodecs } from "./watch/codec-experience";
const STORAGE_KEY = "novi-device-installation-id";

export function clientDeviceId() {
  let value = localStorage.getItem(STORAGE_KEY);
  if (!value || !/^device_[a-f0-9]{32}$/.test(value)) { value = `device_${crypto.randomUUID().replaceAll("-", "")}`; localStorage.setItem(STORAGE_KEY, value); }
  return value;
}

export function measuredWebDevice() {
  const userAgent = navigator.userAgent; const family = clientFamily(userAgent); const media = document.createElement("video"); const connection = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection;
  const width = Math.max(screen.width, screen.height) * (devicePixelRatio || 1); const height = Math.min(screen.width, screen.height) * (devicePixelRatio || 1);
  return {
    id: clientDeviceId(), name: `${family} on ${platformName(userAgent)}`, client: "Novi Web", clientVersion: "0.13", platform: platformName(userAgent),
    profile: {
      profileVersion: 4,
      maxStreamingBitRate: connection?.effectiveType === "2g" ? 2_000_000 : 40_000_000,
      maxStaticBitRate: 100_000_000,
      maxWidth: Math.max(1280, Math.min(7680, Math.round(width))), maxHeight: Math.max(720, Math.min(4320, Math.round(height))),
      supportsHdr10: matchMedia("(dynamic-range: high)").matches && media.canPlayType('video/mp4; codecs="hvc1.2.4.L153.B0"') !== "",
      supportsHlg: matchMedia("(dynamic-range: high)").matches,
      supportsDolbyVision: false,
      directPlayProfiles: [{
        container: ["mp4","m4a","m4b","mp3","aac","flac","ogg","opus","webm"],
        videoCodecs: experiencedPlaybackCodecs(browserPlaybackCodecs([media.canPlayType('video/mp4; codecs="avc1.42E01E"')?"h264":null,(media.canPlayType('video/mp4; codecs="hvc1.1.6.L120.B0"') || media.canPlayType('video/mp4; codecs="hev1.1.6.L120.B0"'))?"hevc":null,media.canPlayType('video/webm; codecs="vp9"')?"vp9":null,media.canPlayType('video/mp4; codecs="av01.0.05M.08"')?"av1":null].filter((value):value is string=>Boolean(value)), userAgent)),
        audioCodecs: [media.canPlayType('audio/mp4; codecs="mp4a.40.2"')?"aac":null,media.canPlayType('audio/mpeg')?"mp3":null,media.canPlayType('audio/flac')?"flac":null,media.canPlayType('audio/ogg; codecs="opus"')?"opus":null].filter((value):value is string=>Boolean(value)),conditions:[],
      }],
    },
  };
}

export async function measuredWebDeviceForPlayback() {
  const device = measuredWebDevice();
  for (const profile of device.profile.directPlayProfiles) profile.videoCodecs = experiencedPlaybackCodecs(await smoothPlaybackCodecs(profile.videoCodecs, navigator.mediaCapabilities));
  return device;
}

function clientFamily(value: string) { if (/Edg\//.test(value)) return "Edge"; if (/Firefox\//.test(value)) return "Firefox"; if (/Chrome\//.test(value)) return "Chrome"; if (/Safari\//.test(value)) return "Safari"; return "Web browser"; }
function platformName(value: string) { if (/iPhone|iPad/.test(value)) return "iOS"; if (/Android/.test(value)) return "Android"; if (/Windows/.test(value)) return "Windows"; if (/Mac OS/.test(value)) return "macOS"; if (/Linux/.test(value)) return "Linux"; return "this device"; }
