// Luna service worker: toont herinneringen en opent de app als je erop tikt.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: "Luna", body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Luna 🌙", {
    body: d.body || "Tijd voor je check-in.", icon: "icon-192.png", badge: "icon-192.png",
    tag: d.tag || "luna", data: { url: d.url || "./" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = e.notification.data?.url || "./";
  e.waitUntil((async () => {
    const lijst = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of lijst) { if ("navigate" in c) { await c.navigate(url); return c.focus(); } }
    return self.clients.openWindow(url);
  })());
});
