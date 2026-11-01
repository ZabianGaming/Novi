import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { TvShell } from "../interface-shell";
import { TvDesignPreview } from "./preview";

export const dynamic = "force-dynamic";
export default async function TvDesignPage() {
  if (!await getNoviUser()) redirect("/login?returnTo=%2Ftv%2Fdesign");
  return <TvShell active="home"><TvDesignPreview /></TvShell>;
}
