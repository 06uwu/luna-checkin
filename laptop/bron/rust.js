// Rust-scherm: timer tijdens het rusten, daarna de debrief met je taak, tabbladen en het beginnetje.
import { opslag, esc, mascotSVG, laadMijnLuna, lunaNaam, pad, ingebouwdBeginnetje, beginnetje } from "./shared.js";
import { toonFormulier, werkTabs } from "./formulier.js";
const app = document.getElementById("app");
let tik = null;

async function start() {
  const r = await opslag.get("rust");
  if (!r) {
    if (new URLSearchParams(location.search).has("nieuw")) {          // na een seintje: formulier hier tonen
      app.innerHTML = `<div id="form"></div>`;
      const tabs = (await werkTabs()).filter((t) => !t.url.startsWith("chrome-extension:"));
      return toonFormulier(document.getElementById("form"), { tabs });
    }
    app.innerHTML = `<div class="groot">${mascotSVG(60)}</div><p class="bubble groot">Er loopt geen rustmoment.</p><p class="sub">Klik op ${lunaNaam()} in je werkbalk als je even wilt rusten.</p>`;
    return;
  }
  if (r.ends > Date.now()) toonTimer(r); else toonDebrief(r);
}

function toonTimer(r) {
  clearInterval(tik);
  app.innerHTML = `<p class="bubble groot">Laptop even dicht, niets op een scherm. Ik hou <b>${esc(r.taak)}</b> vast.</p>
    <div class="rustcirkel" title="Adem mee: in als de cirkel groeit, uit als hij krimpt">${mascotSVG(5)}</div>
    <div class="klok" id="klok" role="timer">–</div>
    <p class="sub">Adem mee met de cirkel: 4 tellen in, 6 tellen uit.</p>
    <p class="sub" id="agst" aria-live="polite"></p>
    <details class="disclose" style="margin-top:24px"><summary><span>Iets onthouden voor straks?<span class="st">Hoeft niet</span></span></summary><div class="in">
      <label class="field" style="margin-top:0" for="tk">Waar was je mee bezig?</label><input id="tk" type="text" value="${esc(r.taak)}">
      <label class="field" for="gb">Waar was je gebleven?</label><textarea id="gb" placeholder="Bijv. halverwege de inleiding">${esc(r.gebleven || "")}</textarea>
    </div></details>
    <p class="sub">${r.tabs?.length ? `${r.tabs.length === 1 ? "Je tabblad" : `${r.tabs.length} tabbladen`} ${r.wegzetten ? (r.tabs.length === 1 ? "staat even weg" : "staan even weg") : (r.tabs.length === 1 ? "wordt vastgehouden" : "worden vastgehouden")}. ` : ""}Je krijgt een melding als je rust klaar is.</p>
    <button class="btn secondary" id="terug" style="max-width:280px;margin:18px auto 0">Ik ben er al weer</button>`;
  const update = async () => {
    const nu = await opslag.get("rust"); if (!nu) return start();
    const rest = Math.max(0, nu.ends - Date.now());
    document.getElementById("klok").textContent = `${Math.floor(rest / 60000)}:${pad(Math.floor(rest / 1000) % 60)}`;
    document.getElementById("agst").textContent = !nu.agent ? "" : nu.beginnetje ? "Je beginnetje staat al klaar." : "Ik maak intussen een beginnetje voor je taak…";
    document.title = `Rust · nog ${Math.ceil(rest / 60000)} min – Luna`;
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
    app.innerHTML = `<div class="groot">${mascotSVG(50)}</div><p class="bubble groot">Even je beginnetje klaarzetten…</p>`;
    b = await beginnetje({ taak: r.taak, soort: r.soort, gebleven: r.gebleven, volgende: r.volgende, tekst: r.tekst }).catch(() => ingebouwdBeginnetje(r.taak, r.soort, r.gebleven, r.volgende, r.tekst));
    r.beginnetje = b; r.opnieuw = false; await opslag.set("rust", r);
  }
  const eerste = b?.stappen?.[0];
  const terugTekst = `${r.tabs?.length ? "Ik zet je werk terug" : ""}${b?.beginnetje ? `${r.tabs?.length ? " en " : "Ik "}zet het beginnetje op je klembord` : ""}`;
  app.innerHTML = `<div class="head" style="margin-bottom:6px">${mascotSVG(60)}<p class="bubble" style="font-size:20px;margin:0">Welkom terug. Je hebt ${min} ${min === 1 ? "minuut" : "minuten"} rust genomen.</p></div>
    <div class="card">
      <span class="eyebrow">Je was bezig met</span><p class="debrief-taak">${esc(r.taak)}</p>
      ${r.gebleven ? `<p class="small muted" style="margin:4px 0 0">Gebleven bij: ${esc(r.gebleven)}</p>` : ""}
      ${eerste ? `<div class="eerste-stap"><span class="eyebrow">Eerste kleine stap</span>${esc(eerste)}</div>` : ""}
    </div>
    <button class="btn groot" id="verder">Ga verder</button>
    ${terugTekst ? `<p class="small muted center" style="margin:6px 0 0">${terugTekst}.</p>` : ""}
    <div class="gevoel" role="group" aria-label="Hoe voel je je nu?"><span class="muted">Hoe voel je je nu?</span>
      ${[["Nog moe", 25], ["Oké", 55], ["Fris", 85]].map(([e, v]) => `<button class="chip" data-e="${v}" aria-pressed="false">${e}</button>`).join("")}</div>
    <details class="disclose" style="margin-top:20px"><summary><span>Meer<span class="st">Alle stappen, het beginnetje, je tabbladen, of later verder</span></span></summary><div class="in">
      ${b ? `${b.stappen.map((x) => `<label class="check"><input type="checkbox"><span>${esc(x)}</span></label>`).join("")}
        ${b.beginnetje ? `<textarea id="opzet" aria-label="Beginnetje" style="min-height:150px;margin-top:6px">${esc(b.beginnetje)}</textarea>` : ""}
        <p class="small muted">${b.bron === "ai" ? "Gemaakt door Luna's AI" : "Luna's ingebouwde hulp"}</p>` : ""}
      ${r.tabs?.length ? `<span class="eyebrow" style="margin-top:10px">Je tabbladen</span><ul class="tabs">${r.tabs.map((t, i) => `<li>${t.icoon ? `<img src="${esc(t.icoon)}" alt="">` : "•"} <a href="#" data-tab="${i}">${esc(t.titel || t.url)}</a></li>`).join("")}</ul>` : ""}
      <div class="stack" style="margin-top:12px"><button class="btn secondary" id="later">Nog te moe: plan het later in</button><button class="btn secondary" id="stop">Stoppen voor vandaag</button></div>
    </div></details>`;
  app.querySelectorAll("[data-e]").forEach((k) => (k.onclick = () => { energie = +k.dataset.e; app.querySelectorAll("[data-e]").forEach((x) => { x.classList.toggle("sel", x === k); x.setAttribute("aria-pressed", x === k); }); }));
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
