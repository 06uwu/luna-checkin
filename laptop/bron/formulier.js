// "Ik ga rusten"-formulier: gebruikt in de pop-up en in het rust-tabblad (na een seintje).
import { esc, mascotSVG, soortVan, rustDuurAdvies, energieVandaag } from "./shared.js";

export async function toonFormulier(el, { selectie = "", tabs = [], actieveTitel = "" } = {}) {
  const e = await energieVandaag();
  const st = {
    taak: actieveTitel.replace(/\s[-–|]\s(Google Docs|Google Documenten|Figma|Canva|Notion|Microsoft Word|Word|Gmail|Outlook).*$/i, "").slice(0, 80),
    gebleven: "", volgende: "", energie: e?.energie ?? 35, minuten: null, agent: true, wegzetten: false,
    tekst: selectie.slice(-20000), tekstSoort: selectie ? "selectie" : "geen", tabsVast: true, toonPlak: false,
  };
  function render() {
    const adv = rustDuurAdvies(st.energie); st.minuten ??= adv;
    el.innerHTML = `
      <div class="head">${mascotSVG(Math.min(st.energie, 40))}<div class="bubble">Even rust. Ik hou je taak vast${tabs.length ? " en je tabbladen" : ""}.</div></div>
      <label class="field" for="taak">Waar was je mee bezig?</label>
      <input id="taak" type="text" value="${esc(st.taak)}" placeholder="Bijv. verslag hoofdstuk 3">
      <label class="field" for="gebl">Waar was je gebleven?</label>
      <textarea id="gebl" placeholder="Bijv. halverwege de inleiding">${esc(st.gebleven)}</textarea>
      ${st.tekst ? `<div class="note">${st.tekstSoort === "selectie" ? "Je selectie" : "Geplakte tekst"} (${st.tekst.split(/\s+/).filter(Boolean).length} woorden). Luna leest mee om te zien waar je was. <button class="link small" id="tekstweg">Weghalen</button></div>`
        : st.toonPlak ? `<label class="field" for="plak">Plak een stuk van je werk</label><textarea id="plak" placeholder="Bijv. je laatste alinea's"></textarea>`
        : `<p class="small muted" style="margin:8px 0 0">Tip: selecteer eerst je laatste alinea, dan leest Luna mee. In Google Docs werkt selecteren niet: <button class="link small" id="plakknop">plak het dan hier</button>.</p>`}
      <label class="field" for="volg">Eerste kleine stap straks <span class="muted small">(mag leeg)</span></label>
      <input id="volg" type="text" value="${esc(st.volgende)}" placeholder="Bijv. bron opzoeken">
      <label class="field" for="en">Hoeveel energie heb je nu? <span class="muted" id="ev">${st.energie}</span></label>
      <input type="range" id="en" min="0" max="100" value="${st.energie}">
      <label class="field" id="hl">Hoe lang?</label>
      <div class="chips" role="group" aria-labelledby="hl">${[10, 20, 30].map((m) => `<button class="chip ${st.minuten === m ? "sel" : ""}" data-m="${m}" aria-pressed="${st.minuten === m}">${m} min${m === adv ? " · advies" : ""}</button>`).join("")}</div>
      ${tabs.length ? `<label class="check"><input type="checkbox" id="tv" ${st.tabsVast ? "checked" : ""}><span><b>${tabs.length === 1 ? "Mijn tabblad" : `Mijn ${tabs.length} tabbladen`} vasthouden</b><br><span class="small muted">Je krijgt ${tabs.length === 1 ? "hem" : "ze"} in de debrief terug.</span></span></label>
        <label class="check" ${st.tabsVast ? "" : 'style="display:none"'}><input type="checkbox" id="wz" ${st.wegzetten ? "checked" : ""}><span>Tabbladen even wegzetten tijdens de rust<br><span class="small muted">Google Docs, Figma en Canva bewaren zelf. Sla ander werk eerst op.</span></span></label>` : ""}
      <label class="check"><input type="checkbox" id="ag" ${st.agent ? "checked" : ""}><span><b>Laat Luna alvast een beginnetje maken</b><br><span class="small muted">Ik verstuur of lever niets in namens jou.</span></span></label>
      <button class="btn groot" id="start" ${st.taak.trim() ? "" : "disabled"} style="margin-top:10px">Start rustmoment</button>
      <p class="note">Luna leest alleen wat jij selecteert of plakt, en alleen nu. Je tabbladen blijven op je laptop.</p>`;
    const $ = (id) => el.querySelector("#" + id);
    $("taak").oninput = (ev) => { st.taak = ev.target.value; $("start").disabled = !st.taak.trim(); };
    $("gebl").oninput = (ev) => (st.gebleven = ev.target.value);
    $("volg").oninput = (ev) => (st.volgende = ev.target.value);
    $("en").oninput = (ev) => { st.energie = +ev.target.value; $("ev").textContent = ev.target.value; el.querySelector(".head svg").outerHTML = mascotSVG(Math.min(st.energie, 40)); };
    $("en").onchange = () => { st.minuten = null; render(); };
    el.querySelectorAll(".chip[data-m]").forEach((c) => (c.onclick = () => { st.minuten = +c.dataset.m; render(); }));
    $("tekstweg")?.addEventListener("click", () => { st.tekst = ""; st.tekstSoort = "geen"; render(); });
    $("plakknop")?.addEventListener("click", () => { st.toonPlak = true; render(); });
    $("plak")?.addEventListener("change", (ev) => { const v = ev.target.value.trim(); if (v) { st.tekst = v.slice(-20000); st.tekstSoort = "geplakt"; render(); } });
    $("tv")?.addEventListener("change", (ev) => { st.tabsVast = ev.target.checked; if (!st.tabsVast) st.wegzetten = false; render(); });
    $("wz")?.addEventListener("change", (ev) => (st.wegzetten = ev.target.checked));
    $("ag").onchange = (ev) => (st.agent = ev.target.checked);
    $("start").onclick = async () => {
      const plak = $("plak"); if (plak?.value.trim() && !st.tekst) { st.tekst = plak.value.trim().slice(-20000); st.tekstSoort = "geplakt"; }
      $("start").disabled = true; $("start").textContent = "Even vastleggen…";
      await chrome.runtime.sendMessage({ type: "startRust", data: {
        taak: st.taak.trim(), soort: soortVan(st.taak + " " + actieveTitel), gebleven: st.gebleven.trim(), volgende: st.volgende.trim(),
        energie: st.energie, minuten: st.minuten, agent: st.agent, tekst: st.tekst, tekstSoort: st.tekstSoort,
        tabs: st.tabsVast ? tabs : [], wegzetten: st.tabsVast && st.wegzetten } });
      const hier = await chrome.tabs.getCurrent?.(); if (hier) chrome.tabs.remove(hier.id); else window.close();
    };
  }
  render();
}

/* tabbladen in dit venster (zonder Luna zelf en zonder interne pagina's) */
export async function werkTabs() {
  const t = await chrome.tabs.query({ currentWindow: true });
  return t.filter((x) => x.url && /^https?:/.test(x.url)).map((x) => ({ id: x.id, url: x.url, titel: x.title, icoon: x.favIconUrl || "" }));
}
