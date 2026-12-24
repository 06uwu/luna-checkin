// Luna-wearable: slaap- en gezondheidsdata van de Apple Watch naar Luna (24 dec 2026).
// Een web-app kan niet zelf bij Apple Gezondheid. Daarom stuurt een Opdracht (Shortcuts-app)
// op de iPhone elke ochtend de gegevens van de afgelopen nacht hierheen, met een persoonlijke koppelcode.
// Apple geeft zijn eigen slaapscore niet vrij aan andere apps. Luna berekent daarom zelf een score
// uit dezelfde onderdelen als Apple (duur, bedtijd, onderbrekingen); Apples score kan je zelf invullen in de app.
//
// Acties:
//  {actie:"nieuwe_code"}              ingelogd (JWT): maakt een nieuwe koppelcode (alleen de hash wordt bewaard)
//  {code, slaap, temp, hrv, rhr}      vanuit de Opdracht: tekstvelden, zie parse-functies hieronder
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SECRET = (() => { try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default; } catch { return undefined; } })()
  ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(URL_, SECRET, { auth: { persistSession: false } });
const TZ = "Europe/Amsterdam";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-luna-code", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

async function sha256(t: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
}
function nieuweCode() {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";               // geen 0/o/1/l: makkelijk over te nemen
  const r = crypto.getRandomValues(new Uint8Array(20));
  const s = Array.from(r, (b) => abc[b % abc.length]).join("");
  return `luna-${s.slice(0, 5)}-${s.slice(5, 10)}-${s.slice(10, 15)}-${s.slice(15, 20)}`;
}
const lokaleDatumNL = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const lokaleDatum = (d: Date, off: number | null = null) => off == null ? lokaleDatumNL(d) : new Date(d.getTime() + off * 60000).toISOString().slice(0, 10);
const lokaleMinutenOff = (d: Date, off: number | null) => {
  if (off == null) return lokaleMinuten(d);
  const x = new Date(d.getTime() + off * 60000); return (x.getUTCHours() * 60 + x.getUTCMinutes() + 12 * 60) % (24 * 60);
};
const lokaleMinuten = (d: Date) => {           // minuten sinds 12:00 's middags, zodat 23:30 en 00:30 dicht bij elkaar liggen
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
  return ((Number(p.hour) % 24) * 60 + Number(p.minute) + 12 * 60) % (24 * 60);
};

/* ---------- invoer uit de Opdracht lezen (tekst, Nederlands of Engels, ISO-datums) ---------- */
type Stuk = { fase: "diep" | "rem" | "kern" | "wakker" | "slaap" | "bed"; start: number; eind: number; off: number | null };
// tijdzone van de telefoon uit de ISO-datum halen (bv. +09:00), zodat de datum klopt waar je ook bent
const offsetMin = (s: string) => { const m = String(s).trim().match(/([+-])(\d\d):?(\d\d)$/); return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : null; };
function fase(v: string): Stuk["fase"] | null {
  const t = v.toLowerCase();
  if (/deep|diep/.test(t)) return "diep";
  if (/rem/.test(t)) return "rem";
  if (/core|kern/.test(t)) return "kern";
  if (/awake|wakker/.test(t)) return "wakker";
  if (/in ?bed/.test(t)) return "bed";
  if (/asleep|slaap|slapend|unspecified/.test(t)) return "slaap";
  return null;
}
const tijd = (s: string) => { const t = Date.parse(String(s).trim()); return Number.isFinite(t) ? t : NaN; };
function leesSlaap(tekst: unknown): Stuk[] {
  return String(tekst ?? "").split(/\r?\n/).map((r) => r.split("|").map((x) => x.trim())).filter((r) => r.length >= 3)
    .map(([v, a, b]) => ({ fase: fase(v), start: tijd(a), eind: tijd(b), off: offsetMin(b) }))
    .filter((x): x is Stuk => !!x.fase && Number.isFinite(x.start) && Number.isFinite(x.eind) && x.eind > x.start);
}
const getallen = (tekst: unknown) => String(tekst ?? "").split(/[\r\n;]+/).map((r) => parseFloat(r.replace(",", ".").replace(/[^\d.\-]/g, ""))).filter((n) => Number.isFinite(n));
const gem = (a: number[]) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;

// overlappende stukken samenvoegen en de totale tijd in minuten
function samen(st: { start: number; eind: number }[]) {
  const s = [...st].sort((a, b) => a.start - b.start), uit: { start: number; eind: number }[] = [];
  for (const x of s) { const l = uit[uit.length - 1]; if (l && x.start <= l.eind) l.eind = Math.max(l.eind, x.eind); else uit.push({ ...x }); }
  return uit;
}
const minuten = (st: { start: number; eind: number }[]) => Math.round(samen(st).reduce((n, x) => n + (x.eind - x.start), 0) / 60000);

