// Shared names, defaults and identifiers for system and account preferences.
export const PLAYBACK_QUALITY_PROFILES = [
  {id:"compact",name:"Compact",quality:45,efficientSize:90,gbPerHour:0.6},
  {id:"balanced",name:"Balanced",quality:70,efficientSize:60,gbPerHour:1},
  {id:"cinema",name:"Cinema",quality:95,efficientSize:25,gbPerHour:4},
] as const;
export type PlaybackQualityId = (typeof PLAYBACK_QUALITY_PROFILES)[number]["id"];
export interface PlaybackQualityWeights {quality:number;efficientSize:number}
export function playbackQualityId(value:unknown):PlaybackQualityId|null {
  if (value==="720p") return "compact";
  if (value==="1080p") return "balanced";
  if (value==="2160p") return "cinema";
  return PLAYBACK_QUALITY_PROFILES.find(profile=>profile.id===value)?.id??null;
}
