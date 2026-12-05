"use client";
import { useState, useEffect, useRef } from "react";

function track(event: string, params?: Record<string, unknown>) {
  if (typeof window !== "undefined") (window as unknown as { gtag?: (...a: unknown[]) => void }).gtag?.("event", event, params);
}
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useLang } from "@/context/LanguageContext";
import { LangToggle } from "@/components/LangToggle";
import { BottomNav } from "@/components/BottomNav";
import { AreaCoverageButton } from "@/components/AreaCoverageButton";
import { useLoginSheet } from "@/context/LoginSheetContext";
import { useRegisterSheet } from "@/context/RegisterSheetContext";
import { ActionButton } from "@/components/ActionButton";
import { getAreaGroup } from "@/lib/mockData";
import { fetchCategoryCounts, fetchPlacesByCategory, fetchAllPlaces, fetchPrimaryCountsFast, getCachedCategory, getCachedCounts, searchAllPlaces } from "@/lib/db";
import type { Place } from "@/lib/mockData";
import { articles, localizeArticle } from "@/lib/articles";
import { OptimizedImage } from "@/components/OptimizedImage";
import { fetchPublishedArticles, type DbArticle } from "@/lib/articles-db";

// ─── Types ────────────────────────────────────────────────────────────────────
type AreaKey     = "Bintaro" | "BSD" | "Tangerang" | "Semua";
type CategoryKey = "sekolah" | "kursus";

// ─── Typewriter words per language ───────────────────────────────────────────
// Full natural-language example queries — the typewriter cycles these to show
// people they can search in plain language (not just a school name).
const TYPE_WORDS: Record<"id" | "en", string[]> = {
  id: [
    "SD kurikulum IB di BSD",
    "TK di Pamulang di bawah 1 juta",
    "daycare ber-CCTV di Serpong",
    "playground indoor di Bintaro",
    "les gimnastik bilingual",
    "klinik terapi wicara di BSD",
    "kolam renang tiket di bawah 50rb",
  ],
  en: [
    "IB curriculum SD in BSD",
    "TK in Pamulang under 1 million",
    "daycare with CCTV in Serpong",
    "indoor playground in Bintaro",
    "bilingual gymnastics class",
    "speech-therapy clinic in BSD",
    "swimming pool ticket under 50k",
  ],
};

// Tappable example chips under the search bar (one-tap smart-search demos).
const EXAMPLE_CHIPS: Record<"id" | "en", string[]> = {
  id: ["SD di Ciputat dengan SPP di bawah 3jt"],
  en: ["SD in Ciputat with SPP under 3M"],
};

// ─── Age-band data (bilingual) ────────────────────────────────────────────────
// key = Grade value used by the schools page filter (grade= URL param)
const SCHOOL_LEVELS_DATA: Record<"id" | "en", { key: string; label: string; sub: string; dot: string }[]> = {
  id: [
    { key: "Preschool", label: "Preschool", sub: "2–4 thn",   dot: "#f59e0b" },
    { key: "TK",        label: "TK",        sub: "4–6 thn",   dot: "#ef6f6c" },
    { key: "SD",        label: "SD",        sub: "6–12 thn",  dot: "#1f9b6a" },
    { key: "SMP",       label: "SMP",       sub: "12–15 thn", dot: "#3a64ee" },
    { key: "SMA",       label: "SMA",       sub: "15–18 thn", dot: "#9c5a7a" },
    { key: "SMK",       label: "SMK",       sub: "15–18 thn", dot: "#0d9488" },
  ],
  en: [
    { key: "Preschool", label: "Preschool",    sub: "2–4 yrs",   dot: "#f59e0b" },
    { key: "TK",        label: "Kindergarten", sub: "4–6 yrs",   dot: "#ef6f6c" },
    { key: "SD",        label: "Primary",      sub: "6–12 yrs",  dot: "#1f9b6a" },
    { key: "SMP",       label: "Jr. High",     sub: "12–15 yrs", dot: "#3a64ee" },
    { key: "SMA",       label: "Sr. High",     sub: "15–18 yrs", dot: "#9c5a7a" },
    { key: "SMK",       label: "Vocational",   sub: "15–18 yrs", dot: "#0d9488" },
  ],
};

// LC age bands match exactly the 4 groups used on the Learning Centers filter page.
// Keys ("Toddler", "Kids", "Tween", "Teen") match the ageGroups field in mockData.
const LC_AGE_BANDS: Record<"id" | "en", { key: string; label: string; sub: string; dot: string }[]> = {
  id: [
    { key: "Toddler", label: "Toddler", sub: "0–3 thn",  dot: "#f59e0b" },
    { key: "Kids",    label: "Kids",    sub: "4–8 thn",  dot: "#ef6f6c" },
    { key: "Tween",   label: "Tween",   sub: "9–12 thn", dot: "#1f9b6a" },
    { key: "Teen",    label: "Teen",    sub: "13+ thn",  dot: "#3a64ee" },
  ],
  en: [
    { key: "Toddler", label: "Toddler", sub: "0–3 yrs",  dot: "#f59e0b" },
    { key: "Kids",    label: "Kids",    sub: "4–8 yrs",  dot: "#ef6f6c" },
    { key: "Tween",   label: "Tween",   sub: "9–12 yrs", dot: "#1f9b6a" },
    { key: "Teen",    label: "Teen",    sub: "13+ yrs",  dot: "#3a64ee" },
  ],
};

// ─── Count helpers (accept data arrays so they work with both mock and live data)
function matchesArea(area: string, areaKey: AreaKey): boolean {
  if (areaKey === "Semua") return true;
  const g = getAreaGroup(area);
  // Area-wide places cover Bintaro + BSD, not Tangerang.
  if (g === "all") return areaKey === "Bintaro" || areaKey === "BSD";
  const want = areaKey === "Bintaro" ? "bintaro" : areaKey === "BSD" ? "bsd" : "tangerang";
  return g === want;
}

// Mirrors the parsing logic in learning-centers/page.tsx
function parseAgeRange(str: string): [number, number] {
  const keAtas = str.match(/(\d+)\s*tahun\s*ke\s*atas/i);
  if (keAtas) return [parseInt(keAtas[1]), 99];
  const range = str.match(/(\d+)\s*[-–]\s*(\d+)/);
  if (range) return [parseInt(range[1]), parseInt(range[2])];
  const single = str.match(/(\d+)/);
  if (single) return [parseInt(single[1]), parseInt(single[1])];
  return [0, 99];
}

const LC_AGE_BUCKET_RANGES: Record<string, [number, number]> = {
  Toddler: [0, 3],
  Kids:    [4, 8],
  Tween:   [9, 12],
  Teen:    [13, 99],
};

function matchesLCAgeGroup(ageRange: string | undefined, ageKey: string): boolean {
  if (!ageRange) return false;
  const bucket = LC_AGE_BUCKET_RANGES[ageKey];
  if (!bucket) return false;
  const [placeMin, placeMax] = parseAgeRange(ageRange);
  return placeMin <= bucket[1] && placeMax >= bucket[0];
}

function buildAreas(schools: Place[], lcs: Place[]): { key: AreaKey; counts: Record<CategoryKey, number> }[] {
  return (["Bintaro", "BSD", "Tangerang", "Semua"] as AreaKey[]).map(key => ({
    key,
    counts: {
      sekolah: schools.filter(p => matchesArea(p.area, key)).length,
      kursus:  lcs.filter(p => matchesArea(p.area, key)).length,
    },
  }));
}

function countSchoolByGrade(gradeKey: string, areaKey: AreaKey, schools: Place[]): number {
  // Count by the row's own jenjang (its single level) — NOT p.grades (the full
  // range a school offers), which would count a TK–SMA school under every level
  // and inflate the totals past the area count. This matches the /schools filter
  // (s.jenjang === grade) and the tier-3 lang pills.
  return schools.filter(p =>
    p.jenjang === gradeKey && matchesArea(p.area, areaKey)
  ).length;
}

function countLCByAge(ageKey: string, areaKey: AreaKey, lcs: Place[]): number {
  return lcs.filter(p =>
    matchesLCAgeGroup(p.ageRange, ageKey) && matchesArea(p.area, areaKey)
  ).length;
}