/* ---------- een nacht samenvatten en de slaapscore van Luna berekenen ---------- */
export function nacht(stukken: Stuk[], eerdereBedtijden: number[]) {
  const slaap = stukken.filter((x) => x.fase === "diep" || x.fase === "rem" || x.fase === "kern" || x.fase === "slaap");
  if (!slaap.length) return null;
  // alleen de laatste nacht: alles wat eindigt binnen 16 uur voor het laatste wakker worden
  const laatsteEind = Math.max(...slaap.map((x) => x.eind));
  const inNacht = (x: Stuk) => x.eind > laatsteEind - 16 * 3600e3;
  const s = slaap.filter(inNacht), w = stukken.filter((x) => x.fase === "wakker" && inNacht(x));
  const blokken = samen(s);
  const bed = blokken[0].start, op = blokken[blokken.length - 1].eind;
  const heeftFases = s.some((x) => x.fase !== "slaap");
  const totaal = minuten(s);
  const wakkerTussen = samen(w.filter((x) => x.start >= bed && x.eind <= op));
  // onderbrekingen: wakker van minstens 2 minuten tussen inslapen en opstaan (of gaten tussen slaapblokken)
  const gaten = blokken.slice(1).map((b, i) => ({ start: blokken[i].eind, eind: b.start }));
  const onder = samen([...wakkerTussen, ...gaten]).filter((x) => x.eind - x.start >= 2 * 60000);
  const wakkerMin = Math.round(onder.reduce((n, x) => n + (x.eind - x.start), 0) / 60000);

  // dezelfde drie onderdelen als Apple: duur (50), bedtijd (30), onderbrekingen (20), met de regels die Apple
  // aan the5krunner heeft uitgelegd (okt 2025). Apple publiceert de precieze formule niet, dit benadert hem.
  // Duur: aftrek pas onder 7u50, eerste uur tekort ±5 punten, tweede uur ±8 (samen 13), daarna ±12 per uur.
  //       -5 bij weinig diepe slaap en -5 bij weinig REM (Apple zegt niet wat "weinig" is: wij nemen <10% diep, <15% REM).
  const tekort = Math.max(0, 470 - totaal);
  const duurAftrek = tekort <= 60 ? tekort / 60 * 5 : tekort <= 120 ? 5 + (tekort - 60) / 60 * 8 : 13 + (tekort - 120) / 60 * 12;
  const diepMin = heeftFases ? minuten(s.filter((x) => x.fase === "diep")) : null;
  const remMin = heeftFases ? minuten(s.filter((x) => x.fase === "rem")) : null;
  const diepLaag = diepMin != null && totaal > 0 && diepMin / totaal < 0.10;
  const remLaag = remMin != null && totaal > 0 && remMin / totaal < 0.15;
  const duur = Math.max(0, Math.round(50 - duurAftrek - (diepLaag ? 5 : 0) - (remLaag ? 5 : 0)));
  // Bedtijd: vergeleken met je gewone inslaaptijd (mediaan van de laatste 13 nachten).
  //   Later: tot 15 min gratis, daarna lineair tot 0 punten bij 150 min later (60 min later = -10).
  //   Eerder: tot 60 min gratis, daarna -1 per 30 min, hooguit -6.
  const off = s.find((x) => x.eind === laatsteEind)?.off ?? null;
  const bedMin = lokaleMinutenOff(new Date(bed), off);
  let bedtijd = 25, bedtijdUitleg = "nog aan het leren", verschil: number | null = null;
  if (eerdereBedtijden.length >= 3) {
    const r = [...eerdereBedtijden].slice(0, 13).sort((a, b) => a - b);
    const m = r[Math.floor(r.length / 2)];
    verschil = bedMin - m;                                   // positief = later dan normaal
    const aftrek = verschil > 15 ? Math.min(30, (verschil - 15) / 135 * 30) : verschil < -60 ? Math.min(6, Math.floor((-verschil - 60) / 30)) : 0;
    bedtijd = Math.round(30 - aftrek);
    bedtijdUitleg = verschil > 15 ? `${verschil} min later dan normaal` : verschil < -60 ? `${-verschil} min eerder dan normaal` : "rond je gewone tijd";
  }
  // Onderbrekingen: wakker tot 11 min gratis, daarna -1 per 4 min. De eerste 2 keer wakker gratis, daarna -1 per 2 keer.
  const extraKeer = Math.max(0, onder.length - 2);
  const onderbrekingen = Math.round(Math.max(0, 20 - Math.max(0, wakkerMin - 11) / 4 - extraKeer / 2));
  return {
    bedtime: new Date(bed).toISOString(), waketime: new Date(op).toISOString(), datum: lokaleDatum(new Date(op), off), off, bedMin,
    total_min: totaal, interruptions: onder.length, awake_min: wakkerMin,
    deep_min: diepMin,
    rem_min: remMin,
    core_min: heeftFases ? minuten(s.filter((x) => x.fase === "kern")) : null,
    luna_score: duur + bedtijd + onderbrekingen,
    luna_parts: { duur, bedtijd, onderbrekingen, bedtijd_uitleg: bedtijdUitleg, tekort_min: tekort, diep_laag: diepLaag, rem_laag: remLaag,
      bedtijd_verschil: verschil, wakker_min: wakkerMin, keer_wakker: onder.length, versie: "apple-benadering-2" },
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ fout: "alleen POST" }, 405);
  const ruw = await req.text();
  let body: Record<string, unknown> = {};
  try { body = JSON.parse(ruw); } catch { body = Object.fromEntries(new URLSearchParams(ruw)); }
  try {
    // 1) nieuwe koppelcode (vanuit de app, ingelogd)
    if (body.actie === "nieuwe_code") {
      const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data: u, error } = await admin.auth.getUser(jwt);
      if (error || !u?.user) return json({ fout: "niet ingelogd" }, 401);
      const code = nieuweCode();
      await admin.from("wearable_keys").upsert({ user_id: u.user.id, key_hash: await sha256(code), created_at: new Date().toISOString(), last_used_at: null });
      return json({ code });
    }
    // 2) gegevens uit de Opdracht
    const code = String(body.code ?? req.headers.get("x-luna-code") ?? "").trim().toLowerCase();
    if (!code) return json({ fout: "geen koppelcode", bericht: "Luna mist je koppelcode. Maak een nieuwe in Luna bij Mijn data." }, 401);
    const { data: k } = await admin.from("wearable_keys").select("user_id").eq("key_hash", await sha256(code)).maybeSingle();
    if (!k) return json({ fout: "onbekende code", bericht: "Deze koppelcode werkt niet (meer). Maak een nieuwe in Luna bij Mijn data." }, 401);
    const uid = k.user_id as string;

    const { data: eerder } = await admin.from("sleep_nights").select("date, bedtime").eq("user_id", uid).order("date", { ascending: false }).limit(15);
    const stukken = leesSlaap(body.slaap);
    const n = nacht(stukken, []);
    if (!n) return json({ ok: false, bericht: "Luna vond geen slaap van afgelopen nacht. Droeg je je horloge?" });
    const bedtijden = (eerder ?? []).filter((r) => r.bedtime && r.date !== n.datum).slice(0, 14).map((r) => lokaleMinutenOff(new Date(r.bedtime as string), n.off));
    const nn = nacht(stukken, bedtijden)!;

    const temp = gem(getallen(body.temp).filter((t) => t > 30 && t < 42));
    const hrv = gem(getallen(body.hrv).filter((t) => t > 5 && t < 300));
    const rhrs = getallen(body.rhr).filter((t) => t > 30 && t < 140);
    const rij = {
      user_id: uid, date: nn.datum, bedtime: nn.bedtime, waketime: nn.waketime,
      total_min: nn.total_min, deep_min: nn.deep_min, rem_min: nn.rem_min, core_min: nn.core_min, awake_min: nn.awake_min, interruptions: nn.interruptions,
      luna_score: nn.luna_score, luna_parts: nn.luna_parts,
      wrist_temp: temp != null ? Math.round(temp * 100) / 100 : null, hrv_ms: hrv != null ? Math.round(hrv) : null,
      rhr_bpm: rhrs.length ? rhrs[rhrs.length - 1] : null, received_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    };
    const { error: fout } = await admin.from("sleep_nights").upsert(rij, { onConflict: "user_id,date" });   // apple_score blijft staan
    if (fout) throw fout;
    await admin.from("wearable_keys").update({ last_used_at: new Date().toISOString() }).eq("user_id", uid);
    const uur = Math.floor(nn.total_min / 60), min = nn.total_min % 60;
    const vandaag = lokaleDatum(new Date(), nn.off);
    if (nn.datum !== vandaag) {
      const d = new Date(nn.datum + "T12:00:00Z").toLocaleDateString("nl-NL", { day: "numeric", month: "long", timeZone: "UTC" });
      return json({ ok: true, oud: true, datum: nn.datum, score: nn.luna_score, bericht: `Luna vond geen slaap van vannacht. Droeg je je horloge? De laatste nacht die ik vond was van ${d}.` });
    }
    return json({ ok: true, datum: nn.datum, score: nn.luna_score, bericht: `Luna heeft je nacht: ${uur}u${String(min).padStart(2, "0")} geslapen, slaapscore ${nn.luna_score}.` });
  } catch (e) {
    return json({ fout: String((e as Error)?.message ?? e), bericht: "Er ging iets mis bij Luna. Probeer het later nog eens." }, 500);
  }
});
