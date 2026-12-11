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

/* =====================================================================
   CYCLE BUDDY – jouw eigen maatje (dier, naam, kleur, accessoire)
   Eigen lijntekeningen in een losse, handgetekende stijl. Het maatje beweegt mee met je energie:
   rustig: zwaait en kijkt rond · moe: knuffel en een hartje · veel energie: een dansje · rust: slaapt
   ===================================================================== */
const LUNA_KLEUREN = {
  roze:{ l:"Roze", c:"#FDC5D7" }, cyaan:{ l:"Zee", c:"#B9EEF7" }, wit:{ l:"Wolk", c:"#FFFDF8" },
  perzik:{ l:"Perzik", c:"#FFD7C2" }, citroen:{ l:"Citroen", c:"#FFF1A6" }, lila:{ l:"Lila", c:"#E4D8FF" }
};
const LUNA_ACCESSOIRES = { geen:"Niets", muts:"Feestmutsje", sjaal:"Sjaaltje", bril:"Brilletje", bloem:"Bloemetje", strik:"Strikje" };
const INKT = "#2B2326";
/* elk dier: lijf (achter), gezicht, arm/poot/vleugel/staart die zwaait, ankerpunten voor accessoires */
const DIEREN = {
  zeehond:{ l:"Zeehond",
    achter:`<path d="M146 108 C149 98 156 95 159 99 C158 104 153 108 148 110 M149 117 C155 116 159 121 156 127 C152 126 149 122 148 119" class="lijn"/>`,
    lijf:`<path d="M24 118 C20 92 34 62 64 58 C92 55 108 72 116 94 C121 108 132 114 146 108 C152 106 154 112 150 118 C146 126 136 130 122 129 L42 130 C31 130 25 126 24 118 Z"/>`,
    gezicht:`<ellipse cx="63" cy="93" rx="3.4" ry="2.5" fill="${INKT}"/><path d="M56 98 Q59.5 102 63 98 Q66.5 102 70 98" class="lijn dun"/>
      <path d="M44 93 l-9 -2.5 M44 97.5 l-9 1 M82 93 l9 -2.5 M82 97.5 l9 1" class="lijn haar"/>`,
    ogen:[[52,85],[74,85]], wangen:[[45,96],[82,96]],
    arm:`<path d="M60 114 C56 124 47 131 37 130 C40 121 48 114 60 111 Z"/>`, armO:"58px 114px", armMoe:"-38deg",
    kop:[64,57,-8], nek:[66,113,48] },
  otter:{ l:"Otter",
    achter:`<circle cx="59" cy="31" r="7"/><circle cx="101" cy="31" r="7"/><path d="M103 122 C121 125 133 115 138 101 C143 108 139 124 123 132 C114 136 106 134 101 131 Z"/>`,
    lijf:`<path d="M57 70 C47 96 48 125 61 137 L99 137 C112 125 113 96 103 70 Z"/><circle cx="80" cy="52" r="28"/>
      <path d="M63 88 C70 97 77 101 86 101" class="lijn"/><ellipse cx="67" cy="138" rx="10" ry="4"/><ellipse cx="93" cy="138" rx="10" ry="4"/>`,
    gezicht:`<ellipse cx="80" cy="62" rx="14" ry="10" fill="#FFFDF8"/><ellipse cx="80" cy="57.5" rx="4.6" ry="3.3" fill="${INKT}"/>
      <path d="M74 64 Q77 68 80 64 Q83 68 86 64" class="lijn dun"/><path d="M65 60 l-11 -2 M65 64.5 l-11 1 M95 60 l11 -2 M95 64.5 l11 1" class="lijn haar"/>`,
    ogen:[[68,47],[92,47]], wangen:[[60,60],[100,60]],
    arm:`<path d="M100 84 C110 78 118 69 120 59 C125 61 125 70 121 77 C115 87 107 93 100 95 Z"/>`, armO:"100px 90px", armMoe:"-22deg",
    kop:[80,24,0], nek:[80,76,46] },
  koala:{ l:"Koala",
    achter:`<circle cx="46" cy="44" r="20"/><circle cx="46" cy="44" r="10" class="binnen"/><circle cx="114" cy="44" r="20"/><circle cx="114" cy="44" r="10" class="binnen"/>
      <path d="M55 88 C44 111 48 132 60 138 L100 138 C112 132 116 111 105 88 Z"/>`,
    lijf:`<ellipse cx="80" cy="64" rx="36" ry="31"/><ellipse cx="80" cy="120" rx="15" ry="13" class="binnen"/><path d="M62 101 C68 111 76 115 86 115" class="lijn"/>`,
    gezicht:`<ellipse cx="80" cy="70" rx="9" ry="12.5" fill="${INKT}"/><path d="M75 88 Q80 92 85 88" class="lijn dun"/>`,
    ogen:[[63,59],[97,59]], wangen:[[55,77],[105,77]],
    arm:`<path d="M104 100 C114 92 122 82 124 70 C129 72 129 82 124 90 C118 100 110 106 104 108 Z"/>`, armO:"104px 104px", armMoe:"-42deg",
    kop:[80,33,0], nek:[80,93,50] },
  teckel:{ l:"Teckel",
    achter:`<path d="M60 102 v23 q0 4 5 4 h6 q2 0 2 -3 v-24 M80 102 v23 q0 4 5 4 h6 q2 0 2 -3 v-24 M114 102 v23 q0 4 5 4 h6 q2 0 2 -3 v-24 M130 100 v25 q0 4 5 4 h6 q2 0 2 -3 v-25"/>`,
    lijf:`<path d="M46 84 C46 74 54 70 66 70 L126 70 C138 70 144 78 144 88 C144 98 138 104 126 104 L64 104 C52 104 46 96 46 84 Z"/>
      <ellipse cx="29" cy="70" rx="16" ry="9"/><circle cx="52" cy="60" r="19"/>`,
    gezicht:`<circle cx="16" cy="68" r="3.8" fill="${INKT}"/><path d="M20 77 Q27 80 34 77" class="lijn dun"/>
      <path d="M58 44 C71 42 77 55 71 70 C67 74 60 70 60 61 Z" fill="${INKT}" stroke="none"/>`,
    ogen:[[45,56]], wangen:[[40,68]],
    arm:`<path d="M142 82 C151 77 156 67 154 57" class="lijn dik"/>`, armO:"142px 84px", armMoe:"24deg",
    kop:[48,41,-6], nek:[66,74,18] },
  vogel:{ l:"Vogel",
    achter:`<path d="M126 104 L147 94 L141 110 L152 115 L128 121 Z"/><path d="M75 135 v9 M68 145 h13 M96 135 v9 M89 145 h13" class="lijn"/>`,
    lijf:`<path d="M40 96 C40 66 62 48 88 50 C116 52 130 74 128 100 C126 124 106 136 84 136 C58 136 40 122 40 96 Z"/>
      <path d="M84 51 C82 41 88 37 92 41 M89 51 C91 43 97 41 99 47" class="lijn"/>`,
    gezicht:`<path d="M44 80 L25 86 L44 92 Z" fill="#FFC97A"/>`,
    ogen:[[60,76],[80,76]], wangen:[[53,90],[86,91]],
    arm:`<path d="M86 96 C100 89 115 93 119 106 C108 113 94 112 86 104 Z"/>`, armO:"88px 100px", armMoe:"-34deg",
    kop:[86,47,8], nek:[84,100,46] },
};
const DIER_VOLGORDE = ["zeehond","otter","koala","teckel","vogel"];
function mijnLunaVan(m = {}){
  return { naam: (m.naam || "Luna").slice(0, 20), dier: DIEREN[m.dier] ? m.dier : "zeehond",
    kleur: LUNA_KLEUREN[m.kleur] ? m.kleur : "roze", accessoire: LUNA_ACCESSOIRES[m.accessoire] ? m.accessoire : "geen" };
}
let MIJN = mijnLunaVan();
export async function laadMijnLuna() {
  const c = await opslag.get("mascotte"); if (c) MIJN = mijnLunaVan(c);
  try { const s = await sessie(); if (s) { const [p] = await api(`/rest/v1/profiles?select=mascotte&user_id=eq.${s.user_id}`) ?? [];
    if (p?.mascotte) { MIJN = mijnLunaVan(p.mascotte); await opslag.set("mascotte", p.mascotte); } } } catch {}
  return MIJN;
}
export const lunaNaam = () => esc(MIJN.naam);
/* welke beweging past bij je energie (en stemming 1-5, als je die hebt ingevuld) */
export function buddyStaat(energy, mood = null){
  if (energy <= 8) return "slaap";
  if (energy < 40 || (mood != null && mood <= 2)) return "moe";
  if (energy >= 78 && (mood == null || mood >= 4)) return "blij";
  return "rustig";
}
let buddyNr = 0;
export function mascotSVG(energy = 60, m = MIJN, staat = null){
  const d = DIEREN[m.dier] || DIEREN.zeehond, kl = (LUNA_KLEUREN[m.kleur] || LUNA_KLEUREN.roze).c;
  staat = staat || buddyStaat(energy);
  const id = "ruw" + (++buddyNr);
  const [kx, ky, kr] = d.kop, [nx, ny, nw] = d.nek;
  const acc = {
    geen:"",
    muts:`<g transform="translate(${kx} ${ky}) rotate(${kr})"><path d="M-13 2 L0 -26 L13 2 Z" fill="#0CC0DF"/><path d="M-7 -10 l4 2 M2 -16 l3 3 M-2 -4 l5 1" class="lijn dun"/><circle cx="0" cy="-28" r="4.5" fill="#FDC5D7"/></g>`,
    sjaal:`<path d="M${nx-nw/2} ${ny-4} C${nx-nw/4} ${ny+4} ${nx+nw/4} ${ny+4} ${nx+nw/2} ${ny-4} L${nx+nw/2+1} ${ny+5} C${nx+nw/4} ${ny+13} ${nx-nw/4} ${ny+13} ${nx-nw/2-1} ${ny+5} Z" fill="#0CC0DF"/>
      <path d="M${nx+nw/4} ${ny+8} l4 16 l8 -2 l-4 -15" fill="#0CC0DF"/>`,
    bril:`<g class="lijn" fill="none">${d.ogen.map(([x,y]) => `<circle cx="${x}" cy="${y}" r="9.5"/>`).join("")}${d.ogen.length > 1 ? `<path d="M${d.ogen[0][0]+9.5} ${d.ogen[0][1]-1} Q${(d.ogen[0][0]+d.ogen[1][0])/2} ${d.ogen[0][1]-6} ${d.ogen[1][0]-9.5} ${d.ogen[1][1]-1}"/>` : ""}</g>`,
    bloem:`<g transform="translate(${kx-14} ${ky+6})">${[0,72,144,216,288].map(a => `<ellipse rx="4.6" ry="7.2" transform="rotate(${a}) translate(0 -6.5)" fill="#FDC5D7"/>`).join("")}<circle r="4" fill="#FFC97A"/></g>`,
    strik:`<g transform="translate(${kx+12} ${ky+4})"><path d="M0 0 L-12 -7 L-12 7 Z M0 0 L12 -7 L12 7 Z" fill="#0CC0DF"/><circle r="3.4" fill="#0CC0DF"/></g>`,
  }[m.accessoire] || "";
  const oog = d.ogen.map(([x,y]) => `<circle cx="${x}" cy="${y}" r="4.6" fill="${INKT}" stroke="none"/><circle cx="${x+1.6}" cy="${y-1.6}" r="1.3" fill="#fff" stroke="none"/>`).join("");
  const dicht = d.ogen.map(([x,y]) => `<path d="M${x-5} ${y} Q${x} ${y+4} ${x+5} ${y}" class="lijn dun"/>`).join("");
  const blij = d.ogen.map(([x,y]) => `<path d="M${x-5} ${y+2} Q${x} ${y-5} ${x+5} ${y+2}" class="lijn dun"/>`).join("");
  return `<svg class="mascot buddy st-${staat} dier-${m.dier}" viewBox="0 0 160 150" role="img" aria-label="${esc(m.naam)}, ${d.l.toLowerCase()}${staat === "slaap" ? ", slaapt" : staat === "moe" ? ", geeft je een knuffel" : staat === "blij" ? ", danst" : ""}">
    <defs><filter id="${id}" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="2" seed="${buddyNr % 7}"/><feDisplacementMap in="SourceGraphic" scale="2.4"/></filter></defs>
    <ellipse cx="82" cy="142" rx="50" ry="4" fill="rgba(43,35,38,.08)"/>
    <g class="b-heel" filter="url(#${id})" fill="${kl}" stroke="${INKT}" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round">
      ${d.achter}${d.lijf}
      ${d.wangen.map(([x,y]) => `<ellipse cx="${x}" cy="${y}" rx="5.5" ry="3.2" fill="#FF9DBD" stroke="none" opacity=".75"/>`).join("")}
      ${d.gezicht}
      <g class="b-ogen b-open"><g class="b-pupil">${oog}</g></g><g class="b-ogen b-dicht">${dicht}</g><g class="b-ogen b-lach">${blij}</g>
      <g class="b-arm" style="transform-origin:${d.armO};--moe:${d.armMoe}">${d.arm}</g>
      ${acc}
    </g>
    <path class="b-hart" d="M128 38 C128 32 120 30 118 36 C116 30 108 32 108 38 C108 45 118 50 118 50 C118 50 128 45 128 38 Z" fill="#FF7AA8" stroke="${INKT}" stroke-width="2.2"/>
    <g class="b-zzz" fill="none" stroke="${INKT}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M118 34 h9 l-9 10 h9"/><path d="M134 18 h6 l-6 7 h6"/></g>
  </svg>`;
}