// ─── Chev ─────────────────────────────────────────────────────────────────────
function Chev({
  size = 14,
  color = "#0e1d4f",
  stroke = 2.2,
}: {
  size?: number;
  color?: string;
  stroke?: number;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={{ flexShrink: 0 }}>
      <path d="M9 6l6 6-6 6" stroke={color} strokeWidth={stroke}
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// ─── Pressable ────────────────────────────────────────────────────────────────
// iOS-safe button with scale-on-press animation.
function Pressable({
  children,
  onClick,
  style,
  scale = 0.97,
  ariaLabel,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  style?: React.CSSProperties;
  scale?: number;
  ariaLabel?: string;
}) {
  const [pressed, setPressed] = useState(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      onMouseDown={() => setPressed(true)}
      onMouseUp={() => setPressed(false)}
      onMouseLeave={() => setPressed(false)}
      onTouchStart={(e) => {
        const t = e.touches[0];
        touchStart.current = { x: t.clientX, y: t.clientY };
        setPressed(true);
      }}
      onTouchEnd={(e) => {
        setPressed(false);
        if (touchStart.current) {
          const t = e.changedTouches[0];
          const dx = Math.abs(t.clientX - touchStart.current.x);
          const dy = Math.abs(t.clientY - touchStart.current.y);
          touchStart.current = null;
          if (dx > 8 || dy > 8) return;
        }
        e.preventDefault();
        onClick?.();
      }}
      style={{
        transform: pressed ? `scale(${scale})` : "scale(1)",
        transition: "transform .14s cubic-bezier(.2,.7,.3,1)",
        cursor: "pointer",
        touchAction: "manipulation",
        WebkitTapHighlightColor: "transparent",
        background: "none",
        border: "none",
        padding: 0,
        textAlign: "left",
        display: "block",
        WebkitUserSelect: "none",
        userSelect: "none",
        font: "inherit",
        color: "inherit",
        ...style,
      } as React.CSSProperties}
    >
      {children}
    </button>
  );
}

// ─── Logo ─────────────────────────────────────────────────────────────────────
function Logo() {
  return (
    <div style={{ width: 52, height: 52, flexShrink: 0 }}>
      <img src="/tangsel-kids-logo.png" alt="logo" width={52} height={52}
        style={{ width: 52, height: 52, objectFit: "contain" }} />
    </div>
  );
}

// ─── HeroSearch — typewriter slogan + live search, one combined block ─────────
function HeroSearch() {
  const { lang, t } = useLang();
  const router = useRouter();
  const words  = TYPE_WORDS[lang];

  // ── Typewriter state ──
  const [wordIdx, setWordIdx] = useState(0);
  const [text,    setText]    = useState("");
  const [phase,   setPhase]   = useState<"typing" | "deleting">("typing");
  const [caretOn, setCaretOn] = useState(true);

  useEffect(() => { setText(""); setPhase("typing"); setWordIdx(0); }, [lang]);
  useEffect(() => {
    const id = setInterval(() => setCaretOn((v) => !v), 500);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    const word = words[wordIdx];
    let timer: ReturnType<typeof setTimeout>;
    if (phase === "typing") {
      if (text.length < word.length) {
        timer = setTimeout(() => setText(word.slice(0, text.length + 1)), 70);
      } else {
        timer = setTimeout(() => setPhase("deleting"), 1300);
      }
    } else {
      if (text.length > 0) {
        timer = setTimeout(() => setText(word.slice(0, text.length - 1)), 40);
      } else {
        timer = setTimeout(() => { setWordIdx((i) => (i + 1) % words.length); setPhase("typing"); }, 260);
      }
    }
    return () => clearTimeout(timer);
  }, [text, phase, wordIdx, words]);

  // ── Search state ──
  const [query,    setQuery]    = useState("");
  const [results,  setResults]  = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (!q) { setResults([]); setSearching(false); return; }
    setSearching(true);
    const timer = setTimeout(() => {
      searchAllPlaces(q, 8).then((res) => {
        setResults(res);
        setSearching(false);
        if (res.length === 0) track("search_no_results", { search_term: q });
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [query]);

  const showDropdown = query.trim().length > 0;
  const [smartLoading, setSmartLoading] = useState(false);

  // Smart search: only on explicit submit/tap (never per-keystroke). Sends the
  // sentence to the AI parser; if it yields structured filters, jump to the
  // pre-filtered /schools page. Otherwise fall back to the plain explore search.
  async function runSmartSearch(q: string) {
    if (!q || smartLoading) return;
    track("search", { search_term: q });
    setSmartLoading(true);
    try {
      const res = await fetch("/api/smart-search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q }),
      });
      const data = await res.json();
      if (data?.structured && data?.url) { router.push(data.url); return; }
    } catch { /* fall through to plain search */ }
    finally { setSmartLoading(false); }
    router.push(`/explore?q=${encodeURIComponent(q)}`);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    runSmartSearch(query.trim());
  }

  return (
    <div style={{
      marginTop: 12,
      background: "#fff7ec",
      borderTop: "1px solid rgba(15,23,42,0.1)",
      borderBottom: "1px solid rgba(15,23,42,0.1)",
      padding: "22px 22px 24px",
    }}>
      {/* Typewriter text */}
      <div style={{
        fontSize: 13.5, color: "#475569", lineHeight: 1.35,
        fontFamily: "var(--font-fraunces), Georgia, serif", fontWeight: 500,
      }}>
        {t.homeAltTypewriterPre}{" "}
        <span style={{ color: "#0e1d4f", fontWeight: 700, fontStyle: "italic" }}>
          {text}
          <span style={{
            display: "inline-block", width: 2, height: "0.85em",
            background: "var(--tk-accent, #c47a14)",
            marginLeft: 2, verticalAlign: "-2px",
            opacity: caretOn ? 1 : 0,
            transition: "opacity .08s linear",
          }} />
        </span>
        {" "}{t.homeAltTypewriterPost}
      </div>

      {/* Search input */}
      <div style={{ marginTop: 12, position: "relative" }}>
        <form onSubmit={handleSubmit}>
          <div style={{ position: "relative" }}>
            <div style={{
              position: "absolute", left: 16, top: "50%",
              transform: "translateY(-50%)", pointerEvents: "none",
              display: "flex", alignItems: "center",
            }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
                stroke="#94a3b8" strokeWidth="2.2"
                strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="7" /><path d="M21 21l-4.35-4.35" />
              </svg>
            </div>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={lang === "id" ? "Sekolah, harga, lokasi…" : "School, price, area…"}
              style={{
                width: "100%", boxSizing: "border-box",
                padding: "14px 54px 14px 44px",
                borderRadius: showDropdown ? "14px 14px 0 0" : 14,
                border: "1px solid rgba(15,23,42,0.14)",
                borderBottom: showDropdown ? "none" : "1px solid rgba(15,23,42,0.14)",
                background: "#fff",
                color: "#0e1d4f", fontSize: 14,
                fontFamily: "var(--font-jakarta), sans-serif",
                outline: "none",
                boxShadow: "0 2px 10px rgba(15,23,42,0.05)",
              }}
            />
            <button
              type="button"
              aria-label={lang === "id" ? "Cari" : "Search"}
              onClick={() => runSmartSearch(query.trim())}
              onTouchEnd={(e) => { e.preventDefault(); runSmartSearch(query.trim()); }}
              style={{
                position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)",
                width: 34, height: 34, borderRadius: 999, border: "none",
                background: "#0e1d4f", color: "#fff",
                display: "flex", alignItems: "center", justifyContent: "center",
                cursor: "pointer", touchAction: "manipulation", WebkitTapHighlightColor: "transparent",
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff"
                strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="4" y1="12" x2="19" y2="12" /><path d="M13 6l6 6-6 6" />
              </svg>
            </button>
          </div>
        </form>

        {/* Example chips — one-tap smart-search demos (hidden while typing) */}
        {!showDropdown && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
            <span style={{ fontSize: 12.5, fontWeight: 500, color: "#94a3b8", fontFamily: "var(--font-jakarta), sans-serif" }}>
              {lang === "id" ? "Coba:" : "Try:"}
            </span>
            {EXAMPLE_CHIPS[lang].map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => runSmartSearch(c)}
                onTouchEnd={(e) => { e.preventDefault(); runSmartSearch(c); }}
                style={{
                  padding: 0, border: "none", background: "none",
                  color: "#2e8a5a", fontSize: 12.5, fontWeight: 700,
                  fontFamily: "var(--font-jakarta), sans-serif",
                  cursor: "pointer", whiteSpace: "nowrap",
                  textDecoration: "underline", textDecorationColor: "rgba(46,138,90,0.4)",
                  textUnderlineOffset: 3,
                  touchAction: "manipulation", WebkitTapHighlightColor: "transparent",
                }}
              >
                {c}
              </button>
            ))}
          </div>
        )}

        {/* Results dropdown */}
        {showDropdown && (
          <div style={{
            position: "absolute", left: 0, right: 0, zIndex: 10,
            background: "#fff",
            borderRadius: "0 0 12px 12px",
            border: "1.5px solid rgba(15,23,42,0.14)", borderTop: "none",
            boxShadow: "0 8px 24px rgba(15,23,42,0.12)",
            overflow: "clip",
          }}>
            {/* Smart search action — runs the AI parser on tap. Styled as a
                clear primary button so it's obviously tappable. */}
            <button
              type="button"
              onClick={() => runSmartSearch(query.trim())}
              onTouchEnd={(e) => { e.preventDefault(); runSmartSearch(query.trim()); }}
              style={{
                display: "flex", alignItems: "center", gap: 9, width: "100%",
                padding: "13px 14px", border: "none", cursor: "pointer", textAlign: "left",
                background: "#2e8a5a",
                touchAction: "manipulation", WebkitTapHighlightColor: "transparent",
              }}
            >
              <span style={{ fontSize: 15 }}>{smartLoading ? "⏳" : "🔍"}</span>
              <span style={{
                flex: 1, minWidth: 0,
                fontSize: 13, color: "#fff", fontWeight: 700,
                fontFamily: "var(--font-jakarta), sans-serif",
                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
              }}>
                {smartLoading
                  ? (lang === "id" ? "Mencari hasil…" : "Searching…")
                  : (lang === "id" ? `Lihat hasil "${query.trim()}"` : `See results for "${query.trim()}"`)}
              </span>
              {!smartLoading && (
                <span style={{ color: "#fff", fontWeight: 800, fontSize: 16, flexShrink: 0, display: "inline-block", animation: "rail-nudge 1.4s ease-in-out infinite" }}>→</span>
              )}
            </button>
            {searching ? (
              <div style={{ padding: "11px 16px", fontSize: 13, color: "#94a3b8",
                fontFamily: "var(--font-jakarta), sans-serif" }}>
                {lang === "id" ? "Mencari..." : "Searching..."}
              </div>
            ) : results.length === 0 ? null : (
              <>
                {results.slice(0, 5).map((place, i) => (
                  <Link
                    key={place.id}
                    href={`/place/${place.slug ?? place.id}`}
                    onClick={() => setQuery("")}
                    style={{
                      display: "flex", alignItems: "center", gap: 10, padding: "8px 14px",
                      borderBottom: i < Math.min(results.length, 5) - 1
                        ? "1px solid rgba(15,23,42,0.06)" : "none",
                      textDecoration: "none", color: "inherit",
                      touchAction: "manipulation", WebkitTapHighlightColor: "transparent",
                    }}
                  >
                    <OptimizedImage
                      src={place.photo}
                      alt=""
                      width={36}
                      height={36}
                      sizes="36px"
                      style={{
                        width: 36, height: 36, borderRadius: 8,
                        objectFit: "cover", flexShrink: 0,
                        background: "#f1f5f9",
                      }}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{
                        fontSize: 13, fontWeight: 700, color: "#0e1d4f",
                        fontFamily: "var(--font-jakarta), sans-serif",
                        whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                      }}>
                        {place.name}
                      </div>
                      <div style={{ fontSize: 10.5, color: "#94a3b8",
                        fontFamily: "var(--font-jakarta), sans-serif" }}>
                        {place.area}
                      </div>
                    </div>
                  </Link>
                ))}
                <button
                  onClick={() => { router.push(`/explore?q=${encodeURIComponent(query.trim())}`); setQuery(""); }}
                  onTouchEnd={(e) => { e.preventDefault(); router.push(`/explore?q=${encodeURIComponent(query.trim())}`); setQuery(""); }}
                  style={{
                    width: "100%", padding: "9px 14px",
                    background: "rgba(15,23,42,0.03)",
                    border: "none", borderTop: "1px solid rgba(15,23,42,0.08)",
                    fontSize: 12, fontWeight: 700,
                    color: "var(--tk-accent, #2e8a5a)",
                    fontFamily: "var(--font-jakarta), sans-serif",
                    textAlign: "left", cursor: "pointer",
                    touchAction: "manipulation", WebkitTapHighlightColor: "transparent",
                    display: "flex", alignItems: "center", gap: 4,
                  }}
                >
                  {lang === "id" ? "Lihat semua hasil" : "See all results"}
                  <Chev size={12} color="var(--tk-accent, #2e8a5a)" stroke={2.5} />
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Ico ──────────────────────────────────────────────────────────────────────
const Ico: Record<string, React.ReactNode> = {
  daycare: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6.5" cy="6.5" r="2"/>
      <circle cx="17.5" cy="6.5" r="2"/>
      <circle cx="12" cy="13" r="6"/>
      <circle cx="9.8" cy="12" r="0.8" fill="currentColor"/>
      <circle cx="14.2" cy="12" r="0.8" fill="currentColor"/>
      <path d="M10.5 15.5c.5.6 2.5.6 3 0"/>
    </svg>
  ),
  playground: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 20V8"/><path d="M5 8l11-3"/>
      <path d="M16 5v8c0 3-2 5-5 5H7"/>
      <path d="M3 20h18"/>
      <path d="M5 11h-2M5 14h-2M5 17h-2"/>
    </svg>
  ),
  clinic: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 4v6a4 4 0 008 0V4"/>
      <path d="M3 4h3M10 4h3"/>
      <path d="M9 14v2a4 4 0 008 0v-2"/>
      <circle cx="17" cy="18" r="2"/>
    </svg>
  ),
  cafe: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 4c-.5 1 .5 1.5 0 2.5M13 4c-.5 1 .5 1.5 0 2.5"/>
      <path d="M5 10h12v5a4 4 0 01-4 4H9a4 4 0 01-4-4v-5z"/>
      <path d="M17 12h2a2 2 0 010 4h-2"/>
    </svg>
  ),
  animals: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <ellipse cx="6" cy="9" rx="1.6" ry="2.2"/>
      <ellipse cx="10" cy="6" rx="1.6" ry="2.2"/>
      <ellipse cx="14" cy="6" rx="1.6" ry="2.2"/>
      <ellipse cx="18" cy="9" rx="1.6" ry="2.2"/>
      <path d="M12 11c-3 0-5 2.5-5 5 0 1.5 1 2.5 2.5 2.5 1 0 1.5-.5 2.5-.5s1.5.5 2.5.5c1.5 0 2.5-1 2.5-2.5 0-2.5-2-5-5-5z"/>
    </svg>
  ),
  pool: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 10c2 0 2-1.5 5-1.5s3 1.5 5 1.5 2-1.5 5-1.5 3 1.5 5 1.5"/>
      <path d="M2 15c2 0 2-1.5 5-1.5s3 1.5 5 1.5 2-1.5 5-1.5 3 1.5 5 1.5"/>
      <path d="M2 20c2 0 2-1.5 5-1.5s3 1.5 5 1.5 2-1.5 5-1.5 3 1.5 5 1.5"/>
    </svg>
  ),
  books: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 5h7a2 2 0 012 2v12a1.5 1.5 0 00-1.5-1.5H3V5z"/>
      <path d="M21 5h-7a2 2 0 00-2 2v12a1.5 1.5 0 011.5-1.5H21V5z"/>
    </svg>
  ),
  more: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6"  cy="12" r="1.4" fill="currentColor"/>
      <circle cx="12" cy="12" r="1.4" fill="currentColor"/>
      <circle cx="18" cy="12" r="1.4" fill="currentColor"/>
    </svg>
  ),
};

