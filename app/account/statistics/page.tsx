import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { WatchStatisticsView } from "./watch-statistics-view";
export const dynamic = "force-dynamic";
export default async function WatchStatisticsPage() {
  const user = await getNoviUser();
  if (!user) redirect("/login?returnTo=%2Faccount%2Fstatistics");
  return <WatchStatisticsView account={{ id: user.id, displayName: user.displayName, role: user.role, createdAt: "" }} />;
}
