// Luna-chat: beantwoordt vragen in de app met AI (Anthropic Claude).
// - Alleen ingelogde gebruikers (verify_jwt = true): de platform-check controleert de login.
// - De app stuurt zelf een korte samenvatting mee (cyclusdag, fase, recente klachten/energie).
//   Geen naam, geen dagboektekst.
// - Zonder geheime sleutel ANTHROPIC_API_KEY antwoordt de functie {geen_ai:true}
//   en gebruikt de app haar ingebouwde antwoorden.
// - Daglimiet per gebruiker (16 dec): elke testpersoon heeft haar eigen agent (eigen context, eigen data),
//   maar ze gebruiken allemaal dezelfde API-sleutel. Zodat niemand alles opmaakt: max. LUNA_MAX_CHAT
//   chatberichten en LUNA_MAX_BEGIN beginnetjes per dag. Daarboven gebruikt Luna haar ingebouwde hulp.
//   Tokens worden per persoon per dag bijgehouden in ai_usage (om de kosten te kunnen volgen).
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SECRET = (() => { try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default; } catch { return undefined; } })()
  ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(URL_, SECRET, { auth: { persistSession: false } });
const MAX = { chat: Number(Deno.env.get("LUNA_MAX_CHAT") ?? 30), beginnetje: Number(Deno.env.get("LUNA_MAX_BEGIN") ?? 10) };

// de login is al door het platform gecontroleerd (verify_jwt); hier lezen we alleen wie het is
function gebruiker(req: Request): string | null {
  try {
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const p = JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return p?.role === "authenticated" && typeof p.sub === "string" ? p.sub : null;
  } catch { return null; }
}
async function magAI(uid: string | null, kind: "chat" | "beginnetje") {
  if (!uid) return false;
  const { data, error } = await admin.rpc("luna_ai_tel", { p_user: uid, p_kind: kind, p_max: MAX[kind] });
  return !error && data === true;
}
async function telTokens(uid: string, kind: string, usage: any) {
  if (!usage) return;
  await admin.rpc("luna_ai_tel", { p_user: uid, p_kind: kind, p_max: 0, p_in: usage.input_tokens ?? 0, p_out: usage.output_tokens ?? 0, p_alleen_tokens: true });
}

const KLACHTEN = ["hoofdpijn","buikpijn","moe","rugpijn","misselijk","opgeblazen","gevoelige_borsten",
  "concentratie","prikkelbaar","somber","onrustig","huid","trek"];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const SYSTEEM = `Je bent Luna, een klein, warm maskottetje in een cyclus-app voor jonge vrouwen (ca. 18-30) die snel moe worden tijdens computerwerk.
Je praat Nederlands, informeel (je/jij), als een slimme vriendin: eerlijk maar zacht. Nooit verbloemen ("morgen wordt vast fijn!") als de data iets anders zegt, en nooit bot.

Regels:
- Kort: 2 tot 5 zinnen. Geen opsommingen met meer dan 3 punten. Hooguit 1 emoji, en geen emoji bij zware onderwerpen.
- Je bent geen arts en stelt geen diagnose. Zeg eerlijk als je iets niet zeker weet ("dat kan ik uit je gegevens niet halen").
- Gebruik de meegestuurde gegevens van de gebruiker als dat helpt ("de vorige keer rond deze dag had je ook…"), maar verzin geen gegevens.
- Praktische tips over rust, pauzes, slaap, eten, warmte, beweging en werk plannen mogen. Geen doseringen van medicijnen; verwijs daarvoor naar de bijsluiter of apotheek.
- Verwijs naar de huisarts bij: heel veel bloedverlies (elk uur verband/tampon vol), pijn die met gewone pijnstillers niet weggaat of je dagelijks leven stillegt, bloeden tussen menstruaties door, 3 maanden of langer niet ongesteld (zonder verklaring), mogelijke zwangerschap, of klachten die erger worden.
- Bij acute nood (flauwvallen, heel hevige plotselinge buikpijn, koorts met pijn): zeg dat ze 112 moet bellen of de huisartsenpost.
- Bij gedachten aan zelfdoding of zelfbeschadiging: reageer warm, zonder te oordelen, en noem 113 Zelfmoordpreventie (bel 113 of 0800-0113, of chat via 113.nl). Geef dan geen andere tips.
- Vragen die niets met gezondheid, cyclus, energie of werk te maken hebben: beantwoord kort en vriendelijk en stuur terug naar waar je mee kunt helpen.

Antwoord ALLEEN met geldige JSON, zonder tekst eromheen, in deze vorm:
{"antwoord": "...", "klachten": [...], "vervolgvragen": ["...", "..."]}
- "klachten": klachten die de gebruiker in haar LAATSTE bericht noemt als iets wat ze NU (vandaag) heeft. Alleen uit deze lijst: ${KLACHTEN.join(", ")}. Leeg als ze alleen een algemene vraag stelt.
- "vervolgvragen": 2 of 3 korte vragen (max 8 woorden) die de gebruiker jou hierna zou kunnen stellen, in haar woorden (ik-vorm).`;