// ─── StickyHeader ─────────────────────────────────────────────────────────────
function StickyHeader({ visible }: { visible: boolean }) {
  return (
    <div style={{
      position: "fixed", top: 0, left: 0, right: 0, zIndex: 40,
      transform: visible ? "translateY(0)" : "translateY(-100%)",
      opacity: visible ? 1 : 0,
      transition: "transform .3s ease, opacity .25s ease",
      background: "rgba(246,241,232,0.92)",
      backdropFilter: "blur(14px)",
      WebkitBackdropFilter: "blur(14px)",
      borderBottom: "2px solid #2e8a5a",
      padding: "12px 22px 10px",
      display: "flex", alignItems: "center", justifyContent: "center",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <img src="/tangsel-kids-logo.png" alt="logo" width={32} height={32}
          style={{ width: 32, height: 32, objectFit: "contain", flexShrink: 0 }} />
        <div style={{
          fontFamily: "var(--font-logo), Georgia, serif",
          fontWeight: 800, fontSize: 22, letterSpacing: -1, color: "#0e1d4f", lineHeight: 1,
        }}>
          Tangsel<span style={{ color: "var(--tk-accent, #c47a14)" }}>.</span>
          <span style={{ fontStyle: "italic", fontSize: 18, fontWeight: 500, opacity: 0.7, marginLeft: 4 }}>
            Kids
          </span>
        </div>
      </div>
    </div>
  );
}

// ─── Masthead ─────────────────────────────────────────────────────────────────
function Masthead({ userInitial }: { userInitial: string }) {
  const { lang, t } = useLang();
  const { user, isRegistered, loaded } = useAuth();
  const { openLoginSheet } = useLoginSheet();
  const { openRegisterSheet } = useRegisterSheet();
  const [profilePhoto, setProfilePhoto] = useState<string | null>(null);
  useEffect(() => {
    setProfilePhoto(localStorage.getItem("profilePhoto"));
  }, [user]);
  return (
    <>
      <div style={{ padding: "20px 22px 0" }}>
        {/* top row — single compact line */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {/* Logo icon */}
          <Logo />

          {/* Two-line wordmark */}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{
              fontFamily: "var(--font-logo), Georgia, serif",
              fontWeight: 700, fontSize: 38, letterSpacing: -1.4,
              lineHeight: 0.95, color: "#0e1d4f",
            }}>
              Tangsel<span style={{ color: "var(--tk-accent, #c47a14)" }}>.</span>
            </div>
            <div style={{
              fontFamily: "var(--font-logo), Georgia, serif",
              fontStyle: "italic", fontWeight: 500, fontSize: 24,
              color: "#0e1d4f", opacity: 0.7, marginTop: -8, letterSpacing: 4,
            }}>
              Kids
            </div>
          </div>

          {/* Right: lang toggle on top, Masuk below (or badge for premium) */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6, flexShrink: 0 }}>
            {!loaded || !user || !isRegistered ? (
              <>
                <LangToggle variant="dark" />
                {/* Only show buttons once auth state is known */}
                {loaded && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <ActionButton
                      onClick={() => openLoginSheet()}
                      style={{
                        fontFamily: "var(--font-jakarta), sans-serif",
                        fontSize: 12, fontWeight: 700, color: "#0e1d4f",
                      }}
                    >
                      {t.loginSignIn}
                    </ActionButton>
                    <ActionButton
                      onClick={() => openRegisterSheet()}
                      style={{
                        display: "flex", alignItems: "center", gap: 5,
                        fontFamily: "var(--font-jakarta), sans-serif",
                        fontSize: 12, fontWeight: 700, color: "#fff",
                        background: "#0e1d4f",
                        padding: "6px 12px", borderRadius: 999,
                      }}
                    >
                      {t.profileGuestRegister}
                    </ActionButton>
                  </div>
                )}
              </>
            ) : (
              /* Logged in — lang toggle on top, avatar below */
              <>
                <LangToggle variant="dark" />
                <Link href="/profile" style={{
                  width: 34, height: 34, borderRadius: 999,
                  background: profilePhoto ? "transparent" : "#0e1d4f",
                  color: "#fff", display: "flex", alignItems: "center",
                  justifyContent: "center", fontSize: 11, fontWeight: 700,
                  textDecoration: "none",
                  fontFamily: "var(--font-jakarta), sans-serif",
                  touchAction: "manipulation", flexShrink: 0, overflow: "hidden",
                }}>
                  {profilePhoto
                    ? <img src={profilePhoto} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    : userInitial}
                </Link>
              </>
            )}
          </div>
        </div>

        {/* tagline */}
        <div style={{ marginTop: 8, fontSize: 12.5, lineHeight: 1.45, color: "#475569", maxWidth: 320 }}>
          {t.homeAltTagline}{" "}
          <b style={{ color: "var(--tk-accent, #c47a14)", fontWeight: 700 }}>Bintaro</b>
          {" "}{lang === "id" ? "dan" : "&"}{" "}
          <b style={{ color: "var(--tk-accent, #c47a14)", fontWeight: 700 }}>BSD</b>
          <span style={{ display: "inline-flex", verticalAlign: "middle", marginLeft: 5 }}>
            <AreaCoverageButton />
          </span>
        </div>

      </div>

      {/* full-bleed hero band — typewriter slogan + search, outside the padded div */}
      <HeroSearch />
    </>
  );
}

