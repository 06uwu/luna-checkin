// Luna service worker: toont herinneringen en opent de app als je erop tikt.
// Ochtendvraag: "Klopt" slaat je energie direct op vanuit de melding, zonder de app te openen.
// "Anders" (of op de melding tikken) opent een klein scherm met 4 keuzes.
// Op een iPhone tonen web-meldingen geen knoppen: dan opent tikken altijd dat kleine scherm.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: "Luna", body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Luna 🌙", {
    body: d.body || "Tijd voor je check-in.", icon: "icon-192.png", badge: "icon-192.png",
    tag: d.tag || "luna", data: { url: d.url || "./", antwoord: d.antwoord || null },
    vibrate: d.vibrate || [200, 100, 200], renotify: true, requireInteraction: !!d.blijf,   // trillen; je rustmoment blijft staan tot je reageert
    ...(Array.isArray(d.actions) && d.actions.length ? { actions: d.actions.slice(0, 2) } : {}),
  }));
});

async function openApp(url) {
  const lijst = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const c of lijst) { if ("navigate" in c) { await c.navigate(url); return c.focus(); } }
  return self.clients.openWindow(url);
}

async function kloptVanuitMelding(data) {
  const a = data.antwoord;
  try {
    const r = await fetch(a.api, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actie: "antwoord", n: a.n, code: a.code, antwoord: "klopt" }) });
    if (!r.ok) throw new Error(String(r.status));
    await self.registration.showNotification("Genoteerd 💛", {
      body: "Loopt je dag anders? Vanavond kan je je energie nog aanpassen.", icon: "icon-192.png", badge: "icon-192.png",
      tag: "luna-ochtend", silent: true, data: { url: "./" } });
    await new Promise((ok) => setTimeout(ok, 4000));
    (await self.registration.getNotifications({ tag: "luna-ochtend" })).forEach((n) => n.close());
  } catch {
    return openApp(data.url);                       // lukt het niet (bijv. geen internet)? Dan het kleine scherm openen
  }
}

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  if (e.action === "klopt" && data.antwoord) return e.waitUntil(kloptVanuitMelding(data));
  e.waitUntil(openApp(data.url || "./"));
});
