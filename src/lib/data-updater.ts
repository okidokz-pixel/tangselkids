import Anthropic from "@anthropic-ai/sdk";
import { supabaseAdmin } from "./supabase-admin";

/**
 * Data Updater — turn a screenshot (sent via Telegram) into a proposed edit for a
 * school listing. Vision OCR via Claude (Haiku, cheap), then match the school and
 * build a preview patch + a DB patch. Follows the fee standard (Biaya Awal etc.).
 */

const VISION_MODEL = "claude-haiku-4-5";

export type Proposal = {
  kind: "fees" | "contact" | "address" | "curriculum" | "photo" | "unknown";
  schoolNameGuess: string | null;
  summary: string;
  // field payloads (only the relevant one is set)
  fees?: Record<string, unknown> | null;
  tahun?: string | null;
  contact?: { phone?: string; whatsapp?: string; email?: string; website?: string; instagram?: string } | null;
  address?: string | null;
  curriculum?: string | null;
  photoUrl?: string | null; // set once the photo is uploaded to Storage (kind === "photo")
  summaryFees?: SummaryFees | null; // numeric chips derived from a fee sheet (kind === "fees")
  level?: Level | null; // schooling level read from the image, to disambiguate per-level listings
};

export type SummaryFees = {
  uangPangkalMin: number | null; uangPangkalMax: number | null;
  priceMin: number | null; priceMax: number | null;
  annualFeeMin: number | null; annualFeeMax: number | null;
};

/** Coerce a model value ("Rp 1.500.000" | 1500000 | null) to an integer or null. */
function toRupiah(v: unknown): number | null {
  if (typeof v === "number") return isFinite(v) ? Math.round(v) : null;
  if (typeof v === "string") { const d = v.replace(/[^0-9]/g, ""); return d ? parseInt(d, 10) : null; }
  return null;
}

const SYSTEM = `You read Indonesian school fee sheets / info screenshots and extract structured data for a Tangerang Selatan school directory. Reply with ONLY one JSON object, no prose.

Detect the "kind":
- "fees" — a fee/biaya sheet. Extract "fees" (our format below) and "tahun" (e.g. "2027/2028" if shown).
- "contact" — phone/WhatsApp/email/website/IG. Extract "contact".
- "address" — a street address. Extract "address" (full string).
- "curriculum" — curriculum/kurikulum info. Extract "curriculum" (short string).
- "photo" — a building/campus/activity photo (not a document). No data to extract.
- "unknown" — can't tell.

Always include "school_name": read the school's name from the image — check the header/title, logo, letterhead, watermark, footer, and any "Nama Sekolah" field. Copy it EXACTLY as printed, including the level if shown (TK/SD/SMP/SMA). If a sender hint is given, trust it over a faint/ambiguous reading. Only use null if there is genuinely no name anywhere in the image — never guess a name.
Also include "summary" (one short Indonesian line describing what this updates).
Also include "level": the schooling level this image is about — one of "preschool","tk","sd","smp","sma","smk" — inferred from the sheet title, the fee rows ("Biaya SD"), grade ranges (kelas 1-6 → sd), or "Preschool/KB/Playgroup" (→ preschool). Use null if not indicated. This disambiguates schools that have a separate listing per level.

Fees format ("fees"): { intro?, estimasi(bool), rows:[{label, amount, note?, section, group?}], rowsNote?, catatan? }
- amount is FREE TEXT exactly as printed (keep "Rp", dots, ranges with "–", "/ bulan").
- section is ONE of: "Biaya Awal" (one-time: pendaftaran, uang pangkal/enrollment, formulir, deposit, seragam), "Biaya Bulanan (SPP)" (monthly tuition), "Biaya per Term" (per-term tuition), "Biaya per Tahun" (annual: buku, materi, kegiatan), "Biaya Lain" (misc).
- group (optional): when several rows are the same fee split by a variant (per entry grade, Internal/External), put the COMMON part in group and the VARIANT in label.
- estimasi=true ONLY if the sheet says it's an estimate; else false.
- Do NOT include bank account numbers or the standard disclaimer in catatan.
- Keep each amount short.

For kind "fees" ALSO include "summary_fees" — integer Rupiah (digits only, no "Rp"/dots), or null, read from the SAME sheet. These drive the summary price chips on listing cards:
- uang_pangkal_min / uang_pangkal_max — the ONE-TIME uang pangkal / uang gedung / enrollment fee. Single value → set both equal.
- price_min / price_max — the MONTHLY tuition (SPP / biaya bulanan). Single value → set both equal.
- annual_fee_min / annual_fee_max — the per-YEAR fee (buku + materi + kegiatan tahunan) only if clearly annual; else null.
Rules: digits only ("Rp 1.500.000" → 1500000). A range "A – B" → min=A, max=B. If a fee type is NOT shown on the sheet, use null for BOTH its min and max — never guess.

JSON shape: {"school_name": "...", "kind": "...", "summary": "...", "fees": {...}|null, "tahun": "..."|null, "contact": {...}|null, "address": "..."|null, "curriculum": "..."|null, "summary_fees": {"uang_pangkal_min": 0|null, "uang_pangkal_max": 0|null, "price_min": 0|null, "price_max": 0|null, "annual_fee_min": 0|null, "annual_fee_max": 0|null}|null}`;

