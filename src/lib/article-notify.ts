import { kvSetJSON } from "./kv";
import type { InlineButton } from "./telegram";

/**
 * Shared Telegram draft-message builder for the Article Writer (used by the cron
 * and the /article command). Persists the preview token (ap:<token>) and the
 * cover-image candidate pool (acand:<id>), and returns the message + buttons —
 * including "Ganti gambar sampul" so the owner can swap the cover before publishing.
 */

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || "https://tangselkids.com").replace(/\/$/, "");

export type DraftRef = { id: string; slug: string; title: string; coverCandidates?: string[] };

function rnd(): string { return Math.random().toString(36).slice(2, 12); }

export async function buildArticleDraftMessage(
  draft: DraftRef,
): Promise<{ text: string; buttons: InlineButton[][]; previewUrl: string }> {
  const token = rnd();
  await kvSetJSON(`ap:${token}`, { id: draft.id, slug: draft.slug });
  if (draft.coverCandidates?.length) await kvSetJSON(`acand:${draft.id}`, draft.coverCandidates.slice(0, 8));

  const previewUrl = `${SITE}/berita/${draft.slug}?preview=${token}`;
  const text = `📰 <b>Draf artikel baru</b>\n<b>${draft.title}</b>\n\n👀 Pratinjau di halaman asli:`;
  const buttons: InlineButton[][] = [
    [{ text: "👀 Buka pratinjau", url: previewUrl }],
    [{ text: "🖼️ Ganti gambar sampul", callback_data: `aimg:${draft.id}` }],
    [{ text: "✅ Terbitkan", callback_data: `apub:${draft.id}` }, { text: "🗑️ Buang", callback_data: `adel:${draft.id}` }],
  ];
  return { text, buttons, previewUrl };
}
