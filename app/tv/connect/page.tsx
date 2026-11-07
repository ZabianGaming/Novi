import { getNoviUser } from "@/modules/accounts/supabase-server";
import { ConnectTv } from "./screen";

export const dynamic = "force-dynamic";
export default async function ConnectTvPage() {
  const user = await getNoviUser();
  return <ConnectTv enabled={process.env.NOVI_TV_PAIRING_ENABLED === "true"} user={user && { id: user.id, displayName: user.displayName, email: user.email }} />;
}