export async function analyzeImage(base64: string, mime: string, caption?: string): Promise<Proposal | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  // Fail fast instead of the SDK's default 2 retries with backoff (which can run for
  // minutes on an API overload and silently blow past the serverless time limit).
  const client = new Anthropic({ maxRetries: 1, timeout: 40000 });
  try {
    const msg = await client.messages.create({
      model: VISION_MODEL,
      max_tokens: 2000,
      system: SYSTEM,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mime as "image/jpeg", data: base64 } },
          { type: "text", text: `Extract the data as JSON.${caption ? ` Hint from sender: "${caption}".` : ""}` },
        ],
      }],
    });
    const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const j = JSON.parse(m[0]);
    return {
      kind: ["fees", "contact", "address", "curriculum", "photo"].includes(j.kind) ? j.kind : "unknown",
      schoolNameGuess: j.school_name ?? null,
      summary: j.summary ?? "Perubahan data",
      fees: j.fees ?? null,
      tahun: j.tahun ?? null,
      contact: j.contact ?? null,
      address: j.address ?? null,
      curriculum: j.curriculum ?? null,
      summaryFees: j.summary_fees ? {
        uangPangkalMin: toRupiah(j.summary_fees.uang_pangkal_min),
        uangPangkalMax: toRupiah(j.summary_fees.uang_pangkal_max),
        priceMin: toRupiah(j.summary_fees.price_min),
        priceMax: toRupiah(j.summary_fees.price_max),
        annualFeeMin: toRupiah(j.summary_fees.annual_fee_min),
        annualFeeMax: toRupiah(j.summary_fees.annual_fee_max),
      } : null,
      level: normalizeLevel(j.level),
    };
  } catch (e) {
    console.error("[data-updater] vision failed:", e);
    return null;
  }
}

export type SchoolMatch = { slug: string; name: string; score: number };

// Words too generic to identify a school on their own — ignored when scoring/filtering
// so "Sekolah Islam Al Kautsar" isn't matched to every "Sekolah".
const STOPWORDS = new Set([
  "sekolah", "school", "islam", "islamic", "national", "nasional", "international", "internasional",
  "the", "and", "dan", "kb", "tk", "tkit", "sd", "sdit", "smp", "smpit", "sma", "smait", "smk",
  "preschool", "kindergarten", "daycare", "kelompok", "bermain", "paud", "play", "group",
  "montessori", "christian", "kristen", "katolik", "global", "terpadu", "plus", "indonesia",
]);

// Schooling levels. A school often has one listing per level (…(SD), …(TK)…),
// so a level read from the caption OR the screenshot breaks the tie between them.
export type Level = "preschool" | "tk" | "sd" | "smp" | "sma" | "smk";

