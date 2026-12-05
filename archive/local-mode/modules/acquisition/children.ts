/**
 * Roll one acquisition's child assets up into its own state. A season where
 * nine of ten episodes imported is a usable season, so only a total loss is
 * reported as a failure.
 */
export function rollUpChildren(states: string[]) {
  const stored = states.filter((state) => state === "stored").length;
  const failed = states.filter((state) => state === "failed").length;
  const importing = states.length - stored - failed;
  if (importing > 0 || states.length === 0) return { state: "importing" as const, stored, failed, importing };
  return { state: stored > 0 ? "stored" as const : "failed" as const, stored, failed, importing };
}
