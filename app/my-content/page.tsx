import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { MyContentLibrary } from "./my-content-library";

export const dynamic = "force-dynamic";
export default async function MyContentPage() {
  const user = await getNoviUser(); if (!user) redirect("/login?returnTo=%2Fmy-content");
  return <MyContentLibrary account={{ id: user.id, displayName: user.displayName, role: user.role, createdAt: "" }} />;
}
