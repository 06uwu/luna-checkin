// Luna-herinneringen: stuurt elk uur (via pg_cron) een vriendelijke herinnering
// aan wie haar check-in van vandaag nog niet heeft ingevuld, op het tijdstip dat ze zelf koos.
// Best practice uit onderzoek: zelf gekozen tijd, max. 1 per dag, nooit als je al hebt ingevuld,
// minder vaak als je een paar dagen mist, en na een week helemaal stoppen (geen gezeur).
// Ook: ingelogde gebruiker kan een testmelding naar zichzelf sturen ({actie:"test"}).
// Ochtendvraag (dec 2026): "Klopt mijn gok voor vandaag?" met de knoppen Klopt / Anders.
// Klopt wordt direct vanuit de melding opgeslagen (eenmalige code per melding, zonder de app te openen).
// Na 2 genegeerde ochtendvragen op rij stopt Luna ermee tot je weer iets invult.
import { createClient } from "npm:@supabase/supabase-js@2";
import { sendPush, type Vapid } from "./webpush.ts";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SECRET = (() => { try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default; } catch { return undefined; } })()
  ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(URL_, SECRET, { auth: { persistSession: false } });
const VAPID_PUBLIC = "BJfZZLMaJbVSdY9wuRPROIBOqEHXziWbN7NYf4NySiqOhhWkv8hOPrVtZJaJsWq2saGWLvcZv_TlGKRHQeVWa0Y";
const APP = "https://06uwu.github.io/luna-checkin/";
const TZ = "Europe/Amsterdam";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

async function geheim(naam: string) {
  const { data, error } = await admin.rpc("luna_geheim", { naam });
  if (error) throw error; return data as string;
}
let vapid: Vapid | null = null;
async function getVapid() {
  if (!vapid) vapid = { privateJwk: JSON.parse(await geheim("luna_vapid_private")), publicKey: VAPID_PUBLIC, subject: "mailto:luna-onderzoek@example.com" };
  return vapid;
}
const lokaal = (d = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { datum: `${p.year}-${p.month}-${p.day}`, uur: Number(p.hour) % 24 };
};
const dagenTussen = (a: string, b: string) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5);

const TEKST: Record<string, [string, string]> = {
  dagelijks: ["Hoe was je dag? 🌙", "Je check-in kost ongeveer een minuut."],
  dagelijks_laag: ["Zware dag gehad? 💛", "Alleen je energie invullen is vandaag ook genoeg."],
  terugkom: ["Fijn als je weer even invult 🌙", "Geen zorgen dat je een paar dagen hebt gemist. Vandaag weer meedoen kan gewoon."],
  laatste: ["Ik laat je even met rust 💛", "Ik stuur je geen herinneringen meer tot je zelf weer een check-in doet. Je bent altijd welkom."],
  test: ["Zo ziet mijn herinnering eruit 🌙", "Tik hierop om naar je check-in te gaan."],
  rust: ["Je rustmoment is klaar 🌿", "Ik heb je taak vastgehouden en alvast een beginnetje gemaakt. Kijk maar wanneer je er klaar voor bent."],
  aanvullen: ["Hoe was je dag verder? 🌙", "Je energie van vanochtend staat erin. Wil je de rest nog even aanvullen? Je energie aanpassen kan ook."],
};