/** Canonicalize a free-text level token (from a name's "(…)" or a hint) to a Level. */
export function normalizeLevel(raw: string | null | undefined): Level | null {
  const r = (raw || "").toLowerCase().trim();
  if (!r) return null;
  if (/(^|[^a-z])(preschool|pre-school|playgroup|play group|nursery|kelompok bermain)([^a-z]|$)/.test(r) || r === "kb") return "preschool";
  if (r === "tk" || r === "tkit" || /kindergarten|taman kanak/.test(r)) return "tk";
  if (r === "sd" || r === "sdit" || /elementary|primary/.test(r)) return "sd";
  if (r === "smp" || r === "smpit" || /junior high|middle school/.test(r)) return "smp";
  if (r === "sma" || r === "smait" || /senior high|high school/.test(r)) return "sma";
  if (r === "smk" || /vocational/.test(r)) return "smk";
  return null;
}

/** Detect a level mentioned anywhere in free text (caption / OCR name). */
export function detectLevel(text: string): Level | null {
  const t = " " + text.toLowerCase().replace(/[()]/g, " ") + " ";
  if (/\b(preschool|pre-school|playgroup|play group|nursery)\b|\bkb\b|kelompok bermain/.test(t)) return "preschool";
  if (/\btk\b|\btkit\b|kindergarten|taman kanak/.test(t)) return "tk";
  if (/\bsd\b|\bsdit\b|\belementary\b|\bprimary\b/.test(t)) return "sd";
  if (/\bsmp\b|\bsmpit\b|junior high|middle school/.test(t)) return "smp";
  if (/\bsma\b|\bsmait\b|senior high|high school/.test(t)) return "sma";
  if (/\bsmk\b|vocational/.test(t)) return "smk";
  return null;
}

/** The level in a listing name's trailing "(…)", e.g. "… (SD)" → "sd". */
function nameLevel(nameLower: string): Level | null {
  const m = nameLower.match(/\(([^)]+)\)\s*$/);
  return m ? normalizeLevel(m[1]) : null;
}

/**
 * Find the best school match. `nameParts` are name hints (OCR-read name + caption);
 * they are combined for recall. `levelHint` (read from the screenshot) plus any level
 * found in the hints breaks ties between a school's per-level listings.
 * CRUCIAL: empty / all-stopword hints return [] — it must NEVER match every row.
 */
export async function matchSchools(
  nameParts: Array<string | null | undefined>, levelHint?: Level | null, limit = 5,
): Promise<SchoolMatch[]> {
  const parts = nameParts.map((s) => (s || "").trim()).filter(Boolean);
  const combined = parts.join(" ");
  if (!combined) return [];
  const allWords = combined.toLowerCase().split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9]/g, "")).filter((w) => w.length >= 3);
  const sig = allWords.filter((w) => !STOPWORDS.has(w));
  const searchWords = Array.from(new Set(sig.length ? sig : allWords)).slice(0, 6);
  if (searchWords.length === 0) return []; // nothing specific to search on → ask the user

  const level = levelHint ?? detectLevel(combined);
  try {
    const ors = searchWords.flatMap((w) => [`name.ilike.*${w}*`, `search_aliases.ilike.*${w}*`]).join(",");
    const { data } = await supabaseAdmin
      .from("schools").select("slug,name,search_aliases")
      .or(ors)
      .limit(80);
    const rows = (data ?? []) as { slug: string; name: string; search_aliases?: unknown }[];
    const scored = rows
      .map((r) => {
        const nameScore = brandScore(r.name, r.search_aliases, parts, searchWords);
        const levelMatch = level && nameLevel(r.name.toLowerCase()) === level ? 1 : 0;
        // Name DOMINATES; level is only a tiebreaker between the same brand's per-level
        // listings. It must never lift a weak name-match above a strong one.
        return { slug: r.slug, name: r.name, nameScore, score: nameScore * 10 + levelMatch };
      })
      .filter((r) => r.nameScore > 0);
    if (scored.length === 0) return [];
    // Keep only the strongest brand matches (within one word of the best), dropping
    // unrelated rows that merely shared a generic word (a city, "college", a level).
    const topName = Math.max(...scored.map((r) => r.nameScore));
    return scored
      .filter((r) => r.nameScore >= topName - 2)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ slug, name, score }) => ({ slug, name, score }));
  } catch (e) {
    console.error("[data-updater] match failed:", e);
    return [];
  }
}

