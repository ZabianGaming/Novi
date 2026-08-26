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
    id: clientDeviceId(), name: `${family} on ${platformName(userAgent)}`, client: "Novi Web", clientVersion: "0.12", platform: platformName(userAgent),
    profile: {
      profileVersion: 2,
      maxStreamingBitRate: connection?.effectiveType === "2g" ? 2_000_000 : 40_000_000,
      maxStaticBitRate: 100_000_000,
      maxWidth: Math.max(1280, Math.min(7680, Math.round(width))), maxHeight: Math.max(720, Math.min(4320, Math.round(height))),
      supportsHdr10: matchMedia("(dynamic-range: high)").matches && media.canPlayType('video/mp4; codecs="hvc1.2.4.L153.B0"') !== "",
      supportsHlg: matchMedia("(dynamic-range: high)").matches,
      supportsDolbyVision: false,
    },
  };
}

function clientFamily(value: string) { if (/Edg\//.test(value)) return "Edge"; if (/Firefox\//.test(value)) return "Firefox"; if (/Chrome\//.test(value)) return "Chrome"; if (/Safari\//.test(value)) return "Safari"; return "Web browser"; }
function platformName(value: string) { if (/iPhone|iPad/.test(value)) return "iOS"; if (/Android/.test(value)) return "Android"; if (/Windows/.test(value)) return "Windows"; if (/Mac OS/.test(value)) return "macOS"; if (/Linux/.test(value)) return "Linux"; return "this device"; }