/* ---------- energie-voorspelling: dezelfde methode als in de app (energieVoorspelling) ---------- */
const FASE_EFFECT: Record<string, number> = { men1: -12, men: -6, foll: 4, ovu: 5, lut: -1, pms: -9, laat: 0 };
const plus = (s: string, n: number) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
type Rij = { date: string; energy: number | null; period: boolean | null };
function periodStarts(ps: string | null, list: Rij[]) {
  const dagen = new Set(list.filter((c) => c.period).map((c) => c.date)); const st: string[] = [];
  if (ps && !dagen.has(plus(ps, -1))) st.push(ps);
  for (const d of [...dagen].sort()) if (!dagen.has(plus(d, -1))) st.push(d);
  return [...new Set(st)].sort();
}
export function voorspel(profiel: { last_period_start: string | null; avg_cycle_length: number | null }, list: Rij[], datum: string) {
  const st = periodStarts(profiel.last_period_start, list);
  const lens = st.slice(1).map((s, k) => dagenTussen(st[k], s)).filter((n) => n >= 18 && n <= 45);
  const L = lens.length >= 2 ? [...lens].sort((a, b) => a - b)[Math.floor(lens.length / 2)] : (profiel.avg_cycle_length || 28);
  const fase = (d: string) => {
    const s = st.filter((x) => x <= d); if (!s.length) return null;
    const cd = dagenTussen(s[s.length - 1], d) + 1, ov = L - 14;
    const key = cd > L + 7 ? "laat" : cd <= 2 ? "men1" : cd <= 5 ? "men" : cd < ov - 1 ? "foll" : cd <= ov + 1 ? "ovu" : cd >= L - 5 ? "pms" : "lut";
    return { cd, key };
  };
  const e = list.filter((c) => c.energy != null && c.date > plus(datum, -90)).map((c) => c.energy as number);
  const gem = e.length ? e.reduce((a, b) => a + b, 0) / e.length : 60;
  const f = fase(datum);
  if (!f) return { waarde: Math.round(gem), cd: null as number | null };
  const buren = list.filter((c) => c.energy != null && c.date < datum).filter((c) => { const g = fase(c.date); return g && Math.abs(g.cd - f.cd) <= 2; });
  const n = buren.length, w = n / (n + 4);
  const eigen = n ? buren.reduce((a, c) => a + ((c.energy as number) - gem), 0) / n : 0;
  return { waarde: Math.round(Math.max(0, Math.min(100, gem + (1 - w) * FASE_EFFECT[f.key] + w * eigen))), cd: f.cd };
}
const woord = (v: number) => v >= 70 ? "veel energie" : v >= 50 ? "redelijk wat energie" : v >= 30 ? "weinig energie" : "een bijna lege batterij";
const FUNC_URL = `${URL_}/functions/v1/luna-herinneringen`;
const nieuweCode = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");

/* slaap van de Apple Watch (tabel sleep_nights, gevuld door luna-wearable): zelfde regel als in de app.
   Score = Apples score (zelf ingevuld) of Luna's eigen score, vergeleken met je eigen gewone nacht. Effect -12..+8. */
async function metSlaap(userId: string, datum: string, waarde: number) {
  const { data: n } = await admin.from("sleep_nights").select("date, total_min, luna_score, apple_score, hrv_ms, rhr_bpm").eq("user_id", userId).lte("date", datum).order("date", { ascending: false }).limit(15);
  const vannacht = (n ?? [])[0];
  if (!vannacht || vannacht.date !== datum) return { waarde, zin: "" };
  const sc = (r: Record<string, number | null>) => r.apple_score ?? r.luna_score ?? null;
  const eerder = (n ?? []).slice(1, 15), gem = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const scores = eerder.map(sc).filter((v): v is number => v != null);
  const s = sc(vannacht); if (s == null) return { waarde, zin: "" };
  let d = (s - (scores.length >= 3 ? gem(scores) : 75)) * 0.3;
  const rhr = eerder.map((r) => r.rhr_bpm).filter((v): v is number => v != null);
  if (vannacht.rhr_bpm != null && rhr.length >= 3 && vannacht.rhr_bpm >= gem(rhr) + 5) d -= 3;
  const hrv = eerder.map((r) => r.hrv_ms).filter((v): v is number => v != null);
  if (vannacht.hrv_ms != null && hrv.length >= 3 && vannacht.hrv_ms <= gem(hrv) * 0.8) d -= 3;
  const delta = Math.round(Math.max(-12, Math.min(8, d)));
  const u = vannacht.total_min ?? 0;
  return { waarde: Math.max(0, Math.min(100, waarde + delta)), zin: `Je sliep ${Math.floor(u / 60)}u${String(u % 60).padStart(2, "0")}. ` };
}

