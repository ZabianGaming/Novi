import type { CollectionItemRef } from "@/modules/my-content/collections";

async function request<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
  if (response.status === 204) return undefined as T;
  const value = await response.json().catch(() => null) as (T & { detail?: string }) | null;
  if (!response.ok || !value) throw new Error(value?.detail || "The collection could not be updated.");
  return value;
}

const base = "/api/v1/my-content/collections";
export const createCollectionRequest = (name: string, description: string) => request(base, { method: "POST", body: JSON.stringify({ name, description }) });
export const saveCollectionRequest = (id: string, input: { name: string; description: string; items: CollectionItemRef[] }) => request(`${base}/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) });
export const deleteCollectionRequest = (id: string) => request(`${base}/${encodeURIComponent(id)}`, { method: "DELETE" });
export const moveCollectionRequest = (id: string, direction: "up" | "down") => request(`${base}/${encodeURIComponent(id)}/move`, { method: "POST", body: JSON.stringify({ direction }) });
export const uploadArtworkRequest = (id: string, kind: "poster" | "wallpaper", image: Blob) => request<{ version: number }>(`${base}/${encodeURIComponent(id)}/images/${kind}`, { method: "PUT", body: image, headers: { "content-type": image.type } });
export const removeArtworkRequest = (id: string, kind: "poster" | "wallpaper") => request(`${base}/${encodeURIComponent(id)}/images/${kind}`, { method: "DELETE" });
