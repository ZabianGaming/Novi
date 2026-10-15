export const PROFILE_UPDATED_EVENT = "novi:profile-updated";
export const PROFILE_UPDATED_STORAGE_KEY = "novi:profile-updated:v1";

export function announceProfileUpdate(userId: string, displayName: string) {
  try {
    const profile = JSON.parse(localStorage.getItem("novi:offline:profile:v2") || "null");
    if (profile?.id === userId) localStorage.setItem("novi:offline:profile:v2", JSON.stringify({ ...profile, name: displayName }));
    localStorage.setItem(PROFILE_UPDATED_STORAGE_KEY, JSON.stringify({ userId, revision: crypto.randomUUID() }));
  } catch { /* A storage restriction must not prevent the current navbar updating. */ }
  window.dispatchEvent(new Event(PROFILE_UPDATED_EVENT));
}
