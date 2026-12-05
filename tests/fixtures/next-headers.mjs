// Outside a request there are no cookies; test mode supplies its own Supabase client.
export async function cookies() { return { getAll: () => [], get: () => undefined, set() {} }; }
export async function headers() { return new Headers(); }
