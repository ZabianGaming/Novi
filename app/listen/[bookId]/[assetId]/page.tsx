import { notFound } from "next/navigation";
import { OpenLibraryClient } from "@/modules/audiobooks/metadata";
import { listBookAssets } from "@/modules/audiobooks/store";
import { AudiobookPlayer } from "../../audiobook-player";

export const dynamic = "force-dynamic";
export default async function ListenPage({ params }: { params: Promise<{ bookId: string; assetId: string }> }) { const { bookId,assetId }=await params;if(!/^OL\d+W$/i.test(bookId)||!/^[a-f0-9-]{36}$/i.test(assetId))notFound();let book;try{book=await new OpenLibraryClient().book(bookId)}catch{notFound()}const assets=await listBookAssets(book.id,book.title);if(!assets.some(asset=>asset.id===assetId&&asset.state==="stored"))notFound();return <AudiobookPlayer book={book} assets={assets} initialAssetId={assetId}/> }