async function stuurOchtend(userId: string, datum: string) {
  const [{ data: profiel }, { data: rijen }] = await Promise.all([
    admin.from("profiles").select("last_period_start, avg_cycle_length").eq("user_id", userId).single(),
    admin.from("checkins").select("date, energy, period").eq("user_id", userId).gte("date", plus(datum, -400)).order("date"),
  ]);
  const v0 = voorspel(profiel ?? { last_period_start: null, avg_cycle_length: 28 }, (rijen ?? []) as Rij[], datum);
  const sl = await metSlaap(userId, datum, v0.waarde), v = { ...v0, waarde: sl.waarde };
  const code = nieuweCode();
  return await stuur(userId, "ochtend", false, `start=energie&v=${v.waarde}`, {
    titel: "Klopt mijn gok voor vandaag? 🌙", tekst: `${sl.zin}Ik denk dat je vandaag ${woord(v.waarde)} hebt.`,
    voorspeld: v.waarde, code,
  });
}

type Ochtend = { titel: string; tekst: string; voorspeld: number; code: string };
async function stuur(userId: string, kind: string, laag: boolean, extraUrl = "", o: Ochtend | null = null) {
  const { data: subs } = await admin.from("push_subscriptions").select("*").eq("user_id", userId);
  if (!subs?.length) return { verzonden: 0 };
  const sleutel = kind === "dagelijks" && laag ? "dagelijks_laag" : kind;
  const { data: log } = await admin.from("notification_log").insert({ user_id: userId, kind: kind === "test_ochtend" ? "test" : kind, low_energy: laag,
    ...(o ? { predicted_energy: o.voorspeld, answer_token: o.code } : {}) }).select("id").single();
  const url = extraUrl ? `${APP}?n=${log?.id ?? ""}&${extraUrl}` : `${APP}?n=${log?.id ?? ""}&start=${laag ? "snel" : "checkin"}`;
  const bericht = o
    ? { title: o.titel, body: o.tekst, url, tag: "luna-ochtend",
        actions: [{ action: "klopt", title: "Klopt" }, { action: "anders", title: "Anders" }],
        antwoord: { api: FUNC_URL, n: log?.id, code: o.code } }
    : kind === "rust"   // rustmoment klaar: langer trillen (ook op je horloge via je telefoon) en blijven staan tot je reageert
      ? { title: TEKST.rust[0], body: TEKST.rust[1], url, tag: "luna-rust", vibrate: [300, 150, 300, 150, 300], blijf: true }
      : { title: TEKST[sleutel][0], body: TEKST[sleutel][1], url, tag: "luna-checkin" };
  let best = 0;
  for (const s of subs) {
    let status = 0;
    try { status = await sendPush(s, bericht, await getVapid()); } catch (_) { status = -1; }
    if (status === 404 || status === 410) await admin.from("push_subscriptions").delete().eq("id", s.id);
    else if (status >= 200 && status < 300) await admin.from("push_subscriptions").update({ last_ok_at: new Date().toISOString() }).eq("id", s.id);
    best = Math.max(best, status);
  }
  if (log?.id) await admin.from("notification_log").update({ status: best }).eq("id", log.id);
  return { verzonden: subs.length, status: best };
}

