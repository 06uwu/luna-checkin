// Gedeelde code voor de Luna-extensie: inloggen bij Supabase, opslag, en de ingebouwde agent.
export const SUPABASE_URL = "https://weurbutfsocnerrtiipt.supabase.co";
export const SUPABASE_KEY = "sb_publishable_7g1X_S6fpstiluRzMqEKuw_YkCCqfdr"; // publieke sleutel (RLS beschermt de data)
export const APP_URL = "https://06uwu.github.io/luna-checkin/";

export const opslag = {
  async get(k, d = null) { const r = await chrome.storage.local.get(k); return r[k] ?? d; },
  async set(k, v) { await chrome.storage.local.set({ [k]: v }); },
  async weg(k) { await chrome.storage.local.remove(k); },
};
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const pad = (n) => String(n).padStart(2, "0");

/* ---------- inloggen (zelfde account als de app op je telefoon) ---------- */
export async function inloggen(email, wachtwoord) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: wachtwoord }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error_description || d.msg || "Inloggen mislukt. Klopt je e-mail en wachtwoord?");
  await bewaarSessie(d); return d.user;
}
async function bewaarSessie(d) {
  await opslag.set("sessie", { access: d.access_token, refresh: d.refresh_token, verloopt: Date.now() + (d.expires_in ?? 3600) * 1000, user_id: d.user?.id, email: d.user?.email });
}
export async function sessie() {
  const s = await opslag.get("sessie"); if (!s) return null;
  if (s.verloopt - Date.now() > 60_000) return s;
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST", headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: s.refresh }),
  });
  if (!r.ok) { await opslag.weg("sessie"); return null; }
  await bewaarSessie(await r.json()); return opslag.get("sessie");
}
export async function uitloggen() { await opslag.weg("sessie"); }

/* REST-hulp: alleen met een ingelogde gebruiker; zonder login doet de extensie alles lokaal */
export async function api(pad_, { method = "GET", body, prefer } = {}) {
  const s = await sessie(); if (!s) return null;
  const r = await fetch(`${SUPABASE_URL}${pad_}`, {
    method, body: body ? JSON.stringify(body) : undefined,
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access}`, "Content-Type": "application/json", ...(prefer ? { Prefer: prefer } : {}) },
  });
  if (!r.ok) throw new Error(`Serverfout ${r.status}`);
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
export async function log(kind, active_minutes = null) {
  try { const s = await sessie(); if (s) await api("/rest/v1/laptop_events", { method: "POST", body: { user_id: s.user_id, kind, active_minutes } }); } catch {}
}

/* ---------- energie van vandaag (uit je check-ins) voor het live-signaal ---------- */
export async function energieVandaag() {
  try {
    const s = await sessie(); if (!s) return null;
    const vandaag = new Date(), y = new Date(Date.now() - 864e5);
    const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const [c] = await api(`/rest/v1/checkins?select=date,energy,cycle_day&user_id=eq.${s.user_id}&order=date.desc&limit=1`) ?? [];
    const [p] = await api(`/rest/v1/profiles?select=avg_cycle_length,low_energy_mode&user_id=eq.${s.user_id}`) ?? [];
    if (!c) return null;
    const L = p?.avg_cycle_length || 28;
    const dagen = Math.round((Date.parse(ymd(vandaag)) - Date.parse(c.date)) / 864e5);
    const cd = c.cycle_day ? c.cycle_day + dagen : null;
    const recent = c.date >= ymd(y);
    const laag = p?.low_energy_mode === "aan" || (p?.low_energy_mode !== "uit" &&
      ((recent && c.energy != null && c.energy < 40) || (cd != null && (cd <= 2 || (cd >= L - 3 && cd <= L + 7)))));
    return { energie: recent ? c.energy : null, cd, laag, reden: recent && c.energy < 40 ? "je energie was laag" : cd != null && cd <= 2 ? "je bent net ongesteld" : laag ? "je menstruatie komt eraan" : null };
  } catch { return null; }
}

/* ---------- de agent: beginnetje maken (AI als die aanstaat, anders ingebouwd) ---------- */
export async function beginnetje({ taak, soort, gebleven, volgende, tekst }) {
  try {
    const s = await sessie();
    if (s) {
      const r = await fetch(`${SUPABASE_URL}/functions/v1/luna-chat`, {
        method: "POST", headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access}`, "Content-Type": "application/json" },
        body: JSON.stringify({ modus: "beginnetje", taak, soort, gebleven, volgende, tekst: tekst || "" }),
      });
      const d = await r.json();
      if (r.ok && !d.geen_ai && Array.isArray(d.stappen) && d.stappen.length) return { ...d, bron: "ai" };
    }
  } catch {}
  return ingebouwdBeginnetje(taak, soort, gebleven, volgende, tekst);
}
export const schoneTitel = (t) => String(t || "")
  .replace(/\s[-–|]\s(Google (Docs|Documenten|Spreadsheets|Presentaties|Sheets|Slides)|Figma|Canva|Notion|Microsoft Word|Word|Excel|PowerPoint|Gmail|Outlook|Miro|FigJam).*$/i, "")
  .replace(/^\(\d+\)\s*/, "").trim().slice(0, 80);
