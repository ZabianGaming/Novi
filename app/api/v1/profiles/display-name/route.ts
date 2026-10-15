import { createSupabaseServerClient, getNoviUser } from "@/modules/accounts/supabase-server";

export async function PUT(request: Request) {
  const client = await createSupabaseServerClient();
  const user = client && await getNoviUser(client);
  if (!client || !user) return reply({ detail: "Sign in to update your display name." }, 401);
  let value: unknown;
  try { value = await request.json(); } catch { return reply({ detail: "A display name is required." }, 400); }
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  if (input.expectedUserId !== undefined && input.expectedUserId !== user.id) return reply({ detail: "Your account changed. Reload My Profile before saving." }, 409);
  const name = typeof input.displayName === "string" ? input.displayName.trim() : "";
  if (!name || name.length > 60 || /[\p{Cc}]/u.test(name)) return reply({ detail: "Enter a display name of 1–60 characters without control characters." }, 400);
  try {
    const saved = await client.auth.updateUser({ data: { display_name: name } });
    if (saved.error) return reply({ detail: "Your display name could not be saved. Try again." }, 503);
    const refreshed = await client.auth.refreshSession();
    if (refreshed.error) return reply({ detail: "Your name was saved. Sign in again to update the name shown in Novi." }, 503);
    return reply({ userId: user.id, displayName: name });
  } catch { return reply({ detail: "Your display name could not be updated. Try again shortly." }, 503); }
}
function reply(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "cache-control": "private, no-store" } });
}
