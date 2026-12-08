/**
 * Novi's server-side data lives in Supabase. This is false only in a process with
 * no Supabase connection, which means tests: a hosted deployment refuses to start
 * without one. Stores treat that as "nothing saved" for reads and fail writes.
 */
export function serverStoreConfigured() {
  return Boolean(process.env.SUPABASE_URL?.trim() && (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)?.trim() && process.env.NOVI_SERVER_ID?.trim());
}

/**
 * Set only by the local curation app. Its searches leave from the owner's own
 * connection, so they use the local indexer configuration and an in-process
 * search cache: the hosted Worker's provider cooldowns do not apply there.
 */
export function localIndexerSearch() {
  return process.env.NOVI_LOCAL_INDEXER_SEARCH === "1";
}