export function soortVan(t) {
  t = String(t || "").toLowerCase();
  if (/presentatie|pitch|tentamen|deadline|demo|verdediging/.test(t)) return "intensief";
  if (/ontwerp|design|figma|schets|prototype|canva|brainstorm|schrijven|verslag|essay/.test(t)) return "creatief";
  if (/mail|gmail|outlook|administratie|uren|factuur|nakijken|afronden/.test(t)) return "detail";
  return "overig";
}
export function tekstAnalyse(tekst) {
  const regels = String(tekst || "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
  if (!regels.length) return null;
  const koppen = regels.filter((r) => r.length < 70 && !/[.!?:;,]$/.test(r) && /^[A-Z0-9#]/.test(r));
  const alineas = regels.filter((r) => r.length >= 70 || /[.!?]$/.test(r));
  const laatste = alineas[alineas.length - 1] || regels[regels.length - 1];
  const zinnen = laatste.split(/(?<=[.!?])\s+/);
  return { kop: koppen[koppen.length - 1]?.replace(/^#+\s*/, "") || null, laatsteZin: zinnen[zinnen.length - 1].slice(-160),
    woorden: String(tekst).split(/\s+/).filter(Boolean).length, onaf: !/[.!?]["”’)]?$/.test(laatste) };
}
export function ingebouwdBeginnetje(taak, soort, gebleven, volgende, tekst = "") {
  const t = String(taak).toLowerCase(); let stappen, opzet;
  const an = tekstAnalyse(tekst);
  if (/presentatie|pitch|demo|verdediging|slides|dia/.test(t)) {
    stappen = ["Schrijf in één zin wat mensen moeten onthouden", "Kies 3 hoofdpunten", "Geef elk punt één dia-titel", "Zoek bij één punt een voorbeeld of plaatje"];
    opzet = `Kernboodschap: [in één zin]\n\nDia 1 – Titel + waarom dit belangrijk is\nDia 2 – [hoofdpunt 1]\nDia 3 – [hoofdpunt 2]\nDia 4 – [hoofdpunt 3]\nDia 5 – Afsluiting`;
  } else if (/mail|gmail|outlook|bericht|reageren/.test(t)) {
    stappen = ["Bepaal in één zin wat je wilt bereiken", "Schrijf de vraag of het verzoek op", "Lees één keer terug en verstuur"];
    opzet = `Onderwerp: [kort en duidelijk]\n\nHoi [naam],\n\n[Waarom ik je mail, in één zin.]\n\n[Wat ik van je vraag.]\n\nGroetjes,\n[jouw naam]`;
  } else if (/verslag|essay|schrijven|tekst|rapport|biografie|rationale|docs|notion|word/.test(t)) {
    stappen = ["Lees de laatste alinea terug", "Schrijf 3 kopjes voor wat nog moet", "Vul het makkelijkste kopje eerst, slordig mag"];
    opzet = `Wat er nog moet:\n1. [kopje] – [kernzin]\n2. [kopje] – [kernzin]\n3. [kopje] – [kernzin]`;
  } else if (/ontwerp|design|figma|canva|schets|prototype|wireframe/.test(t)) {
    stappen = ["Bekijk je laatste versie 2 minuten zonder iets te veranderen", "Noteer 3 dingen die nog niet kloppen", "Pak het kleinste punt eerst"];
    opzet = `Checklist:\n☐ [punt 1 dat nog niet klopt]\n☐ [punt 2]\n☐ [punt 3]\n☐ Screenshot maken voor je proces`;
  } else {
    stappen = ["Lees terug waar je gebleven was", "Doe één kleine stap van 10 minuten", "Check daarna even bij jezelf: gaat het nog?"];
    opzet = `Taak: ${taak}\n☐ [kleine stap 1]\n☐ [kleine stap 2]\n☐ [kleine stap 3]`;
  }
  if (an) {
    stappen = [an.onaf ? `Maak je laatste zin af: “…${an.laatsteZin.slice(-60)}”` : `Lees je laatste alinea terug${an.kop ? ` (bij “${an.kop}”)` : ""}`, ...stappen.slice(1, 3)];
    opzet = `Je tekst tot nu toe: ${an.woorden} woorden.${an.kop ? `\nJe zit in het deel: ${an.kop}` : ""}\nHier hield je op: “…${an.laatsteZin}”\n\n` + opzet;
  }
  if (volgende) stappen = [volgende, ...stappen.slice(0, 3)];
  if (gebleven) opzet = `Je was gebleven bij: ${gebleven}\n\n` + opzet;
  return { stappen, beginnetje: opzet, bron: "ingebouwd" };
}
export const rustDuurAdvies = (e) => (e == null ? 20 : e < 30 ? 30 : e < 50 ? 20 : 10);

/* ---------- jouw Luna (zelfde poppetje en instellingen als in de app) ---------- */
export const LUNA_KLEUREN = { lavendel:[183,169,217], salie:[160,192,170], perzik:[236,183,158], oker:[226,192,126], moerbei:[201,138,168], wolk:[166,189,217] };
let MIJN = { naam: "Luna", kleur: "lavendel", accessoire: "geen" };
export async function laadMijnLuna() {
  const c = await opslag.get("mascotte"); if (c) MIJN = { ...MIJN, ...c };
  try { const s = await sessie(); if (s) { const [p] = await api(`/rest/v1/profiles?select=mascotte&user_id=eq.${s.user_id}`) ?? [];
    if (p?.mascotte) { MIJN = { ...MIJN, ...p.mascotte }; await opslag.set("mascotte", MIJN); } } } catch {}
  return MIJN;
}
export const lunaNaam = () => esc(MIJN.naam || "Luna");
export function mascotSVG(energy = 60, m = MIJN) {
  const e = Math.max(0, Math.min(100, energy)) / 100;
  const [r, g, b] = LUNA_KLEUREN[m.kleur] || LUNA_KLEUREN.lavendel, grijs = [150, 145, 160], t = (1 - e) * .38;
  const mix = (a, z) => Math.round(a + (z - a) * t);
  const col = `rgb(${mix(r, grijs[0])},${mix(g, grijs[1])},${mix(b, grijs[2])})`, licht = `rgba(255,255,255,${.28 + .2 * e})`;
  const sy = 0.8 + 0.2 * e, lid = 7.5 * (1 - e), smile = -1 + 12 * e, wang = e > .55 ? .5 : 0, dy = 9 * (1 - e);
  const acc = {
    muts: `<path d="M44 40 C50 14 96 6 122 20 C112 22 104 30 100 40 Z" fill="#3E3355"/><path d="M44 40 C62 33 86 33 106 40" stroke="#F0EFF2" stroke-width="6" stroke-linecap="round" fill="none"/><circle cx="124" cy="19" r="7" fill="#F0EFF2"/>`,
    speld: `<path d="M104 26 a12 12 0 1 0 10 18 a9 9 0 1 1 -10 -18 Z" fill="#D8B25A"/>`,
    sjaal: `<path d="M30 96 C55 108 95 108 120 96 L122 106 C96 118 54 118 28 106 Z" fill="#7A2E55"/><path d="M96 104 l6 22 l10 -3 l-5 -20 Z" fill="#7A2E55"/>`,
    bril: `<g fill="none" stroke="#231B2E" stroke-width="2.6"><circle cx="58" cy="${70 + dy}" r="12"/><circle cx="92" cy="${70 + dy}" r="12"/><path d="M70 ${69 + dy} Q75 ${65 + dy} 80 ${69 + dy}"/></g>`,
    bloem: `<g transform="translate(46 34)">${[0, 72, 144, 216, 288].map((a) => `<ellipse rx="5" ry="8" transform="rotate(${a}) translate(0 -7)" fill="#F7F3F8"/>`).join("")}<circle r="4.5" fill="#D8B25A"/></g>`,
  }[m.accessoire] || "";
  return `<svg class="mascot" viewBox="0 0 150 130" role="img" aria-label="${esc(m.naam || "Luna")}">
    <ellipse cx="75" cy="123" rx="${42 + 6 * (1 - e)}" ry="4.5" fill="rgba(35,27,46,.10)"/>
    <g class="lijf"><g transform="translate(75 120) scale(1 ${sy}) translate(-75 -120)">
      <path d="M75 18 C112 18 128 52 128 82 C128 108 106 120 75 120 C44 120 22 108 22 82 C22 52 38 18 75 18Z" fill="${col}"/>
      <path d="M52 34 C60 25 76 22 88 24" stroke="${licht}" stroke-width="6" fill="none" stroke-linecap="round"/></g>
    <g transform="translate(0 ${dy})">
      <ellipse cx="58" cy="70" rx="6.5" ry="7.5" fill="#231B2E"/><ellipse cx="92" cy="70" rx="6.5" ry="7.5" fill="#231B2E"/>
      <circle cx="60.3" cy="67" r="2" fill="#fff"/><circle cx="94.3" cy="67" r="2" fill="#fff"/>
      <rect x="49" y="61" width="18" height="${lid}" fill="${col}"/><rect x="83" y="61" width="18" height="${lid}" fill="${col}"/>
      <ellipse cx="45" cy="84" rx="6.5" ry="3.6" fill="#fff" opacity="${wang}"/><ellipse cx="105" cy="84" rx="6.5" ry="3.6" fill="#fff" opacity="${wang}"/>
      <path d="M65 88 Q75 ${88 + smile} 85 88" stroke="#231B2E" stroke-width="3.2" fill="none" stroke-linecap="round"/></g>${acc}</g></svg>`;
}