async function uurJob() {
  const { datum, uur } = lokaal();
  const { data: profielen } = await admin.from("profiles")
    .select("user_id, reminder_on, reminder_time, morning_on, morning_time, low_energy_mode, avg_cycle_length, created_at")
    .or("reminder_on.eq.true,morning_on.eq.true");
  const uit: unknown[] = [];
  const sinds20u = new Date(Date.now() - 20 * 3600e3).toISOString();
  for (const p of profielen ?? []) {
    const ochtendNu = p.morning_on && Number(String(p.morning_time).slice(0, 2)) === uur;
    const avondNu = p.reminder_on && Number(String(p.reminder_time).slice(0, 2)) === uur;
    if (!ochtendNu && !avondNu) continue;
    const { data: laatste } = await admin.from("checkins").select("date, energy, cycle_day, mood, energy_source, created_at").eq("user_id", p.user_id).order("date", { ascending: false }).limit(1);
    const lc = laatste?.[0];
    const vandaagRij = lc?.date === datum ? lc : null;

    // a) ochtendvraag: alleen als er vandaag nog niets is, max 1 per dag, en niet na 2 genegeerde ochtenden op rij
    if (ochtendNu && !vandaagRij) {
      const { data: al } = await admin.from("notification_log").select("id").eq("user_id", p.user_id).eq("kind", "ochtend").gte("sent_at", sinds20u).limit(1);
      const { data: vorige } = await admin.from("notification_log").select("sent_at, answer").eq("user_id", p.user_id).eq("kind", "ochtend").order("sent_at", { ascending: false }).limit(2);
      const tweeGenegeerd = (vorige?.length ?? 0) === 2 && vorige!.every((x) => !x.answer)
        && !(lc && String(lc.created_at) > String(vorige![1].sent_at));          // sindsdien niets ingevuld
      if (!al?.length && !tweeGenegeerd) uit.push({ user: p.user_id.slice(0, 4), kind: "ochtend", ...(await stuurOchtend(p.user_id, datum)) });
      else if (tweeGenegeerd) uit.push({ user: p.user_id.slice(0, 4), kind: "ochtend", gepauzeerd: true });
      continue;
    }
    if (!avondNu) continue;

    // b) avond: alleen energie van vanochtend ingevuld? Dan een zachte vraag om aan te vullen
    const alleenOchtend = vandaagRij && String(vandaagRij.energy_source ?? "").startsWith("ochtend") && vandaagRij.mood == null;
    if (vandaagRij && !alleenOchtend) continue;                         // al ingevuld: niets sturen
    const { data: vandaag } = await admin.from("notification_log").select("id").eq("user_id", p.user_id)
      .in("kind", ["dagelijks", "terugkom", "laatste", "aanvullen"]).gte("sent_at", sinds20u).limit(1);
    if (vandaag?.length) continue;                                      // max 1 avondmelding per dag
    if (alleenOchtend) { uit.push({ user: p.user_id.slice(0, 4), kind: "aanvullen", ...(await stuur(p.user_id, "aanvullen", false)) }); continue; }
    const gemist = dagenTussen(lc?.date ?? String(p.created_at).slice(0, 10), datum) - 1; // dagen zonder check-in voor vandaag
    // laag-energie-modus: zelf aangezet, of automatisch bij lage energie of rond de menstruatie
    let laag = p.low_energy_mode === "aan";
    if (p.low_energy_mode === "auto" && lc) {
      const L = p.avg_cycle_length || 28;
      const cdNu = lc.cycle_day ? lc.cycle_day + dagenTussen(lc.date, datum) : null;
      laag = (lc.energy != null && lc.energy < 40 && gemist <= 1) || (cdNu != null && (cdNu <= 3 || (cdNu >= L - 3 && cdNu <= L + 7)));
    }
    let kind: "dagelijks" | "terugkom" | "laatste" | null = "dagelijks";
    if (gemist >= 2 && gemist <= 6) kind = gemist % 2 === 0 ? "terugkom" : null;   // om de dag
    else if (gemist === 7) kind = "laatste";
    else if (gemist > 7) kind = null;                                              // stoppen
    if (!kind) continue;
    uit.push({ user: p.user_id.slice(0, 4), kind, laag, ...(await stuur(p.user_id, kind, laag)) });
  }
  return { datum, uur, uit };
}

