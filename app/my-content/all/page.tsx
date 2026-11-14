import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { AllContent } from "../all-content";

export const dynamic = "force-dynamic";
export default async function AllContentPage() {
  const user = await getNoviUser(); if (!user) redirect("/login?returnTo=%2Fmy-content%2Fall");
  return <AllContent account={{ id: user.id, displayName: user.displayName, role: user.role, createdAt: "" }} />;
}
