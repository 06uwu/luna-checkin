// Rust-scherm: timer tijdens het rusten, daarna de debrief met je taak, tabbladen en het beginnetje.
import { opslag, esc, mascotSVG, laadMijnLuna, lunaNaam, pad, ingebouwdBeginnetje, beginnetje } from "./shared.js";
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
    app.innerHTML = `<div class="groot">${mascotSVG(60)}</div><p style="text-align:center">Er loopt geen rustmoment. Klik op ${lunaNaam()} in je werkbalk als je even wilt rusten.</p>`;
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
    <details class="card" style="max-width:440px;margin:14px auto 0"><summary class="small" style="cursor:pointer">Iets onthouden voor straks? <span class="muted">(hoeft niet)</span></summary>
      <label class="field" for="tk">Waar was je mee bezig?</label><input id="tk" type="text" value="${esc(r.taak)}">
      <label class="field" for="gb">Waar was je gebleven?</label><textarea id="gb" placeholder="Bijv. halverwege de inleiding">${esc(r.gebleven || "")}</textarea>
    </details>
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
  const notitie = () => chrome.runtime.sendMessage({ type: "notitie", data: { taak: document.getElementById("tk").value.trim() || r.taak, gebleven: document.getElementById("gb").value.trim() } });
  document.getElementById("tk").onchange = notitie; document.getElementById("gb").onchange = notitie;
  update(); tik = setInterval(update, 1000);
}

async function toonDebrief(r) {
  clearInterval(tik);
  document.title = "Welkom terug – Luna";
  const min = Math.max(1, Math.round((Date.now() - r.start) / 60000));
  let energie = null;
  // heb je tijdens de rust nog iets aangevuld? dan maakt de agent het beginnetje opnieuw
  let b = r.beginnetje;
  if (r.agent && (!b || r.opnieuw)) {
    app.innerHTML = `<div class="groot">${mascotSVG(50)}</div><p style="text-align:center">Even je beginnetje klaarzetten…</p>`;
    b = await beginnetje({ taak: r.taak, soort: r.soort, gebleven: r.gebleven, volgende: r.volgende, tekst: r.tekst }).catch(() => ingebouwdBeginnetje(r.taak, r.soort, r.gebleven, r.volgende, r.tekst));
    r.beginnetje = b; r.opnieuw = false; await opslag.set("rust", r);
  }
  const eerste = b?.stappen?.[0];
  app.innerHTML = `<div class="bubble groot">Welkom terug! Je hebt ${min} ${min === 1 ? "minuut" : "minuten"} rust genomen. 💛</div>
    <div class="groot">${mascotSVG(60)}</div>
    <div class="card" style="text-align:center">
      <div class="small muted">Je was bezig met</div><div style="font-size:19px;font-weight:700">${esc(r.taak)}</div>
      ${r.gebleven ? `<div class="small muted" style="margin-top:6px">gebleven bij: ${esc(r.gebleven)}</div>` : ""}
      ${eerste ? `<div class="why" style="font-size:16px;color:var(--ink);background:var(--sage-soft);margin-top:12px">👉 ${esc(eerste)}</div>` : ""}
    </div>
    <button class="btn accent" id="verder" style="padding:16px;font-size:18px">Ga verder</button>
    <p class="small muted" style="text-align:center;margin:6px 0 0">${r.tabs?.length ? "Ik zet je werk terug" : ""}${b?.beginnetje ? `${r.tabs?.length ? " en " : "Ik "}zet het beginnetje op je klembord` : ""}.</p>
    <div style="text-align:center;margin-top:14px"><span class="small muted">Hoe voel je je? </span>
      ${[["😴", 25], ["🙂", 55], ["⚡", 85]].map(([e, v]) => `<button class="chip" data-e="${v}" style="font-size:18px">${e}</button>`).join(" ")}</div>
    <details class="card" style="margin-top:16px"><summary style="cursor:pointer"><b>Meer</b> <span class="small muted">(alle stappen, beginnetje, later)</span></summary>
      ${b ? `${b.stappen.map((x) => `<label class="check"><input type="checkbox"><span>${esc(x)}</span></label>`).join("")}
        ${b.beginnetje ? `<textarea id="opzet" style="min-height:150px;margin-top:6px">${esc(b.beginnetje)}</textarea>` : ""}
        <p class="small muted">${b.bron === "ai" ? "Gemaakt door Luna's AI" : "Luna's ingebouwde hulp"}</p>` : ""}
      ${r.tabs?.length ? `<ul class="tabs">${r.tabs.map((t, i) => `<li>${t.icoon ? `<img src="${esc(t.icoon)}" alt="">` : "•"} <a href="#" data-tab="${i}">${esc(t.titel || t.url)}</a></li>`).join("")}</ul>` : ""}
      <div class="row" style="margin-top:10px"><button class="btn secondary" id="later">Nog te moe: later</button><button class="btn secondary" id="stop">Stoppen voor vandaag</button></div>
    </details>`;
  app.querySelectorAll("[data-e]").forEach((k) => (k.onclick = () => { energie = +k.dataset.e; app.querySelectorAll("[data-e]").forEach((x) => x.classList.toggle("sel", x === k)); }));
  app.querySelectorAll("[data-tab]").forEach((a) => (a.onclick = async (e) => {
    e.preventDefault(); const t = r.tabs[+a.dataset.tab];
    try { if (!r.wegzetten) { await chrome.tabs.update(t.id, { active: true }); return; } } catch {}
    chrome.tabs.create({ url: t.url });
  }));
  const klaar = async (uitkomst) => {
    if (uitkomst === "verder" && b?.beginnetje) { try { await navigator.clipboard.writeText(document.getElementById("opzet")?.value || b.beginnetje); } catch {} }
    await chrome.runtime.sendMessage({ type: "eindRust", uitkomst, energie, tabsTerug: uitkomst === "verder" });
    if (uitkomst === "verder" && !r.wegzetten && r.tabs?.[0]) {
      const actief = r.tabs.find((t) => t.titel && r.taak && t.titel.includes(r.taak)) || r.tabs[0];
      try { await chrome.tabs.update(actief.id, { active: true }); } catch {}
    }
    const tab = await chrome.tabs.getCurrent(); if (tab) chrome.tabs.remove(tab.id);
  };
  document.getElementById("verder").onclick = () => klaar("verder");
  document.getElementById("later").onclick = () => klaar("later");
  document.getElementById("stop").onclick = () => klaar("gestopt");
}

chrome.runtime.onMessage.addListener(async (m) => {
  if (m.type === "rustKlaar") { const r = await opslag.get("rust"); if (r) toonDebrief(r); }
});
laadMijnLuna().finally(start);
