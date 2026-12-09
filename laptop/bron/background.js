// Achtergrond van Luna op je laptop:
// 1) live-signaal: telt hoe lang je achter elkaar actief bent (alleen tijd, niet wát je doet)
//    en geeft een zacht seintje als je lang zonder pauze werkt;
// 2) rustmoment: houdt je taak en tabbladen vast, laat de agent een beginnetje maken, en meldt als de rust klaar is.
import { opslag, api, sessie, log, energieVandaag, beginnetje, soortVan, schoneTitel, rustDuurAdvies } from "./shared.js";

const PAUZE_MIN = 5;              // zo lang niets doen telt als pauze
const STANDAARD_DREMPEL = 90;     // minuten werken zonder pauze voor een seintje
const LAAG_DREMPEL = 60;          // op dagen met lage energie eerder

chrome.runtime.onInstalled.addListener(async () => {
  chrome.idle.setDetectionInterval(PAUZE_MIN * 60);
  chrome.alarms.create("tik", { periodInMinutes: 1 });
  if (!(await opslag.get("instellingen"))) await opslag.set("instellingen", { seintjes: true, drempel: STANDAARD_DREMPEL });
  await opslag.set("werk", { start: Date.now(), laatsteSeintje: 0, uitstelTot: 0 });
});
chrome.runtime.onStartup.addListener(async () => {
  chrome.idle.setDetectionInterval(PAUZE_MIN * 60);
  chrome.alarms.create("tik", { periodInMinutes: 1 });
  await opslag.set("werk", { start: Date.now(), laatsteSeintje: 0, uitstelTot: 0 });
});

/* ---------- 1. live-signaal ---------- */
chrome.idle.onStateChanged.addListener(async (staat) => {
  const werk = (await opslag.get("werk")) ?? { start: Date.now(), laatsteSeintje: 0, uitstelTot: 0 };
  if (staat === "idle" || staat === "locked") {
    const min = Math.round((Date.now() - werk.start) / 60000) - PAUZE_MIN;
    if (min >= 15) log("pauze", min);
    werk.pauze = true;
  } else if (staat === "active" && werk.pauze) {
    werk.start = Date.now(); werk.pauze = false;    // na een pauze begint de teller opnieuw
  }
  await opslag.set("werk", werk);
  // terug achter je laptop na je rustmoment? dan staat je debrief meteen voor je klaar
  if (staat === "active") { const r = await opslag.get("rust"); if (r && r.ends <= Date.now()) openRustTab(); }
});
let energieCache = { t: 0, v: null };
async function energie() {
  if (Date.now() - energieCache.t > 30 * 60000) energieCache = { t: Date.now(), v: await energieVandaag() };
  return energieCache.v;
}
chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name === "rustKlaar") return rustKlaar();
  if (a.name !== "tik") return;
  const [werk, inst, rust] = await Promise.all([opslag.get("werk"), opslag.get("instellingen"), opslag.get("rust")]);
  if (!werk || werk.pauze || !inst?.seintjes || rust) return;
  const staat = await chrome.idle.queryState(PAUZE_MIN * 60);
  if (staat !== "active") return;
  const min = Math.round((Date.now() - werk.start) / 60000);
  const e = await energie();
  const drempel = e?.laag ? Math.min(LAAG_DREMPEL, inst.drempel) : inst.drempel;
  if (min < drempel || Date.now() < werk.uitstelTot || Date.now() - werk.laatsteSeintje < 60 * 60000) return;
  werk.laatsteSeintje = Date.now(); await opslag.set("werk", werk);
  chrome.notifications.create("seintje", {
    type: "basic", iconUrl: "icon-128.png", title: "Even rusten? 🌿", priority: 1, requireInteraction: true,
    message: `Je werkt al ${min} minuten zonder pauze${e?.reden ? `, en ${e.reden}` : ""}. Ik hou je taak vast als je even weggaat.`,
    buttons: [{ title: "Rustmoment starten" }, { title: "Over 20 minuten" }],
  });
  log("seintje", min);
});
chrome.notifications.onButtonClicked.addListener(async (id, knop) => {
  chrome.notifications.clear(id);
  if (id === "seintje") {
    const werk = await opslag.get("werk"); const min = Math.round((Date.now() - werk.start) / 60000);
    if (knop === 0) { log("seintje_rust", min); snelStart({}); }       // één tik: meteen rusten
    else { log("seintje_later", min); werk.uitstelTot = Date.now() + 20 * 60000; werk.laatsteSeintje = 0; await opslag.set("werk", werk); }
  }
  if (id === "rustklaar") openRustTab();
});
chrome.notifications.onClosed.addListener(async (id, doorGebruiker) => {
  if (id === "seintje" && doorGebruiker) { const w = await opslag.get("werk"); log("seintje_weg", Math.round((Date.now() - w.start) / 60000)); }
});
chrome.notifications.onClicked.addListener((id) => { chrome.notifications.clear(id); if (id === "rustklaar") openRustTab(); });

