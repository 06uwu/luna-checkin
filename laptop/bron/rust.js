// Rust-scherm: timer tijdens het rusten, daarna de debrief met je taak, tabbladen en het beginnetje.
import { opslag, esc, mascotSVG, pad, ingebouwdBeginnetje } from "./shared.js";
import { toonFormulier, werkTabs } from "./formulier.js";
const app = document.getElementById("app");
let tik = null;

async function start() {
  const r = await opslag.get("rust");
  if (!r) {
    if (new URLSearchParams(location.search).has("nieuw")) {          // na een seintje: formulier hier tonen
      app.innerHTML = `<div class="card" id="form"></div>`;
      const tabs = (await werkTabs()).filter((t) => !t.url.startsWith("chrome-extension:"));
      return toonFormulier(document.getElementById("form"), { tabs });
    }
    app.innerHTML = `<div class="groot">${mascotSVG(60)}</div><p style="text-align:center">Er loopt geen rustmoment. Klik op Luna in je werkbalk als je even wilt rusten.</p>`;
    return;
  }
  if (r.ends > Date.now()) toonTimer(r); else toonDebrief(r);
}

function toonTimer(r) {
  clearInterval(tik);
  app.innerHTML = `<div class="bubble groot">Laptop even dicht, niets op een scherm. Ik hou <b>${esc(r.taak)}</b> vast. 🌿</div>
    <div class="groot">${mascotSVG(5)}</div>
    <div class="klok" id="klok">–</div>
    <div class="ademen" title="Adem mee: in als de bol groter wordt, uit als hij kleiner wordt"></div>
    <p class="small muted" style="text-align:center">Adem mee met het bolletje: 4 tellen in, 6 tellen uit.</p>
    <p class="small" id="agst" style="text-align:center;color:#2F6B52"></p>
    <p class="small muted" style="text-align:center">${r.tabs?.length ? `${r.tabs.length === 1 ? "Je tabblad" : `${r.tabs.length} tabbladen`} ${r.wegzetten ? (r.tabs.length === 1 ? "staat even weg" : "staan even weg") : (r.tabs.length === 1 ? "wordt vastgehouden" : "worden vastgehouden")}. ` : ""}Je krijgt een melding als je rust klaar is.</p>
    <button class="btn secondary" id="terug" style="max-width:260px;margin:18px auto 0">Ik ben er al weer</button>`;
  const update = async () => {
    const nu = await opslag.get("rust"); if (!nu) return start();
    const rest = Math.max(0, nu.ends - Date.now());
    document.getElementById("klok").textContent = `${Math.floor(rest / 60000)}:${pad(Math.floor(rest / 1000) % 60)}`;
    document.getElementById("agst").textContent = !nu.agent ? "" : nu.beginnetje ? "✓ Ik heb alvast een beginnetje voor je klaargezet." : "Ik maak intussen een beginnetje voor je taak…";
    document.title = `🌿 ${Math.ceil(rest / 60000)} min – Luna`;
    if (rest <= 0) { clearInterval(tik); toonDebrief(nu); }
  };
  document.getElementById("terug").onclick = async () => { clearInterval(tik); toonDebrief(await opslag.get("rust")); };
  update(); tik = setInterval(update, 1000);
}

function toonDebrief(r) {
  clearInterval(tik);
  document.title = "Welkom terug – Luna";
  const b = r.beginnetje || (r.agent ? ingebouwdBeginnetje(r.taak, r.soort, r.gebleven, r.volgende, r.tekst) : null);
  const min = Math.max(1, Math.round((Date.now() - r.start) / 60000));
  let energie = r.energie;
  app.innerHTML = `<div class="bubble groot">Welkom terug! Je hebt ${min} ${min === 1 ? "minuut" : "minuten"} rust genomen. 💛</div>
    <div class="groot">${mascotSVG(60)}</div>
    <div class="card"><b>Debrief</b>
      <div class="stat"><span>Je was bezig met</span><b style="text-align:right">${esc(r.taak)}</b></div>
      ${r.gebleven ? `<div class="stat" style="display:block"><span class="small muted">Je was gebleven bij</span><div>${esc(r.gebleven)}</div></div>` : ""}
      ${r.tabs?.length ? `<div class="stat" style="display:block"><span class="small muted">Je tabbladen</span>
        <ul class="tabs">${r.tabs.map((t, i) => `<li>${t.icoon ? `<img src="${esc(t.icoon)}" alt="">` : "•"} <a href="#" data-tab="${i}">${esc(t.titel || t.url)}</a></li>`).join("")}</ul></div>` : ""}
    </div>
    ${b ? `<div class="card"><b>Zo kun je verder</b> <span class="small muted">(${b.bron === "ai" ? "gemaakt door Luna's AI" : "Luna's ingebouwde hulp"})</span>
      ${b.stappen.map((x, i) => `<label class="check"><input type="checkbox"><span>${i === 0 ? "<b>Eerst:</b> " : ""}${esc(x)}</span></label>`).join("")}
      ${b.beginnetje ? `<p class="small muted" style="margin:10px 0 4px">Beginnetje (pas het gerust aan):</p><textarea id="opzet" style="min-height:160px">${esc(b.beginnetje)}</textarea>
        <button class="btn secondary" id="kopieer" style="margin-top:8px">Kopiëren</button>` : ""}</div>` : ""}
    <div class="card"><label class="field" style="margin-top:0">Hoe voel je je nu? <span class="muted small" id="ev">${energie}</span></label>
      <input type="range" id="en" min="0" max="100" value="${energie}"></div>
    <button class="btn accent" id="verder">${r.wegzetten && r.tabs?.length ? "Tabbladen terugzetten en verder" : "Ik ga verder"}</button>
    <div class="row" style="margin-top:8px"><button class="btn secondary" id="later">Nog te moe: later</button><button class="btn secondary" id="stop">Stoppen voor vandaag</button></div>
    <p class="small muted" style="text-align:center">Bij "later" en "stoppen" bewaar ik je taak en tabbladen in Luna (klik op Luna in je werkbalk).</p>`;
  document.getElementById("en").oninput = (e) => { energie = +e.target.value; document.getElementById("ev").textContent = e.target.value; };
  document.getElementById("kopieer")?.addEventListener("click", async () => {
    await navigator.clipboard.writeText(document.getElementById("opzet").value); document.getElementById("kopieer").textContent = "Gekopieerd ✓"; });
  app.querySelectorAll("[data-tab]").forEach((a) => (a.onclick = async (e) => {
    e.preventDefault(); const t = r.tabs[+a.dataset.tab];
    try { if (!r.wegzetten) { await chrome.tabs.update(t.id, { active: true }); return; } } catch {}
    chrome.tabs.create({ url: t.url });
  }));
  const klaar = async (uitkomst) => {
    await chrome.runtime.sendMessage({ type: "eindRust", uitkomst, energie, tabsTerug: uitkomst === "verder" });
    if (uitkomst === "verder" && !r.wegzetten && r.tabs?.[0]) { try { await chrome.tabs.update(r.tabs[0].id, { active: true }); } catch {} }
    const tab = await chrome.tabs.getCurrent(); if (tab) chrome.tabs.remove(tab.id);
  };
  document.getElementById("verder").onclick = () => klaar("verder");
  document.getElementById("later").onclick = () => klaar("later");
  document.getElementById("stop").onclick = () => klaar("gestopt");
}

chrome.runtime.onMessage.addListener(async (m) => {
  if (m.type === "rustKlaar") { const r = await opslag.get("rust"); if (r) toonDebrief(r); }
});
start();