// Agent-taak tijdens een rustmoment: maak alvast een beginnetje zodat het verdergaan makkelijker is.
const BEGIN = `Je bent Luna, een AI-agent in een cyclus-app. De gebruiker is moe en neemt even rust van haar taak achter de laptop.
Jij maakt intussen een klein beginnetje, zodat verdergaan straks makkelijk is. Je doet niets namens haar (geen mails versturen, niets inleveren).
Nederlands, je/jij, kort en concreet. Verzin geen feiten over haar werk: gebruik alleen wat ze vertelt, en zet [haakjes] waar zij iets moet invullen.
Antwoord ALLEEN met geldige JSON: {"stappen": ["...", "..."], "beginnetje": "..."}
- "stappen": 3 tot 5 kleine, haalbare stappen om verder te gaan (max 12 woorden per stap), de eerste stap is de makkelijkste.
- "beginnetje": een eerste opzet die ze kan gebruiken (bijv. een opzet van een mail, een indeling van een presentatie of verslag, of een korte checklist). Max 120 woorden.
Als ze zelf een stuk van haar werk deelt (tekst of bestand): kijk waar de tekst ophoudt of wat nog ontbreekt, en sluit daar precies op aan.
Begin de eerste stap dan met waar ze gebleven is (bijv. "Maak de alinea over ... af"). Het beginnetje mag dan de volgende 2-4 zinnen of een opzet voor het volgende deel zijn, in haar eigen stijl en taal.
Neem geen persoonsgegevens van anderen uit de tekst over in je antwoord.`;

async function vraagClaude(sleutel: string, system: string, messages: { role: "user" | "assistant"; content: string }[], max = 500) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": sleutel, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: Deno.env.get("LUNA_MODEL") || "claude-haiku-5-5", max_tokens: max, system, messages }),
  });
  if (!r.ok) throw new Error(`AI gaf fout ${r.status}`);
  const data = await r.json();
  const tekst: string = (data?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("").trim();
  return { uit: JSON.parse(tekst.slice(tekst.indexOf("{"), tekst.lastIndexOf("}") + 1)), usage: data?.usage };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ fout: "alleen POST" }, 405);

  const sleutel = Deno.env.get("ANTHROPIC_API_KEY");
  if (!sleutel) return json({ geen_ai: true });

  let body: any;
  try { body = await req.json(); } catch { return json({ fout: "ongeldige invoer" }, 400); }
  const uid = gebruiker(req);
  if (body?.modus === "beginnetje") {
    if (!(await magAI(uid, "beginnetje"))) return json({ geen_ai: true, reden: "daglimiet" });
    const taak = String(body?.taak ?? "").slice(0, 200), gebleven = String(body?.gebleven ?? "").slice(0, 600), volgende = String(body?.volgende ?? "").slice(0, 300);
    const tekst = String(body?.tekst ?? "").slice(-8000);
    if (!taak) return json({ fout: "geen taak" }, 400);
    try {
      const { uit, usage } = await vraagClaude(sleutel, BEGIN, [{ role: "user", content: `Taak: ${taak}\nSoort taak: ${String(body?.soort ?? "")}\nWaar ik gebleven was: ${gebleven || "(niet ingevuld)"}\nVolgende stap volgens mij: ${volgende || "(niet ingevuld)"}${tekst ? `\n\nStuk van mijn werk (zelf gedeeld):\n"""\n${tekst}\n"""` : ""}` }], 700);
      await telTokens(uid!, "beginnetje", usage);
      return json({ stappen: (Array.isArray(uit.stappen) ? uit.stappen : []).map(String).slice(0, 5), beginnetje: String(uit.beginnetje ?? "").slice(0, 1200) });
    } catch (_e) { return json({ geen_ai: true }); }
  }
  const vraag = String(body?.vraag ?? "").slice(0, 600).trim();
  if (!vraag) return json({ fout: "lege vraag" }, 400);
  const context = String(body?.context ?? "").slice(0, 1500);
  const eerder = Array.isArray(body?.geschiedenis) ? body.geschiedenis.slice(-8) : [];

  if (!(await magAI(uid, "chat"))) return json({ geen_ai: true, reden: "daglimiet" });
  const messages: { role: "user" | "assistant"; content: string }[] = [];
  for (const m of eerder) {
    const role = m?.role === "luna" ? "assistant" : "user";
    const content = String(m?.content ?? "").slice(0, 800);
    if (!content) continue;
    if (messages.length && messages[messages.length - 1].role === role) messages[messages.length - 1].content += "\n" + content;
    else messages.push({ role, content });
  }
  while (messages.length && messages[0].role !== "user") messages.shift();
  const laatste = `Gegevens uit de app (alleen ter context):\n${context || "geen"}\n\nBericht van de gebruiker:\n${vraag}`;
  if (messages.length && messages[messages.length - 1].role === "user") messages[messages.length - 1].content += "\n\n" + laatste;
  else messages.push({ role: "user", content: laatste });

  let r: Response;
  try {
    r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": sleutel, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: Deno.env.get("LUNA_MODEL") || "claude-haiku-5-5", max_tokens: 500, system: SYSTEEM, messages }),
    });
  } catch (_e) { return json({ geen_ai: true, reden: "AI niet bereikbaar" }); }
  if (!r.ok) return json({ geen_ai: true, reden: `AI gaf fout ${r.status}` });

  const data = await r.json();
  await telTokens(uid!, "chat", data?.usage);
  const tekst: string = (data?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("").trim();
  let uit: any = null;
  try { uit = JSON.parse(tekst.slice(tekst.indexOf("{"), tekst.lastIndexOf("}") + 1)); } catch { uit = null; }
  if (!uit || typeof uit.antwoord !== "string") uit = { antwoord: tekst || "Sorry, daar heb ik even geen antwoord op.", klachten: [], vervolgvragen: [] };

  return json({
    antwoord: String(uit.antwoord).slice(0, 1500),
    klachten: (Array.isArray(uit.klachten) ? uit.klachten : []).filter((k: string) => KLACHTEN.includes(k)),
    vervolgvragen: (Array.isArray(uit.vervolgvragen) ? uit.vervolgvragen : []).map(String).slice(0, 3),
  });
});
