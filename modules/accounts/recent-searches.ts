import { checked, clientFor } from "./personal-data-cloud";

export async function listRecentSearches(userId: string): Promise<string[]> {
  const client = await clientFor(userId);
  const rows = checked(await client.from("novi_recent_searches").select("query").eq("user_id", userId).order("searched_at", { ascending: false }).order("query_key").limit(8));
  return (rows || []).map(row => row.query);
}

export async function updateRecentSearch(userId: string, query: string, remove: boolean): Promise<string[]> {
  const client = await clientFor(userId);
  return checked(await client.rpc("novi_update_recent_search", { p_query: query, p_remove: remove })) as string[];
}
