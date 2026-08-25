import { parse } from "node-html-parser";

export interface AudiobookBaySearchRow { title: string; href: string; format: string | null; bitrate: string | null; size: number | null; publishedAt: string | null }

export function parseAudiobookBaySearch(html: string): AudiobookBaySearchRow[] {
  const root = parse(html);
  return root.querySelectorAll(".post").flatMap((post): AudiobookBaySearchRow[] => {
    const anchor = post.querySelector(".postTitle a[href*='/abss/']");
    const title = anchor?.text.trim() || ""; const href = anchor?.getAttribute("href") || "";
    const text = post.text.replace(/\s+/g, " ").trim(); const info = post.querySelector(".postInfo")?.text.replace(/\s+/g, " ") || "";
    if (!title || !href || !/Language:\s*English(?:\s|Keywords:|$)/i.test(info)) return [];
    const format = text.match(/Format:\s*([A-Z0-9]+)/i)?.[1]?.toUpperCase() || null;
    const bitrate = text.match(/Bitrate:\s*([^/]+?)(?=File Size:|$)/i)?.[1]?.trim() || null;
    const sizeMatch = text.match(/File Size:\s*([\d.]+)\s*(MBs?|GBs?)/i);
    const size = sizeMatch ? Number(sizeMatch[1]) * (sizeMatch[2].toUpperCase().startsWith("G") ? 1024 ** 3 : 1024 ** 2) : null;
    const posted = text.match(/Posted:\s*(\d{1,2}\s+[A-Z][a-z]{2}\s+\d{4})/i)?.[1] || null;
    return [{ title, href: new URL(href, "https://audiobookbay.lu/").toString(), format, bitrate, size, publishedAt: posted && Number.isFinite(Date.parse(posted)) ? new Date(posted).toISOString() : null }];
  });
}

export function parseAudiobookBayDetail(html: string) {
  const text = parse(html).text.replace(/\s+/g, " ");
  const infoHash = text.match(/Info Hash:\s*([a-f0-9]{40})(?=[^a-f0-9]|$)/i)?.[1]?.toLowerCase();
  return infoHash ? { infoHash, unabridged: /Unabridged/i.test(text) } : null;
}
