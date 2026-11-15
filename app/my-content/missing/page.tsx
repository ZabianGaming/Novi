import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { MissingVideosPage } from "../missing-videos";

export const dynamic = "force-dynamic";
export default async function MyContentMissingPage() {
  const user = await getNoviUser(); if (!user) redirect("/login?returnTo=%2Fmy-content%2Fmissing");
  return <MissingVideosPage account={{ id: user.id, displayName: user.displayName, role: user.role, createdAt: "" }} />;
}