/* ---------- 2. rustmoment ---------- */
async function openRustTab() {
  const r = await opslag.get("rust");
  if (r?.rustTab) { try { const t = await chrome.tabs.update(r.rustTab, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); return; } catch {} }
  const t = await chrome.tabs.create({ url: chrome.runtime.getURL("rust.html") });
  if (r) { r.rustTab = t.id; await opslag.set("rust", r); }
}
async function rustKlaar() {
  chrome.notifications.create("rustklaar", { type: "basic", iconUrl: "icon-128.png", title: "Je rustmoment is klaar 🌿",
    message: "Ik heb je taak vastgehouden. Kijk maar wanneer je er klaar voor bent.", priority: 2 });
  chrome.runtime.sendMessage({ type: "rustKlaar" }).catch(() => {});
}
/* één tik: Luna zoekt zelf uit waar je mee bezig was */
async function snelStart({ tabId = null }) {
  const inst = (await opslag.get("instellingen")) ?? {};
  const [actief] = tabId ? [await chrome.tabs.get(tabId).catch(() => null)] : await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const alle = actief ? await chrome.tabs.query({ windowId: actief.windowId }) : [];
  const tabs = alle.filter((x) => x.url && /^https?:/.test(x.url)).map((x) => ({ id: x.id, url: x.url, titel: x.title, icoon: x.favIconUrl || "" }));
  let tekst = "", tekstSoort = "geen";
  if (actief?.id && /^https?:/.test(actief.url || "") && inst.meelezen !== false) {
    try {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: actief.id }, func: () => {
        const sel = String(getSelection()?.toString() || "").trim();
        if (sel) return { soort: "selectie", tekst: sel };
        const el = document.querySelector("main, article, [role=main], .notion-page-content") || document.body;
        return { soort: "pagina", tekst: (el?.innerText || "").trim() };
      } });
      if (r?.result?.tekst) { tekst = r.result.tekst.slice(-6000); tekstSoort = r.result.soort; }
    } catch {}   // geen toegang (bijv. na een seintje): dan alleen titel en tabbladen
  }
  const e = await energieVandaag();
  const taak = schoneTitel(actief?.title || "") || "Mijn werk";
  return startRust({ taak, soort: soortVan(taak), gebleven: "", volgende: "", energie: e?.energie ?? null,
    minuten: rustDuurAdvies(e?.energie ?? null), agent: true, tekst, tekstSoort, tabs, wegzetten: false, snel: true });
}

async function startRust(d) {
      const ends = Date.now() + d.minuten * 60000;
      const r = { ...d, start: Date.now(), ends, beginnetje: null, id: null };
      // database: alleen duur, energie en soort taak (geen titels, tabbladen of tekst)
      try {
        const s = await sessie();
        if (s) {
          const [rij] = await api("/rest/v1/rest_sessions", { method: "POST", prefer: "return=representation", body: {
            user_id: s.user_id, planned_minutes: d.minuten, ends_at: new Date(ends).toISOString(), energy_before: d.energie,
            task_captured: true, task_category: d.soort, bron: "laptop", tekst_gedeeld: d.tekstSoort, tabs_vastgehouden: d.tabs.length } });
          r.id = rij?.id ?? null;
        }
      } catch {}
      await opslag.set("rust", r);
      chrome.alarms.create("rustKlaar", { when: ends });
      const tab = await chrome.tabs.create({ url: chrome.runtime.getURL("rust.html"), active: true });
      r.rustTab = tab.id; await opslag.set("rust", r);
      // tabbladen even wegzetten (ze komen terug in de debrief)
      if (d.wegzetten) { const ids = d.tabs.map((t) => t.id).filter((id) => id !== tab.id); if (ids.length) await chrome.tabs.remove(ids).catch(() => {}); }
      // de agent werkt terwijl jij rust
      if (d.agent) {
        const b = await beginnetje({ taak: d.taak, soort: d.soort, gebleven: d.gebleven, volgende: d.volgende, tekst: d.tekst });
        const nu = await opslag.get("rust"); if (nu && nu.start === r.start) { nu.beginnetje = b; await opslag.set("rust", nu); }
        chrome.runtime.sendMessage({ type: "beginnetjeKlaar" }).catch(() => {});
      }
}

chrome.runtime.onMessage.addListener((msg, _s, antwoord) => {
  (async () => {
    if (msg.type === "startRust") { startRust(msg.data); antwoord({ ok: true }); }
    if (msg.type === "snelStart") { snelStart({ tabId: msg.tabId }); antwoord({ ok: true }); }
    if (msg.type === "notitie") {
      const r = await opslag.get("rust"); if (r) { Object.assign(r, msg.data, { opnieuw: true }); await opslag.set("rust", r); }
      antwoord({ ok: true });
    }
    if (msg.type === "eindRust") {
      const r = await opslag.get("rust");
      try { if (r?.id) await api(`/rest/v1/rest_sessions?id=eq.${r.id}`, { method: "PATCH", body: { ended_at: new Date().toISOString(), energy_after: msg.energie, outcome: msg.uitkomst, beginnetje_bron: r.beginnetje?.bron ?? null } }); } catch {}
      if (msg.tabsTerug && r?.wegzetten) for (const t of r.tabs) await chrome.tabs.create({ url: t.url, active: false }).catch(() => {});
      if (msg.uitkomst === "later" || msg.uitkomst === "gestopt") {
        const lijst = (await opslag.get("later")) ?? [];
        lijst.push({ taak: r?.taak, gebleven: r?.gebleven, tabs: r?.tabs ?? [], beginnetje: r?.beginnetje, wanneer: Date.now() });
        await opslag.set("later", lijst.slice(-10));
      }
      chrome.alarms.clear("rustKlaar");
      await opslag.weg("rust");
      await opslag.set("werk", { start: Date.now(), laatsteSeintje: Date.now(), uitstelTot: 0 });   // na rust begint de teller opnieuw
      antwoord({ ok: true });
    }
  })();
  return true;
});
