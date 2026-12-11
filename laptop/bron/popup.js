// Pop-up van Luna op je laptop: inloggen, status, en "Ik ga rusten".
import { opslag, sessie, inloggen, uitloggen, esc, mascotSVG, laadMijnLuna, lunaNaam, APP_URL, schoneTitel, rustDuurAdvies, energieVandaag } from "./shared.js";
import { toonFormulier, werkTabs } from "./formulier.js";
const app = document.getElementById("app");

async function start() {
  const [s, rust, werk, inst, demo] = await Promise.all([sessie(), opslag.get("rust"), opslag.get("werk"), opslag.get("instellingen"), opslag.get("demo")]);
  if (!s && !demo) return toonLogin();
  if (rust) return toonLopend(rust);
  const min = werk && !werk.pauze ? Math.round((Date.now() - werk.start) / 60000) : 0;
  const later = (await opslag.get("later")) ?? [];
  app.innerHTML = `<div id="form"></div>
    ${later.length ? `<div class="card"><b>Voor later bewaard</b>${later.map((l, i) => `
      <div class="stat"><span>${esc(l.taak)}${l.gebleven ? `<br><span class="small muted">Gebleven bij: ${esc(l.gebleven).slice(0, 60)}</span>` : ""}</span>
      <span style="white-space:nowrap">${l.tabs?.length ? `<button class="textbtn" data-open="${i}">Tabbladen openen</button>` : ""}<button class="textbtn" data-klaar="${i}">Klaar</button></span></div>`).join("")}</div>` : ""}
    <details class="disclose"><summary><span>Instellingen<span class="st">Nu ${min} min achter elkaar aan het werk</span></span></summary><div class="in">
      <label class="stat" style="border-top:0"><span>Seintje na lang werken</span><span><input type="checkbox" id="sj" ${inst?.seintjes !== false ? "checked" : ""} aria-label="Seintje aan"> na <input type="number" id="dr" value="${inst?.drempel ?? 90}" min="30" max="240" step="15" aria-label="Minuten" style="width:64px;padding:4px 6px"> min</span></label>
      <p class="small muted" style="margin:2px 0 6px">Ik tel alleen hoelang je achter elkaar actief bent, niet wát je doet. Op dagen met weinig energie geef ik eerder een seintje (na 60 min).</p>
      <label class="stat"><span>Meelezen met je tabblad als je gaat rusten</span><input type="checkbox" id="ml" ${inst?.meelezen !== false ? "checked" : ""}></label>
      <div class="stat"><span class="small muted">${s ? `Ingelogd als ${esc(s.email)}` : "Demo: niets wordt opgeslagen"}</span><button class="textbtn" id="uit">${s ? "Uitloggen" : "Inloggen"}</button></div>
    </div></details>`;
  document.getElementById("sj").onchange = (e) => opslag.set("instellingen", { ...(inst ?? {}), seintjes: e.target.checked, drempel: +document.getElementById("dr").value || 90 });
  document.getElementById("dr").onchange = (e) => opslag.set("instellingen", { ...(inst ?? {}), seintjes: document.getElementById("sj").checked, drempel: Math.max(30, +e.target.value || 90) });
  app.querySelectorAll("[data-open]").forEach((b) => (b.onclick = () => later[+b.dataset.open].tabs.forEach((t) => chrome.tabs.create({ url: t.url, active: false }))));
  app.querySelectorAll("[data-klaar]").forEach((b) => (b.onclick = async () => { later.splice(+b.dataset.klaar, 1); await opslag.set("later", later); start(); }));
  document.getElementById("ml").onchange = async (e) => opslag.set("instellingen", { ...((await opslag.get("instellingen")) ?? {}), meelezen: e.target.checked });
  document.getElementById("uit").onclick = async () => { await uitloggen(); await opslag.weg("demo"); start(); };
  // wat je nu open hebt: titel van het actieve tabblad + wat je geselecteerd hebt (alleen dit moment, via activeTab)
  const [actief] = await chrome.tabs.query({ active: true, currentWindow: true });
  let selectie = "";
  try {
    if (actief?.id && /^https?:/.test(actief.url || "")) {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: actief.id }, func: () => String(getSelection()?.toString() || "") });
      selectie = (r?.result || "").trim();
    }
  } catch {}
  // één tik: Luna regelt de rest. Zelf invullen kan, maar hoeft niet.
  const tabs = await werkTabs(), e = await energieVandaag(), minuten = rustDuurAdvies(e?.energie ?? null);
  const titel = schoneTitel(actief?.title || "") || "je werk";
  const form = document.getElementById("form");
  form.innerHTML = `<div class="head">${mascotSVG(30)}<div class="bubble">Moe? Eén tik, dan neem ik het over.</div></div>
    <button class="btn groot" id="snel" style="margin-top:14px">Ik ga rusten</button>
    <p class="small muted" style="margin:8px 2px 0">Ik hou <b style="color:var(--ink)">${esc(titel)}</b> vast${tabs.length > 1 ? ` en je ${tabs.length} tabbladen` : ""}, ${inst?.meelezen !== false ? "lees mee waar je was, " : ""}en maak een beginnetje. Rust: ${minuten} min${e?.energie != null ? " (op basis van je energie)" : ""}.</p>
    <button class="textbtn block" id="zelf" style="margin-top:4px">Liever zelf invullen</button>`;
  document.getElementById("snel").onclick = async () => { document.getElementById("snel").disabled = true; await chrome.runtime.sendMessage({ type: "snelStart", tabId: actief?.id }); window.close(); };
  document.getElementById("zelf").onclick = () => toonFormulier(form, { selectie, tabs, actieveTitel: actief?.title || "" });
}

