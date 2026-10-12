import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { DownloadsView } from "./downloads-view";
export const dynamic = "force-dynamic";
export default async function DownloadsPage() {
  const user = await getNoviUser(); if (!user) redirect("/login?returnTo=%2Fdownloads");
  return <DownloadsView key={user.id} account={{ id: user.id, displayName: user.displayName, role: user.role, createdAt: "" }} />;
}