// ─── Watermark line-art (faint illustration behind each bar) ──────────────────
const HouseMark = (
  <svg width="120" height="120" viewBox="0 0 24 24" fill="none" stroke="#fff"
    strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 11l9-7 9 7" /><path d="M5 10v10h14V10" />
    <path d="M10 20v-6h4v6" /><path d="M9 7h6" />
  </svg>
);
const BookMark = (
  <svg width="120" height="120" viewBox="0 0 24 24" fill="none" stroke="#fff"
    strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 5h7a2 2 0 012 2v12a1.5 1.5 0 00-1.5-1.5H3V5z" />
    <path d="M21 5h-7a2 2 0 00-2 2v12a1.5 1.5 0 011.5-1.5H21V5z" />
  </svg>
);

// ─── FeatureBar — full-width solid bar; expands to reveal the QuickFilterPanel ─
function FeatureBar({
  title, chips, count, bg, countColor, mark, expanded, faded, onToggle, children,
}: {
  title: string; chips: string; count: number;
  bg: string; countColor: string; mark: React.ReactNode;
  expanded: boolean; faded: boolean; onToggle: () => void;
  children?: React.ReactNode;
}) {
  const { t } = useLang();
  return (
    <div style={{
      borderRadius: 18, background: bg, position: "relative", overflow: "clip",
      opacity: faded ? 0.5 : 1,
      boxShadow: expanded ? "0 18px 36px rgba(15,23,42,0.24)" : "0 10px 24px rgba(15,23,42,0.14)",
      transition: "opacity .3s ease, box-shadow .3s ease",
    }}>
      {/* faint watermark illustration */}
      <div style={{
        position: "absolute", top: -14, right: -8, opacity: 0.12,
        pointerEvents: "none",
      }}>{mark}</div>

      {/* header — tap to toggle */}
      <Pressable onClick={onToggle} scale={0.985} style={{ width: "100%", padding: "15px 16px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{
              fontSize: 10, fontWeight: 800, letterSpacing: 1.4,
              color: "rgba(255,255,255,0.55)", textTransform: "uppercase",
            }}>{t.homeAltFeatureKicker}</div>
            <div style={{
              fontFamily: "var(--font-fraunces), Georgia, serif",
              fontWeight: 700, fontSize: 26, letterSpacing: -0.5, lineHeight: 1.05,
              color: "#fff", marginTop: 3,
            }}>{title}</div>
            <div style={{
              fontSize: 11, color: "rgba(255,255,255,0.72)", marginTop: 5,
              whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            }}>{chips}</div>
          </div>

          {/* count — hidden on the currently-expanded bar */}
          {!expanded && (
            <div style={{ textAlign: "right", flexShrink: 0 }}>
              <div style={{
                fontFamily: "var(--font-fraunces), Georgia, serif",
                fontSize: 26, fontWeight: 700, lineHeight: 1, color: countColor,
              }}>{count}</div>
              <div style={{ fontSize: 10, fontWeight: 700, color: "rgba(255,255,255,0.65)", marginTop: 3 }}>
                {t.homeAltTempatUnit}
              </div>
            </div>
          )}

          {/* chevron circle — rotates down when expanded */}
          <span style={{
            width: 36, height: 36, borderRadius: 999, background: "#fff",
            display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
            transform: expanded ? "rotate(90deg)" : "rotate(0)",
            transition: "transform .3s ease",
          }}>
            <Chev size={16} color="#0e1d4f" stroke={2.4} />
          </span>
        </div>
      </Pressable>

      {/* expandable panel */}
      <div style={{
        maxHeight: expanded ? 680 : 0,
        opacity: expanded ? 1 : 0,
        overflow: "clip",
        transition: "max-height .42s ease, opacity .3s ease",
      }}>
        <div style={{ padding: "0 10px 10px" }}>
          <div style={{ background: "#fff", borderRadius: 14, padding: "14px 14px 16px" }}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── QuickFilter pill + rail (used inside the white panel) ─────────────────────
function QFPill({ active, onClick, children }: {
  active: boolean; onClick: () => void; children: React.ReactNode;
}) {
  return (
    <Pressable scale={0.94} onClick={onClick} style={{
      flexShrink: 0, padding: "8px 13px", borderRadius: 999,
      border: active ? "1px solid #0e1d4f" : "1px solid rgba(15,23,42,0.12)",
      background: active ? "#0e1d4f" : "#f4f6fa",
      display: "flex", flexDirection: "column", gap: 1, alignItems: "flex-start",
      transition: "background .18s ease, border-color .18s ease",
    }}>
      {children}
    </Pressable>
  );
}

function QFRail({ label, children }: { label: string; children: React.ReactNode }) {
  const railRef = useRef<HTMLDivElement>(null);
  const [canL, setCanL] = useState(false);
  const [canR, setCanR] = useState(true);
  const update = () => {
    const el = railRef.current; if (!el) return;
    setCanL(el.scrollLeft > 4);
    setCanR(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };
  useEffect(() => { const id = requestAnimationFrame(update); return () => cancelAnimationFrame(id); }, []);
  const nudge = (d: number) => railRef.current?.scrollBy({ left: d * 150, behavior: "smooth" });
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <div style={{
        flexShrink: 0, width: 44, fontSize: 9, fontWeight: 800, letterSpacing: 0.4,
        color: "#94a3b8", lineHeight: 1.25, textTransform: "uppercase",
      }}>{label}</div>
      <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
        <div ref={railRef} onScroll={update} className="tk-age-rail" style={{
          display: "flex", gap: 8, overflowX: "auto", overflowY: "hidden",
          padding: "2px 0", scrollbarWidth: "none",
          margin: "0 -14px 0 0", paddingRight: 14,
        } as React.CSSProperties}>
          {children}
        </div>
        <div style={{
          position: "absolute", top: 0, bottom: 0, right: -14, width: 24,
          background: "linear-gradient(270deg,#fff,rgba(255,255,255,0))",
          opacity: canR ? 1 : 0, transition: "opacity .2s", pointerEvents: "none",
        }} />
        <RailArrow side="left"  show={canL} onClick={() => nudge(-1)} />
        <RailArrow side="right" show={canR} onClick={() => nudge(1)}  />
      </div>
    </div>
  );
}

// ─── QuickFilterPanel — in-box filter rows + single CTA ───────────────────────
function QuickFilterPanel({
  category, schools, lcs, areas, area, setArea, grade, setGrade, opt3, setOpt3,
}: {
  category: CategoryKey;
  schools: Place[]; lcs: Place[];
  areas: { key: AreaKey; counts: Record<CategoryKey, number> }[];
  area: AreaKey | null; setArea: (a: AreaKey | null) => void;
  grade: string | null; setGrade: (g: string | null) => void;
  opt3: string | null; setOpt3: (o: string | null) => void;
}) {
  const { lang, t } = useLang();
  const isSchool = category === "sekolah";
  const areaKey: AreaKey = area ?? "Semua";
  const areaParam = areaKey === "Semua" ? "all" : areaKey.toLowerCase();

  const courseTypes = [
    { value: "Bahasa Inggris",   label: t.courseTypeEnglish },
    { value: "Matematika",       label: t.courseTypeMath },
    { value: "Seni Rupa",        label: t.courseTypeArts },
    { value: "Musik & Vokal",    label: t.courseTypeMusic },
    { value: "Coding / Robotik", label: t.courseTypeCoding },
    { value: "Tari & Balet",     label: t.courseTypeDance },
    { value: "Gimnastik",        label: t.courseTypeGymnastics },
  ];
  const lcAgeBucketKey: Record<string, string> = { Toddler: "0-3", Kids: "4-8", Tween: "9-12", Teen: "13+" };

  const resultCount = isSchool
    ? schools.filter(p =>
        matchesArea(p.area, areaKey) &&
        (!grade || p.jenjang === grade) &&
        (!opt3 || p.bahasa?.includes(opt3))
      ).length
    : lcs.filter(p =>
        matchesArea(p.area, areaKey) &&
        (!grade || matchesLCAgeGroup(p.ageRange, grade)) &&
        (!opt3 || p.courseTypes?.includes(opt3))
      ).length;

  function goResults() {
    if (isSchool) {
      const g = grade ? `grade=${grade}&` : "";
      const b = opt3 ? `&bhs=${encodeURIComponent(opt3)}` : "";
      window.location.href = `/schools?${g}area=${areaParam}${b}&view=results`;
    } else {
      const a = grade ? `age=${lcAgeBucketKey[grade] ?? grade}&` : "";
      const c = opt3 ? `&course=${encodeURIComponent(opt3)}` : "";
      window.location.href = `/learning-centers?${a}area=${areaParam}${c}&view=results`;
    }
  }

  const band = isSchool ? SCHOOL_LEVELS_DATA[lang] : LC_AGE_BANDS[lang];
  const pillLabel = (active: boolean): React.CSSProperties => ({
    fontFamily: "var(--font-fraunces), Georgia, serif",
    fontSize: 14, fontWeight: 700, letterSpacing: -0.2,
    color: active ? "#fff" : "#0e1d4f", whiteSpace: "nowrap",
  });
  const pillSub = (active: boolean): React.CSSProperties => ({
    fontSize: 9.5, fontWeight: 600, whiteSpace: "nowrap",
    color: active ? "rgba(255,255,255,0.72)" : "#94a3b8",
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
      {/* DI MANA */}
      <QFRail label={t.homeAltAreaWhere}>
        {areas.map(a => {
          const active = areaKey === a.key;
          const label = a.key === "Semua" ? t.homeAltAreaAll : a.key;
          return (
            <QFPill key={a.key} active={active} onClick={() => setArea(active ? null : a.key)}>
              <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                <span style={pillLabel(active)}>{label}</span>
                <span style={pillSub(active)}>{a.counts[category]}</span>
              </div>
            </QFPill>
          );
        })}
      </QFRail>

      {/* JENJANG / USIA */}
      <QFRail label={isSchool ? (lang === "id" ? "JENJANG" : "LEVEL") : (lang === "id" ? "USIA" : "AGE")}>
        {band.map(b => {
          const n = isSchool ? countSchoolByGrade(b.key, areaKey, schools) : countLCByAge(b.key, areaKey, lcs);
          const active = grade === b.key;
          const main = isSchool ? b.label : b.sub;
          const sub = isSchool ? b.sub : b.label;
          return (
            <QFPill key={b.key} active={active} onClick={() => setGrade(active ? null : b.key)}>
              <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                <span style={{ width: 6, height: 6, borderRadius: 999, background: b.dot, flexShrink: 0 }} />
                <span style={pillLabel(active)}>{main}</span>
              </div>
              <span style={pillSub(active)}>{sub} · {n}</span>
            </QFPill>
          );
        })}
      </QFRail>

      {/* BAHASA / JENIS */}
      <QFRail label={isSchool ? "BAHASA" : (lang === "id" ? "JENIS" : "TYPE")}>
        <QFPill active={opt3 === null} onClick={() => setOpt3(null)}>
          <span style={pillLabel(opt3 === null)}>{isSchool ? t.homeAltSchoolLangAll : t.homeAltCourseTypeAll}</span>
        </QFPill>
        {isSchool
          ? BAHASA_LIST.map(key => (
              <QFPill key={key} active={opt3 === key} onClick={() => setOpt3(opt3 === key ? null : key)}>
                <span style={pillLabel(opt3 === key)}>{BAHASA_PILL_LABELS[lang][key] ?? key}</span>
              </QFPill>
            ))
          : courseTypes.map(({ value, label }) => (
              <QFPill key={value} active={opt3 === value} onClick={() => setOpt3(opt3 === value ? null : value)}>
                <span style={pillLabel(opt3 === value)}>{label}</span>
              </QFPill>
            ))}
      </QFRail>

      {/* CTA */}
      <button
        onClick={goResults}
        onTouchEnd={(e) => { e.preventDefault(); goResults(); }}
        style={{
          marginTop: 3, width: "100%", padding: "12px 16px", borderRadius: 11,
          background: "#f6a623", border: "none", color: "#0e1d4f",
          fontFamily: "var(--font-fraunces), Georgia, serif",
          fontSize: 15, fontWeight: 800, letterSpacing: -0.2,
          cursor: "pointer", touchAction: "manipulation", WebkitTapHighlightColor: "transparent",
          display: "flex", alignItems: "center", justifyContent: "center", gap: 7,
        }}
      >
        {lang === "id"
          ? `Lihat ${resultCount} ${isSchool ? "sekolah" : "tempat"}`
          : `See ${resultCount} ${isSchool ? "schools" : "places"}`}
        <svg width="16" height="11" viewBox="0 0 16 10" fill="none" xmlns="http://www.w3.org/2000/svg">
          <line x1="0" y1="5" x2="13" y2="5" stroke="#0e1d4f" strokeWidth="1.9" strokeLinecap="round"/>
          <path d="M9 1L13.5 5L9 9" stroke="#0e1d4f" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
        </svg>
      </button>
    </div>
  );
}

// ─── RailArrow ────────────────────────────────────────────────────────────────
function RailArrow({
  side, show, onClick,
}: {
  side: "left" | "right";
  show: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      onTouchEnd={(e) => { e.preventDefault(); onClick(); }}
      style={{
        position: "absolute",
        top: "50%",
        transform: "translateY(-50%)",
        ...(side === "left" ? { left: 6 } : { right: 6 }),
        width: 28, height: 28, borderRadius: 999,
        background: "#fff",
        border: "1px solid rgba(15,23,42,0.14)",
        boxShadow: "0 4px 12px rgba(15,23,42,0.12)",
        display: "flex", alignItems: "center", justifyContent: "center",
        opacity: show ? 1 : 0,
        pointerEvents: show ? "auto" : "none",
        transition: "opacity .2s ease",
        cursor: "pointer",
        touchAction: "manipulation",
        WebkitTapHighlightColor: "transparent",
        padding: 0,
        marginTop: -4,
      } as React.CSSProperties}
    >
      <span style={{ display: "flex", transform: side === "left" ? "rotate(180deg)" : "none" }}>
        <span className="rail-arrow-icon">
          <Chev size={13} color="#0e1d4f" stroke={2.2} />
        </span>
      </span>
    </button>
  );
}

// ─── BAHASA list — values must match what's stored in kategori_bahasa column ──
const BAHASA_LIST = [
  "Indonesia",
  "Inggris",
  "Arab",
  "Mandarin",
  "Jerman",
  "Jepang",
];

// Display labels per UI language — short & readable on pills
const BAHASA_PILL_LABELS: Record<"id" | "en", Record<string, string>> = {
  id: {
    "Indonesia": "Indonesia",
    "Inggris":   "Inggris",
    "Arab":      "Arab",
    "Mandarin":  "Mandarin",
    "Jerman":    "Jerman",
    "Jepang":    "Jepang",
  },
  en: {
    "Indonesia": "Indonesian",
    "Inggris":   "English",
    "Arab":      "Arabic",
    "Mandarin":  "Mandarin",
    "Jerman":    "German",
    "Jepang":    "Japanese",
  },
};

// ─── FeaturePair ──────────────────────────────────────────────────────────────
function FeaturePair() {
  const { lang, t } = useLang();
  const [open, setOpen] = useState<CategoryKey | null>(null);
  const [area, setArea] = useState<AreaKey | null>(null);
  const [grade, setGrade] = useState<string | null>(null);
  const [opt3, setOpt3] = useState<string | null>(null);

  const [allSchools,   setAllSchools]   = useState<Place[]>([]);
  const [allLCs,       setAllLCs]       = useState<Place[]>([]);
  const [schoolCount,  setSchoolCount]  = useState<number>(() => getCachedCategory("school").length  || 0);
  const [lcCount,      setLcCount]      = useState<number>(() => getCachedCategory("learning-center").length || 0);

  // Fast count: two HEAD requests (~100ms) so cards show real numbers immediately.
  useEffect(() => {
    if (schoolCount > 0 && lcCount > 0) return; // already know from cache
    fetchPrimaryCountsFast().then(({ school, learningCenter }) => {
      setSchoolCount(school);
      setLcCount(learningCenter);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Full data: needed for filter pill counts. Hydrate from window cache first,
  // then refetch fresh. Re-runs on back-navigation / tab refocus.
  useEffect(() => {
    const load = () => {
      const sc = getCachedCategory("school");
      const lc = getCachedCategory("learning-center");
      if (sc.length) { setAllSchools(sc); setSchoolCount(sc.length); }
      if (lc.length) { setAllLCs(lc);     setLcCount(lc.length); }
      fetchPlacesByCategory("school").then(d => { setAllSchools(d); setSchoolCount(d.length); });
      fetchPlacesByCategory("learning-center").then(d => { setAllLCs(d); setLcCount(d.length); });
    };
    load();
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    window.addEventListener("popstate", load);
    window.addEventListener("pageshow", load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("popstate", load);
      window.removeEventListener("pageshow", load);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const sekolahRef = useRef<HTMLDivElement>(null);
  const kursusRef  = useRef<HTMLDivElement>(null);

  // When a bar opens, nudge its panel above the bottom nav (≈84px).
  useEffect(() => {
    if (!open) return;
    const ref = open === "sekolah" ? sekolahRef : kursusRef;
    const id = setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const overflow = rect.bottom - (window.innerHeight - 84 - 12);
      if (overflow > 0) window.scrollBy({ top: overflow, behavior: "smooth" });
    }, 440);
    return () => clearTimeout(id);
  }, [open]);

  const toggleCard = (k: CategoryKey) => {
    setOpen(open === k ? null : k);
    setArea(null);
    setGrade(null);
    setOpt3(null);
  };

  const schoolTotal = schoolCount || allSchools.length;
  const lcTotal     = lcCount     || allLCs.length;
  const areas       = buildAreas(allSchools, allLCs);

  const schoolChips = lang === "id"
    ? "TK · SD · SMP · SMA · SMK"
    : "Preschool · Primary · Jr & Sr High";
  const kursusChips = "English · Math · Art · Music · Coding";

  const seeAllLink: React.CSSProperties = {
    fontSize: 13, fontWeight: 700,
    color: "var(--tk-accent, #2e8a5a)",
    textDecoration: "none",
    display: open ? "none" : "flex",
    alignItems: "center", justifyContent: "center", gap: 3,
    fontFamily: "var(--font-jakarta), sans-serif",
    padding: "6px 0 0",
  };

  return (
    <div style={{ padding: "18px 22px 0" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {/* Sekolah bar */}
        <div ref={sekolahRef}>
          <FeatureBar
            title={t.catSchool}
            chips={schoolChips}
            count={schoolTotal}
            bg="#17254f"
            countColor="#f6a623"
            mark={HouseMark}
            expanded={open === "sekolah"}
            faded={open === "kursus"}
            onToggle={() => toggleCard("sekolah")}
          >
            {open === "sekolah" && (
              <QuickFilterPanel
                category="sekolah"
                schools={allSchools} lcs={allLCs} areas={areas}
                area={area} setArea={setArea}
                grade={grade} setGrade={setGrade}
                opt3={opt3} setOpt3={setOpt3}
              />
            )}
          </FeatureBar>
          <Link href="/schools?view=results" style={seeAllLink}>
            {lang === "id" ? "Lihat Semua Sekolah" : "See All Schools"}
            <Chev size={11} color="var(--tk-accent, #2e8a5a)" stroke={2.5} />
          </Link>
        </div>

        {/* Tempat Kursus bar */}
        <div ref={kursusRef}>
          <FeatureBar
            title={t.lcTitle}
            chips={kursusChips}
            count={lcTotal}
            bg="#1f8a5c"
            countColor="#9bf0c4"
            mark={BookMark}
            expanded={open === "kursus"}
            faded={open === "sekolah"}
            onToggle={() => toggleCard("kursus")}
          >
            {open === "kursus" && (
              <QuickFilterPanel
                category="kursus"
                schools={allSchools} lcs={allLCs} areas={areas}
                area={area} setArea={setArea}
                grade={grade} setGrade={setGrade}
                opt3={opt3} setOpt3={setOpt3}
              />
            )}
          </FeatureBar>
          <Link href="/learning-centers?view=results" style={seeAllLink}>
            {lang === "id" ? "Lihat Semua Kursus" : "See All Centers"}
            <Chev size={11} color="var(--tk-accent, #2e8a5a)" stroke={2.5} />
          </Link>
        </div>
      </div>
    </div>
  );
}

// ─── IndexList ────────────────────────────────────────────────────────────────
function IndexList() {
  const { lang, t } = useLang();
  const [counts, setCounts] = useState<Partial<Record<string, number>>>({});

  // Same defensive pattern as FeaturePair — hydrate from window cache and
  // refetch on back-nav / refocus so we never get stuck on an empty {}
  // showing the "+4 kategori" fallback for every row.
  useEffect(() => {
    const load = () => {
      const c = getCachedCounts();
      if (Object.keys(c).length) setCounts(c);
      fetchCategoryCounts().then(setCounts);
    };
    load();
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    window.addEventListener("popstate", load);
    window.addEventListener("pageshow", load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("popstate", load);
      window.removeEventListener("pageshow", load);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const INDEX_CATS = [
    { icon: "daycare",    name: t.catDaycare,       count: counts["daycare"]        ?? null, href: "/daycare?view=results"        },
    { icon: "clinic",     name: t.catClinic,        count: counts["clinic"]         ?? null, href: "/clinics?view=results"        },
    { icon: "playground", name: t.catPlayground,    count: counts["playground"]     ?? null, href: "/playgrounds?view=results"    },
    { icon: "animals",    name: t.catMiniZoo,       count: counts["mini-zoo"]       ?? null, href: "/mini-zoo?view=results"       },
    { icon: "pool",       name: t.catSwimmingPool,  count: counts["swimming-pool"]  ?? null, href: "/swimming-pools?view=results" },
    { icon: "cafe",       name: t.catCafe,          count: counts["cafe"]           ?? null, href: "/cafes?view=results"          },
    { icon: "books",      name: t.catBookstore,     count: counts["bookstore"]      ?? null, href: "/bookstores?view=results"     },
  ];

  return (
    <div style={{ padding: "28px 22px 0" }}>
      <div style={{ fontSize: 13, fontWeight: 800, letterSpacing: 1.2, color: "#94a3b8" }}>
        {t.homeAltCatOther}
      </div>
      <div style={{ marginTop: 12, borderTop: "1px solid rgba(15,23,42,0.18)" }}>
        {INDEX_CATS.map(({ icon, name, count, href }) => (
          <Link key={href} href={href} style={{
            display: "flex", alignItems: "center", gap: 14, padding: "11px 0",
            borderBottom: "1px solid rgba(15,23,42,0.08)",
            textDecoration: "none", color: "inherit",
            touchAction: "manipulation",
            WebkitTapHighlightColor: "transparent",
          }}>
            {/* line icon in accent color */}
            <span style={{
              width: 22, height: 22,
              color: "var(--tk-accent, #c47a14)",
              flexShrink: 0,
              display: "flex", alignItems: "center", justifyContent: "center",
            }}>
              {Ico[icon]}
            </span>
            {/* category name */}
            <span style={{
              flex: 1,
              fontFamily: "var(--font-fraunces), Georgia, serif",
              fontSize: 19, fontWeight: 600, color: "#0e1d4f", letterSpacing: -0.3,
              whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
              minWidth: 0,
            }}>
              {name}
            </span>
            <span style={{ fontSize: 10.5, color: "#94a3b8", fontWeight: 600, flexShrink: 0 }}>
              {count !== null ? `${count} ${t.homeAltTempatUnit}` : (lang === "id" ? "+ 4 kategori" : "+ 4 categories")}
            </span>
            <Chev size={14} color="#94a3b8" stroke={2} />
          </Link>
        ))}
      </div>
    </div>
  );
}

// ─── CoverStoryCard ───────────────────────────────────────────────────────────
function CoverStoryCard({
  place, saved, onToggleSave,
}: {
  place: { id: string; slug?: string; name: string; area: string; photo: string; rating: number; reviews: number };
  saved: boolean;
  onToggleSave: () => void;
}) {
  const [heartScale, setHeartScale] = useState(1);
  const toggle = () => {
    onToggleSave();
    setHeartScale(1.18);
    setTimeout(() => setHeartScale(1), 250);
  };
  return (
    <div style={{
      borderRadius: 6, overflow: "clip",
      border: "1px solid rgba(15,23,42,0.12)",
      boxShadow: "0 8px 20px rgba(15,23,42,0.10)",
    }}>
      {/* full-bleed photo — no white body below */}
      <div style={{ aspectRatio: "4/3", position: "relative", overflow: "clip" }}>
        <Link href={`/place/${place.slug ?? place.id}`} style={{ display: "block", height: "100%", textDecoration: "none" }}>
          <OptimizedImage src={place.photo} alt={place.name} fill sizes="(max-width: 480px) 100vw, 440px" style={{
            objectFit: "cover",
          }} />
          <div style={{
            position: "absolute", inset: 0,
            background: "linear-gradient(180deg, rgba(14,29,79,0.0) 20%, rgba(14,29,79,0.80) 100%)",
          }} />
          {/* FEATURED badge */}
          <span style={{
            position: "absolute", top: 8, left: 8,
            fontSize: 8, fontWeight: 800, letterSpacing: 0.5,
            padding: "3px 7px", background: "#0e1d4f", color: "#f6f1e8",
          }}>
            FEATURED
          </span>
          {/* place name — bigger */}
          <div style={{
            position: "absolute", bottom: 8, left: 10, right: 10, color: "#fff",
            fontFamily: "var(--font-fraunces), Georgia, serif",
            fontSize: 17, fontWeight: 700, letterSpacing: -0.4, lineHeight: 1.15,
            textShadow: "0 1px 10px rgba(0,0,0,0.55)",
          }}>
            {place.name}
          </div>
        </Link>
        {/* heart save button — sits inside the photo, top-right */}
        <Pressable onClick={toggle} ariaLabel={saved ? "Hapus" : "Simpan"} scale={0.85} style={{
          position: "absolute", top: 8, right: 8,
          width: 28, height: 28, borderRadius: 999,
          background: "rgba(255,255,255,0.88)",
          border: `1px solid ${saved ? "#EF4444" : "rgba(255,255,255,0.5)"}`,
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <span style={{
            transform: `scale(${heartScale})`,
            transition: "transform .25s cubic-bezier(.5,1.6,.4,1)",
            display: "flex",
          }}>
            <svg width="13" height="13" viewBox="0 0 24 24"
              fill={saved ? "#EF4444" : "none"}
              stroke={saved ? "#EF4444" : "#94a3b8"} strokeWidth="2" strokeLinejoin="round">
              <path d="M12 21s-7-4.35-7-10a4 4 0 0 1 7-2.65A4 4 0 0 1 19 11c0 5.65-7 10-7 10z" />
            </svg>
          </span>
        </Pressable>
      </div>
    </div>
  );
}

// ─── CoverStory — 2×2 grid ────────────────────────────────────────────────────
function CoverStory() {
  const { t } = useLang();
  const [allPlaces, setAllPlaces] = useState<Place[]>([]);
  useEffect(() => { fetchAllPlaces().then(setAllPlaces); }, []);

  const featured = allPlaces.filter((p) => p.isFeatured).slice(0, 4);
  const cards = featured.length >= 4
    ? featured
    : [...featured, ...allPlaces.filter((p) => !p.isFeatured)].slice(0, 4);

  const [saved, setSaved] = useState<boolean[]>([]);
  useEffect(() => { setSaved(cards.map(() => false)); }, [cards.length]);
  const toggle = (i: number) => setSaved((s) => s.map((v, j) => j === i ? !v : v));

  return (
    <div style={{ padding: "28px 22px 0" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <div style={{ fontSize: 13, fontWeight: 800, letterSpacing: 1.2, color: "#94a3b8" }}>
          {t.homeAltEditorPick}
        </div>
        <Link href="/explore" style={{
          fontSize: 12, fontWeight: 700, color: "var(--tk-accent, #c47a14)",
          letterSpacing: 0.4, textDecoration: "none",
        }}>
          {t.homeAltSeeAll}
        </Link>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 12 }}>
        {cards.map((place, i) => (
          <CoverStoryCard
            key={place.id}
            place={place}
            saved={saved[i]}
            onToggleSave={() => toggle(i)}
          />
        ))}
      </div>
    </div>
  );
}

// ─── ArticleList ──────────────────────────────────────────────────────────────
function ArticleList() {
  const { lang, t } = useLang();
  const [dbArticles, setDbArticles] = useState<DbArticle[]>([]);
  const [dbLoaded, setDbLoaded] = useState(false);

  useEffect(() => {
    fetchPublishedArticles().then((data) => { setDbArticles(data); setDbLoaded(true); });
  }, []);

  // Use Supabase articles if any exist, otherwise fall back to static
  const useDb = dbLoaded && dbArticles.length > 0;
  const staticDisplay = articles.slice(0, 3).map((a) => localizeArticle(a, lang));

  return (
    <div style={{ padding: "28px 22px 0" }}>
      <div style={{ fontSize: 13, fontWeight: 800, letterSpacing: 1.2, color: "#94a3b8" }}>
        {t.homeAltNewsKicker}
      </div>
      <div style={{ marginTop: 14, borderTop: "1px solid rgba(15,23,42,0.18)" }}>
        {useDb ? (
          dbArticles.slice(0, 3).map((a) => (
            <Link key={a.id} href={`/berita/${a.slug}`} style={{
              padding: "14px 0",
              borderBottom: "1px solid rgba(15,23,42,0.08)",
              display: "flex", gap: 12, alignItems: "flex-start",
              textDecoration: "none", color: "inherit",
              touchAction: "manipulation",
              WebkitTapHighlightColor: "transparent",
            }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 9.5, fontWeight: 800, color: "var(--tk-accent, #c47a14)", letterSpacing: 0.7 }}>
                  ARTIKEL
                </div>
                <div style={{
                  fontFamily: "var(--font-fraunces), Georgia, serif",
                  fontSize: 16, fontWeight: 700, color: "#0e1d4f",
                  letterSpacing: -0.2, marginTop: 4, lineHeight: 1.2,
                }}>
                  {a.title}
                </div>
                <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 4 }}>
                  {a.published_at ? new Date(a.published_at).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) : ""}
                </div>
              </div>
              {a.cover_image_url && (
                <OptimizedImage src={a.cover_image_url} alt="" width={72} height={72} sizes="72px" style={{
                  width: 72, height: 72, objectFit: "cover", borderRadius: 4,
                  border: "1px solid rgba(15,23,42,0.08)", flexShrink: 0,
                }} />
              )}
            </Link>
          ))
        ) : (
          staticDisplay.map((article) => (
            <Link key={article.id} href={`/berita/${article.id}`} style={{
              padding: "14px 0",
              borderBottom: "1px solid rgba(15,23,42,0.08)",
              display: "flex", gap: 12, alignItems: "flex-start",
              textDecoration: "none", color: "inherit",
              touchAction: "manipulation",
              WebkitTapHighlightColor: "transparent",
            }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 9.5, fontWeight: 800, color: "var(--tk-accent, #c47a14)", letterSpacing: 0.7 }}>
                  {article.category.toUpperCase()}
                </div>
                <div style={{
                  fontFamily: "var(--font-fraunces), Georgia, serif",
                  fontSize: 16, fontWeight: 700, color: "#0e1d4f",
                  letterSpacing: -0.2, marginTop: 4, lineHeight: 1.2,
                }}>
                  {article.title}
                </div>
                <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 4 }}>
                  {article.date} · {article.readTime}
                </div>
              </div>
              <OptimizedImage src={article.photo} alt="" width={72} height={72} sizes="72px" style={{
                width: 72, height: 72, objectFit: "cover", borderRadius: 4,
                border: "1px solid rgba(15,23,42,0.08)", flexShrink: 0,
              }} />
            </Link>
          ))
        )}
      </div>

      {/* See all articles link */}
      <Link href="/berita" style={{
        display: "flex", alignItems: "center", justifyContent: "center",
        marginTop: 14, gap: 4,
        fontSize: 12, fontWeight: 700,
        color: "var(--tk-accent, #c47a14)",
        textDecoration: "none",
        touchAction: "manipulation",
        WebkitTapHighlightColor: "transparent",
        opacity: 0.85,
      }}>
        {t.newsSeeAll}
        <Chev size={12} color="var(--tk-accent, #c47a14)" stroke={2.5} />
      </Link>
    </div>
  );
}

// ─── DaftarCard ───────────────────────────────────────────────────────────────
function DaftarCard() {
  const { t } = useLang();
  return (
    <div style={{ padding: "24px 22px 0" }}>
      <div style={{
        border: "1px solid rgba(15,23,42,0.12)", borderRadius: 4,
        background: "#fff",
        padding: "18px 18px", display: "flex", alignItems: "center", gap: 14,
      }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{
            fontSize: 9.5, fontWeight: 800, letterSpacing: 0.6, color: "#94a3b8",
          }}>
            {t.homeOwnerKicker.toUpperCase()}
          </div>
          <div style={{
            fontFamily: "var(--font-fraunces), Georgia, serif",
            fontWeight: 700, fontSize: 18, color: "#0e1d4f", marginTop: 4, letterSpacing: -0.2,
          }}>
            {t.homeAltDaftarTitle}
          </div>
        </div>
        <Link href="/list-your-place" style={{
          background: "#0e1d4f", color: "#fff",
          padding: "10px 14px", borderRadius: 4, fontWeight: 700, fontSize: 12,
          textDecoration: "none", flexShrink: 0,
          touchAction: "manipulation",
          WebkitTapHighlightColor: "transparent",
        }}>
          {t.homeAltDaftarBtn}
        </Link>
      </div>
    </div>
  );
}

// ─── FooterMark ───────────────────────────────────────────────────────────────
function FooterMark() {
  return (
    <div style={{
      textAlign: "center", padding: "20px 0 0",
      fontSize: 9.5, fontWeight: 700, letterSpacing: 1, color: "#94a3b8",
    }}>
      TANGSELKIDS · EDISI MEI 2026
    </div>
  );
}


// ─── Page ─────────────────────────────────────────────────────────────────────
export default function HomeClient() {
  const { user, isRegistered } = useAuth();
  const [scrollY, setScrollY] = useState(0);

  const userInitial = (isRegistered && user?.name) ? user.name.charAt(0).toUpperCase() : "?";
  const showSticky  = scrollY > 140;

  useEffect(() => {
    const onScroll = () => setScrollY(window.scrollY);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    // Outer wrapper sets --tk-accent to emerald for this route only.
    <div style={{ "--tk-accent": "#2e8a5a" } as React.CSSProperties}>
      <style>{`
        @keyframes alt-home-enter {
          from { opacity: 0; }
          to   { opacity: 1; }
        }
        .alt-home-content {
          animation: alt-home-enter 0.5s ease both;
        }
        .alt-press-row { transition: opacity .12s ease; }
        .alt-press-row:active { opacity: 0.7; }
        .tk-age-rail::-webkit-scrollbar { display: none; }
      `}</style>

      <StickyHeader visible={showSticky} />

      <div
        className="alt-home-content"
        style={{
          background: "#f6f1e8",
          minHeight: "100vh",
          maxWidth: 430,
          marginLeft: "auto",
          marginRight: "auto",
          paddingBottom: 110,
          fontFamily: "var(--font-jakarta), system-ui, sans-serif",
          color: "#0e1d4f",
        } as React.CSSProperties}
      >
        <Masthead userInitial={userInitial} />
        <FeaturePair />
        <IndexList />
        <CoverStory />
        <ArticleList />
        <DaftarCard />
        <FooterMark />
      </div>

      <BottomNav active="home" />
    </div>
  );
}