// "Klopt" vanuit de melding zelf: de service worker stuurt de eenmalige code mee, er is geen inlog nodig
async function antwoord(body: { n?: number; code?: string; antwoord?: string }) {
  if (!body?.n || !body?.code || body.antwoord !== "klopt") return json({ fout: "ongeldig" }, 400);
  const { data: log } = await admin.from("notification_log").select("id, user_id, kind, sent_at, predicted_energy, answer, answer_token").eq("id", body.n).single();
  if (!log || !log.answer_token || log.answer_token !== body.code || log.answer || log.predicted_energy == null) return json({ fout: "verlopen" }, 410);
  if (Date.now() - Date.parse(log.sent_at) > 20 * 3600e3) return json({ fout: "verlopen" }, 410);
  if (log.kind === "test") {                                           // testmelding: niets in je check-ins zetten
    await admin.from("notification_log").update({ answer: "klopt", answered_energy: log.predicted_energy, answered_at: new Date().toISOString(), answer_token: null }).eq("id", log.id);
    return json({ ok: true, test: true });
  }
  const datum = lokaal(new Date(log.sent_at)).datum;
  const { data: rijen } = await admin.from("checkins").select("date, energy, period").eq("user_id", log.user_id).gte("date", plus(datum, -400)).order("date");
  const { data: profiel } = await admin.from("profiles").select("last_period_start, avg_cycle_length").eq("user_id", log.user_id).single();
  const cd = voorspel(profiel ?? { last_period_start: null, avg_cycle_length: 28 }, (rijen ?? []) as Rij[], datum).cd;
  // bestaat er al een rij voor vandaag (bv. toch de hele check-in gedaan)? Dan niets overschrijven
  await admin.from("checkins").upsert({ user_id: log.user_id, date: datum, energy: log.predicted_energy, energy_source: "ochtend_klopt", cycle_day: cd },
    { onConflict: "user_id,date", ignoreDuplicates: true });
  await admin.from("notification_log").update({ answer: "klopt", answered_energy: log.predicted_energy, answered_at: new Date().toISOString(), answer_token: null }).eq("id", log.id);
  return json({ ok: true });
}

// rustmomenten die voorbij zijn: één melding "je rustmoment is klaar" (pg_cron roept dit elke minuut aan als er iets klaarstaat)
async function rustJob() {
  const { data } = await admin.from("rest_sessions").select("id, user_id").is("ended_at", null).is("notified_at", null)
    .lte("ends_at", new Date().toISOString()).limit(50);
  const uit: unknown[] = [];
  for (const r of data ?? []) {
    await admin.from("rest_sessions").update({ notified_at: new Date().toISOString() }).eq("id", r.id);
    uit.push({ rust: r.id, ...(await stuur(r.user_id, "rust", false, `rust=${r.id}`)) });
  }
  return { uit };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ fout: "alleen POST" }, 405);
  const body = await req.json().catch(() => ({}));
  try {
    if (body?.actie === "antwoord") return await antwoord(body);
    // 1) uurlijkse job vanuit pg_cron, beveiligd met een geheim uit de Vault
    const cron = req.headers.get("x-cron-secret");
    if (cron) {
      if (cron !== await geheim("luna_cron_secret")) return json({ fout: "geen toegang" }, 401);
      return json(body?.actie === "rust" ? await rustJob() : await uurJob());
    }
    // 2) testmelding naar jezelf (ingelogde gebruiker)
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: u, error } = await admin.auth.getUser(jwt);
    if (error || !u?.user) return json({ fout: "niet ingelogd" }, 401);
    if (body?.actie === "test") return json(await stuur(u.user.id, "test", false));
    if (body?.actie === "test_ochtend") {                               // de ochtendvraag nu proberen (telt niet mee als echte ochtendvraag)
      const { datum } = lokaal(); const { data: r } = await admin.from("checkins").select("date, energy, period").eq("user_id", u.user.id).gte("date", plus(datum, -400)).order("date");
      const { data: pr } = await admin.from("profiles").select("last_period_start, avg_cycle_length").eq("user_id", u.user.id).single();
      const v0 = voorspel(pr ?? { last_period_start: null, avg_cycle_length: 28 }, (r ?? []) as Rij[], datum);
      const sl = await metSlaap(u.user.id, datum, v0.waarde), v = { ...v0, waarde: sl.waarde };
      return json(await stuur(u.user.id, "test_ochtend", false, `start=energie&v=${v.waarde}&test=1`,
        { titel: "Klopt mijn gok voor vandaag? 🌙", tekst: `${sl.zin}Ik denk dat je vandaag ${woord(v.waarde)} hebt.`, voorspeld: v.waarde, code: nieuweCode() }));
    }
    if (body?.actie === "sleutel") return json({ publicKey: VAPID_PUBLIC });
    return json({ fout: "onbekende actie" }, 400);
  } catch (e) {
    return json({ fout: String((e as Error)?.message ?? e) }, 500);
  }
});
