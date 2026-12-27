import { redirect } from "next/navigation";

/** Accounts are created only from an invitation link (`/join/setup`). This keeps old bookmarks working. */
export default function JoinPage() { redirect("/login"); }
