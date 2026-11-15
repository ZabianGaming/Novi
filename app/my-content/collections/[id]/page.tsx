import { notFound, redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { CollectionPage } from "../../collection-page";

export const dynamic = "force-dynamic";
export default async function MyContentCollectionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const user = await getNoviUser(); if (!user) redirect(`/login?returnTo=${encodeURIComponent(`/my-content/collections/${id}`)}`);
  return <CollectionPage id={id} account={{ id: user.id, displayName: user.displayName, role: user.role, createdAt: "" }} />;
}