function toonLogin() {
  app.innerHTML = `<div class="head">${mascotSVG(70)}<div class="bubble">Hoi! Log in met je Luna-account, hetzelfde als op je telefoon.</div></div>
    <label class="field" for="em">E-mail</label><input id="em" type="email" autocomplete="email">
    <label class="field" for="pw">Wachtwoord</label><input id="pw" type="password" autocomplete="current-password">
    <p class="error hidden" id="err" role="alert"></p>
    <button class="btn" id="in" style="margin-top:14px">Inloggen</button>
    <button class="textbtn block" id="demo" style="margin-top:4px">Eerst proberen zonder account</button>
    <p class="small muted center" style="margin-top:6px">Nog geen account? Maak er een in de app: <a class="link" href="${APP_URL}" target="_blank">Luna op je telefoon</a>.</p>`;
  document.getElementById("in").onclick = async () => {
    const b = document.getElementById("in"); b.disabled = true;
    try { await inloggen(document.getElementById("em").value.trim(), document.getElementById("pw").value); start(); }
    catch (e) { const el = document.getElementById("err"); el.textContent = e.message; el.classList.remove("hidden"); b.disabled = false; }
  };
  document.getElementById("demo").onclick = async () => { await opslag.set("demo", true); start(); };
}

function toonLopend(r) {
  const rest = Math.max(0, r.ends - Date.now());
  app.innerHTML = `<div class="head">${mascotSVG(5)}<div class="bubble">${rest ? `Je rustmoment loopt nog ${Math.ceil(rest / 60000)} min. Ik hou <b>${esc(r.taak)}</b> vast.` : "Je rustmoment is klaar. Je debrief staat klaar."}</div></div>
    <button class="btn ${rest ? "secondary" : ""}" id="open" style="margin-top:14px">${rest ? "Naar het rust-scherm" : "Naar je debrief"}</button>`;
  document.getElementById("open").onclick = async () => {
    if (r.rustTab) { try { await chrome.tabs.update(r.rustTab, { active: true }); window.close(); return; } catch {} }
    chrome.tabs.create({ url: chrome.runtime.getURL("rust.html") }); window.close();
  };
}
laadMijnLuna().finally(start);
