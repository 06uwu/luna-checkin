// Luna-herinneringen: stuurt elk uur (via pg_cron) een vriendelijke herinnering
// aan wie haar check-in van vandaag nog niet heeft ingevuld, op het tijdstip dat ze zelf koos.
// Best practice uit onderzoek: zelf gekozen tijd, max. 1 per dag, nooit als je al hebt ingevuld,
// minder vaak als je een paar dagen mist, en na een week helemaal stoppen (geen gezeur).
// Ook: ingelogde gebruiker kan een testmelding naar zichzelf sturen ({actie:"test"}).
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

const TEKST = {
  dagelijks: ["Hoe was je dag? 🌙", "Je check-in kost ongeveer een minuut."],
  dagelijks_laag: ["Zware dag gehad? 💛", "Alleen je energie invullen is vandaag ook genoeg."],
  terugkom: ["Fijn als je weer even invult 🌙", "Geen zorgen dat je een paar dagen hebt gemist. Vandaag weer meedoen kan gewoon."],
  laatste: ["Ik laat je even met rust 💛", "Ik stuur je geen herinneringen meer tot je zelf weer een check-in doet. Je bent altijd welkom."],
  test: ["Zo ziet mijn herinnering eruit 🌙", "Tik hierop om naar je check-in te gaan."],
  rust: ["Je rustmoment is klaar 🌿", "Ik heb je taak vastgehouden en alvast een beginnetje gemaakt. Kijk maar wanneer je er klaar voor bent."],
};

async function stuur(userId: string, kind: keyof typeof TEKST | "dagelijks", laag: boolean, extraUrl = "") {
  const { data: subs } = await admin.from("push_subscriptions").select("*").eq("user_id", userId);
  if (!subs?.length) return { verzonden: 0 };
  const sleutel = kind === "dagelijks" && laag ? "dagelijks_laag" : kind;
  const { data: log } = await admin.from("notification_log").insert({ user_id: userId, kind, low_energy: laag }).select("id").single();
  const url = extraUrl ? `${APP}?n=${log?.id ?? ""}&${extraUrl}` : `${APP}?n=${log?.id ?? ""}&start=${laag ? "snel" : "checkin"}`;
  let best = 0;
  for (const s of subs) {
    let status = 0;
    try { status = await sendPush(s, { title: TEKST[sleutel][0], body: TEKST[sleutel][1], url, tag: "luna-checkin" }, await getVapid()); } catch (_) { status = -1; }
    if (status === 404 || status === 410) await admin.from("push_subscriptions").delete().eq("id", s.id);
    else if (status >= 200 && status < 300) await admin.from("push_subscriptions").update({ last_ok_at: new Date().toISOString() }).eq("id", s.id);
    best = Math.max(best, status);
  }
  if (log?.id) await admin.from("notification_log").update({ status: best }).eq("id", log.id);
  return { verzonden: subs.length, status: best };
}

async function uurJob() {
  const { datum, uur } = lokaal();
  const { data: profielen } = await admin.from("profiles").select("user_id, reminder_time, low_energy_mode, avg_cycle_length, created_at").eq("reminder_on", true);
  const uit: unknown[] = [];
  for (const p of profielen ?? []) {
    if (Number(p.reminder_time.slice(0, 2)) !== uur) continue;
    const { data: laatste } = await admin.from("checkins").select("date, energy, cycle_day").eq("user_id", p.user_id).order("date", { ascending: false }).limit(1);
    const lc = laatste?.[0];
    if (lc?.date === datum) continue;                                   // al ingevuld: niets sturen
    const { data: vandaag } = await admin.from("notification_log").select("id").eq("user_id", p.user_id).neq("kind", "test")
      .gte("sent_at", new Date(Date.now() - 20 * 3600e3).toISOString()).limit(1);
    if (vandaag?.length) continue;                                      // max 1 per dag
    const gemist = dagenTussen(lc?.date ?? String(p.created_at).slice(0, 10), datum) - 1; // dagen zonder check-in vóór vandaag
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
    if (body?.actie === "sleutel") return json({ publicKey: VAPID_PUBLIC });
    return json({ fout: "onbekende actie" }, 400);
  } catch (e) {
    return json({ fout: String((e as Error)?.message ?? e) }, 500);
  }
});