/** Brand/name-only relevance: significant-word hits + a full-hint substring bonus. */
function brandScore(name: string, aliases: unknown, parts: string[], words: string[]): number {
  const nl = name.toLowerCase();
  const hay = nl + " " + String(aliases ?? "").toLowerCase();
  let s = 0;
  for (const w of words) if (hay.includes(w)) s += 2;                 // each significant word hit
  for (const p of parts) {                                           // a full hint is a substring → strong
    const pl = p.toLowerCase().replace(/[(),*.]/g, " ").trim();
    if (pl.length >= 4 && nl.includes(pl)) { s += 6; break; }
  }
  return s;
}

// ── Photo updates ────────────────────────────────────────────────────────────
const PHOTO_BUCKET = "school-uploads"; // public bucket for owner-submitted photos
const PHOTO_COLUMNS = ["photo_1", "photo_2", "photo_3", "photo_4", "photo_5",
                       "photo_6", "photo_7", "photo_8", "photo_9", "photo_10"];

/** Upload an image (base64) to the public photo bucket. Returns its public URL. */
export async function uploadSchoolPhoto(base64: string, mime: string): Promise<string | null> {
  try {
    const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
    const buffer = Buffer.from(base64, "base64");
    const path = `bot/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabaseAdmin.storage.from(PHOTO_BUCKET).upload(path, buffer, {
      contentType: mime, upsert: false,
    });
    if (error) { console.error("[data-updater] photo upload failed:", error.message); return null; }
    const { data } = supabaseAdmin.storage.from(PHOTO_BUCKET).getPublicUrl(path);
    return data.publicUrl || null;
  } catch (e) { console.error("[data-updater] photo upload error:", e); return null; }
}

/** Find the first empty photo_N column for a school + its existing photo URLs (in order). */
export async function nextPhotoSlot(slug: string): Promise<{ column: string; existing: string[] } | null> {
  try {
    const { data } = await supabaseAdmin
      .from("schools").select(PHOTO_COLUMNS.join(",")).eq("slug", slug).maybeSingle();
    if (!data) return null;
    const row = data as unknown as Record<string, string | null>;
    const existing: string[] = [];
    let column: string | null = null;
    for (const col of PHOTO_COLUMNS) {
      const v = row[col];
      if (v && String(v).trim()) existing.push(String(v));
      else if (!column) column = col;
    }
    if (!column) return null; // all 10 slots full
    return { column, existing };
  } catch (e) { console.error("[data-updater] slot lookup failed:", e); return null; }
}

/** Build the preview patch (camelCase Place fields) + DB patch (snake_case columns). */
export function buildPatches(p: Proposal): { placePatch: Record<string, unknown>; dbPatch: Record<string, unknown> } {
  const placePatch: Record<string, unknown> = {};
  const dbPatch: Record<string, unknown> = {};
  if (p.kind === "fees" && p.fees) {
    placePatch.feeDetails = p.fees;
    dbPatch.fee_details = p.fees;
    if (p.tahun) { placePatch.tahunBiaya = p.tahun; dbPatch.tahun_biaya = p.tahun; }
    // Keep the summary price chips in sync — only overwrite values the sheet actually showed.
    if (p.summaryFees) {
      const sf = p.summaryFees;
      const fields: [keyof SummaryFees, string][] = [
        ["uangPangkalMin", "uang_pangkal_min"], ["uangPangkalMax", "uang_pangkal_max"],
        ["priceMin", "price_min"], ["priceMax", "price_max"],
        ["annualFeeMin", "annual_fee_min"], ["annualFeeMax", "annual_fee_max"],
      ];
      for (const [camel, col] of fields) {
        const v = sf[camel];
        if (typeof v === "number") { dbPatch[col] = v; placePatch[camel] = v; }
      }
    }
  } else if (p.kind === "contact" && p.contact) {
    const c = p.contact;
    for (const [k, col] of [["phone", "phone"], ["whatsapp", "whatsapp"], ["email", "email"], ["website", "website"], ["instagram", "instagram"]] as const) {
      if (c[k]) { placePatch[k] = c[k]; dbPatch[col] = c[k]; }
    }
  } else if (p.kind === "address" && p.address) {
    placePatch.address = p.address; dbPatch.address = p.address;
  } else if (p.kind === "curriculum" && p.curriculum) {
    placePatch.curriculum = p.curriculum; dbPatch.curriculum = p.curriculum;
  }
  return { placePatch, dbPatch };
}
