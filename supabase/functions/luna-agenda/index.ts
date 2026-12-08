// Luna-agenda: haalt de agenda (iCal-link) van de gebruiker op en geeft de tekst terug aan de app.
// Waarom via de server? Browsers mogen agenda-links van Google/Outlook/iCloud niet zelf ophalen (CORS).
// Privacy: de link en de afspraken worden hier NIET opgeslagen; de app bewaart ze alleen op het toestel.
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
// Alleen bekende agenda-diensten (voorkomt dat de functie misbruikt wordt om willekeurige adressen op te vragen)
const TOEGESTAAN = [/^calendar\.google\.com$/, /^outlook\.office365\.com$/, /^outlook\.live\.com$/, /^outlook\.office\.com$/,
  /^p\d+-caldav\.icloud\.com$/, /^p\d+-calendars\.icloud\.com$/, /^calendar\.proton\.me$/];
const MAX = 3 * 1024 * 1024;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ fout: "alleen POST" }, 405);
  const body = await req.json().catch(() => ({}));
  let u: URL;
  try { u = new URL(String(body?.url ?? "").trim().replace(/^webcal:\/\//i, "https://")); } catch { return json({ fout: "Dit is geen geldige link." }, 400); }
  if (u.protocol !== "https:" || !TOEGESTAAN.some((r) => r.test(u.hostname)))
    return json({ fout: "Gebruik de privé iCal-link van Google Agenda, Outlook of iCloud." }, 400);
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(u, { signal: ctrl.signal, redirect: "follow", headers: { accept: "text/calendar, */*" } });
    if (!r.ok) return json({ fout: `De agenda gaf fout ${r.status}. Klopt de link nog?` }, 502);
    const len = Number(r.headers.get("content-length") ?? 0);
    if (len > MAX) return json({ fout: "Deze agenda is te groot." }, 413);
    const tekst = await r.text();
    if (tekst.length > MAX) return json({ fout: "Deze agenda is te groot." }, 413);
    if (!tekst.includes("BEGIN:VCALENDAR")) return json({ fout: "Dit lijkt geen agenda-bestand (iCal)." }, 422);
    return json({ ics: tekst });
  } catch (_e) {
    return json({ fout: "De agenda kon niet worden opgehaald. Probeer het later opnieuw." }, 504);
  } finally { clearTimeout(t); }
});
