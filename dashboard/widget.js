// Hybrid Training widget for the iOS app Scriptable (https://scriptable.app).
// One glance: today's status and recovery score, the session to do (with its steps),
// last night's vitals, this week's balance and the countdown to the next race.
// Tap the widget to open the full dashboard.
//
// Setup: paste this script into Scriptable, fill in SLEUTEL (your MCP_SECRET),
// add a Scriptable widget to the home screen and pick this script.
// Large shows everything; medium and small show the essentials.

const SERVER = "https://apple-health-mcp-weld-iota.vercel.app";
const SLEUTEL = "PLAK-HIER-JE-MCP_SECRET";
const DASHBOARD = "https://claude.ai/artifact/KEHQuNifF2n9DmKmjoW9yA";
// Name of this script in Scriptable; the refresh button runs it.
const SCRIPT_NAAM = Script.name() || "Hybrid Training";
const VERVERS_URL = "scriptable:///run/" + encodeURIComponent(SCRIPT_NAAM);
// Apple does not share its sleep score with other apps, so this button asks you to type it in.
const SLAAP_URL = VERVERS_URL + "?actie=slaapscore";

const DOEL_KRACHT = 3, DOEL_RUNS = 3, DOEL_RUSTIG = 80;

async function healthSql(query) {
  const req = new Request(SERVER + "/api/mcp");
  req.method = "POST";
  req.headers = { "Content-Type": "application/json", "Accept": "application/json, text/event-stream", "Authorization": "Bearer " + SLEUTEL };
  req.body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "health_sql", arguments: { query } } });
  const text = await req.loadString();
  const line = text.split("\n").find((l) => l.startsWith("data: "));
  const payload = JSON.parse(line ? line.slice(6) : text);
  return JSON.parse(payload.result.content[0].text);
}

function vandaagIso() {
  const df = new DateFormatter(); df.dateFormat = "yyyy-MM-dd";
  return df.string(new Date());
}

// Apple's sleep score you typed in today (null if not yet).
async function laadAppleScore() {
  const rows = await healthSql("select qty from metric_samples where metric_name = 'apple_slaapscore' and (date at time zone 'Europe/Amsterdam')::date = '" + vandaagIso() + "' order by date desc limit 1");
  return rows.length && rows[0].qty != null ? Math.round(Number(rows[0].qty)) : null;
}

async function bewaarAppleScore(score) {
  const off = -new Date().getTimezoneOffset();
  const tz = (off >= 0 ? "+" : "-") + String(Math.floor(Math.abs(off) / 60)).padStart(2, "0") + String(Math.abs(off) % 60).padStart(2, "0");
  const req = new Request(SERVER + "/api/ingest");
  req.method = "POST";
  req.headers = { "Content-Type": "application/json", "Authorization": "Bearer " + SLEUTEL };
  req.body = JSON.stringify({ data: { metrics: [{ name: "apple_slaapscore", units: "score",
    data: [{ date: vandaagIso() + " 12:00:00 " + tz, qty: score, source: "widget" }] }] } });
  await req.loadString();
  if (req.response.statusCode >= 300) throw new Error("server gaf " + req.response.statusCode);
}

async function vraagAppleScore() {
  const a = new Alert();
  a.title = "Slaapscore van Apple";
  a.message = "Open de app Gezondheid of je Watch (Slaap) en neem je slaapscore van vannacht over.";
  a.addTextField("bijv. 80");
  a.addAction("Opslaan");
  a.addCancelAction("Annuleer");
  if ((await a.present()) === -1) return;
  const score = parseInt(a.textFieldValue(0), 10);
  const klaar = new Alert();
  if (!(score >= 0 && score <= 100)) {
    klaar.title = "Geen geldige score"; klaar.message = "Vul een getal van 0 tot 100 in.";
  } else {
    try {
      await bewaarAppleScore(score);
      klaar.title = "Opgeslagen: " + score;
      klaar.message = "Je herstel wordt hiermee berekend. Voer je hem in vóór de ochtendronde (6:45 doordeweeks, 9:40 in het weekend), dan telt hij meteen mee; anders werkt de herkansing een uur later alles bij.";
    } catch (e) {
      klaar.title = "Opslaan mislukt"; klaar.message = e.message;
    }
  }
  klaar.addAction("OK");
  await klaar.present();
}

// Live: when the iPhone last sent data (shown in the footer).
async function laadSync() {
  const rows = await healthSql("select max(date) laatst from metric_samples where metric_name in ('heart_rate','step_count','active_energy')");
  return rows.length ? rows[0].laatst : null;
}

async function laadSamenvatting() {
  const req = new Request(SERVER + "/api/mcp");
  req.method = "POST";
  req.headers = {
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
    "Authorization": "Bearer " + SLEUTEL,
  };
  req.body = JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "health_sql", arguments: { query:
      "select date, qty, extra from metric_samples where metric_name = 'dashboard_samenvatting' order by date desc limit 1" } },
  });
  const text = await req.loadString();
  const line = text.split("\n").find((l) => l.startsWith("data: "));
  const payload = JSON.parse(line ? line.slice(6) : text);
  const rows = JSON.parse(payload.result.content[0].text);
  if (!rows.length) throw new Error("Nog geen samenvatting");
  const r = rows[0];
  const d = { ...r.extra, herstel: r.qty == null ? null : Math.round(Number(r.qty)) };
  if (typeof d.onderdelen === "string") { try { d.onderdelen = JSON.parse(d.onderdelen); } catch (e) { d.onderdelen = [d.onderdelen]; } }
  if (!Array.isArray(d.onderdelen)) d.onderdelen = [];
  if (typeof d.week_dagen === "string") { try { d.week_dagen = JSON.parse(d.week_dagen); } catch (e) { d.week_dagen = []; } }
  if (!Array.isArray(d.week_dagen)) d.week_dagen = [];
  return d;
}

// ---------- look
const kleur = {
  groen: new Color("#30D158"), oranje: new Color("#FF9F0A"), rood: new Color("#FF453A"), onbekend: new Color("#8E8E93"),
};
const tekst = Color.dynamic(new Color("#1C1C1E"), new Color("#F2F2F7"));
const zacht = Color.dynamic(new Color("#6C6C70"), new Color("#AEAEB2"));
const achtergrond = Color.dynamic(new Color("#FFFFFF"), new Color("#1C1C1E"));
const vlak = Color.dynamic(new Color("#F2F2F7"), new Color("#2C2C2E"));
const balkLeeg = Color.dynamic(new Color("#E5E5EA"), new Color("#3A3A3C"));
const blauw = new Color("#0A84FF"), paars = new Color("#BF5AF2");
const statusTekst = { groen: "Groen · goed hersteld", oranje: "Oranje · rustig aan", rood: "Rood · rustdag", onbekend: "Nog geen meting" };

const nl = (v, d = 0) => (v == null ? "–" : Number(v).toFixed(d).replace(".", ","));
const plus = (v, d = 1) => (v == null ? "–" : (v > 0 ? "+" : "") + nl(v, d));

function label(stack, t, size, color, weight) {
  const l = stack.addText(t);
  l.font = weight === "bold" ? Font.boldSystemFont(size) : weight ? Font.semiboldSystemFont(size) : Font.systemFont(size);
  l.textColor = color;
  l.lineLimit = 1;
  l.minimumScaleFactor = 0.6;
  return l;
}

function balk(stack, pct, color, width) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, 5);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const bg = new Path(); bg.addRoundedRect(new Rect(0, 0, width, 5), 2.5, 2.5);
  ctx.addPath(bg); ctx.setFillColor(balkLeeg); ctx.fillPath();
  const w = Math.max(0, Math.min(1, pct)) * width;
  if (w > 0) { const f = new Path(); f.addRoundedRect(new Rect(0, 0, w, 5), 2.5, 2.5); ctx.addPath(f); ctx.setFillColor(color); ctx.fillPath(); }
  const img = stack.addImage(ctx.getImage());
  img.imageSize = new Size(width, 5);
}

function vital(stack, naam, waarde, kleurWaarde) {
  const s = stack.addStack(); s.layoutVertically();
  label(s, naam, 9, zacht);
  label(s, waarde, 13, kleurWaarde || tekst, "semi");
}

function weekRegel(stack, naam, waarde, pct, color, width) {
  const s = stack.addStack(); s.layoutVertically(); s.spacing = 2;
  const top = s.addStack();
  label(top, naam, 9, zacht); top.addSpacer(); label(top, waarde, 9, tekst, "semi");
  balk(s, pct, color, width);
}

function slaapHrKleur(v) {
  if (v == null) return tekst;
  return v >= 50 ? kleur.rood : v > 45 ? kleur.oranje : kleur.groen;
}

// ---------- blocks
function kop(w, d, c, metWedstrijd) {
  const k = w.addStack(); k.centerAlignContent();
  const dot = k.addText("●"); dot.textColor = c; dot.font = Font.systemFont(10);
  k.addSpacer(4);
  label(k, statusTekst[d.status] || "Herstel", 11, c, "semi");
  k.addSpacer();
  if (metWedstrijd && d.wedstrijd && d.wedstrijd_dagen != null) {
    label(k, d.wedstrijd.replace(" Rotterdam", "") + " · nog " + d.wedstrijd_dagen + " d", 10, zacht, "semi");
  }
}

function scoreEnTraining(w, d, c, titelGrootte, titelRegels) {
  const rij = w.addStack(); rij.centerAlignContent();
  const sc = rij.addStack(); sc.layoutVertically();
  label(sc, nl(d.herstel), 34, c, "bold");
  label(sc, "herstel", 9, zacht);
  rij.addSpacer(10);
  const r = rij.addStack(); r.layoutVertically();
  label(r, "Vandaag", 9, zacht, "semi");
  const t = r.addText(d.advies || "–"); t.font = Font.semiboldSystemFont(titelGrootte); t.textColor = tekst; t.lineLimit = titelRegels; t.minimumScaleFactor = 0.75;
}

function onderdelenBlok(w, d, max) {
  const items = (d.onderdelen || []).slice(0, max);
  if (!items.length) return;
  const box = w.addStack(); box.layoutVertically(); box.spacing = 2;
  box.backgroundColor = vlak; box.cornerRadius = 8; box.setPadding(6, 8, 6, 8);
  items.forEach((o) => {
    const regel = box.addStack();
    const b = regel.addText("• "); b.font = Font.systemFont(10); b.textColor = zacht;
    const t = regel.addText(o); t.font = Font.systemFont(10); t.textColor = tekst; t.lineLimit = 2; t.minimumScaleFactor = 0.85;
    regel.addSpacer();
  });
  const rest = (d.onderdelen || []).length - items.length;
  if (rest > 0) label(box, "+ " + rest + " meer in het dashboard", 9, zacht);
}

function vitalsRij(w, d, groot) {
  const v = w.addStack(); v.spacing = groot ? 12 : 10;
  vital(v, "Slaap", nl(d.slaap_u, 1) + " u");
  // Orange "?" until Apple's own score is in; tap the Slaapscore button to add it.
  vital(v, "Score", d.slaapscore_bron === "apple" ? nl(d.slaapscore) : nl(d.slaapscore) + "?", d.slaapscore_bron === "apple" ? tekst : kleur.oranje);
  vital(v, "Slaap-HR", nl(d.slaap_hr), slaapHrKleur(d.slaap_hr));
  vital(v, "HRV", nl(d.hrv) + (groot ? " / " + nl(d.hrv_basis) : ""));
  if (groot) vital(v, "VO₂max", nl(d.vo2max, 1));
}

function weekBlok(w, d, breedte) {
  const wk = w.addStack(); wk.spacing = 10;
  weekRegel(wk, "Kracht", nl(d.week_kracht) + "/" + DOEL_KRACHT, (d.week_kracht || 0) / DOEL_KRACHT, kleur.groen, breedte);
  weekRegel(wk, "Runs", nl(d.week_runs) + "/" + DOEL_RUNS + " · " + nl(d.week_km, 1) + " km", (d.week_runs || 0) / DOEL_RUNS, blauw, breedte);
  weekRegel(wk, "Rustig", d.week_rustig_pct == null ? "–" : nl(d.week_rustig_pct) + "%", (d.week_rustig_pct || 0) / DOEL_RUSTIG, paars, breedte);
}

function weekStrip(w, d) {
  if (!d.week_dagen.length) return;
  const rij = w.addStack(); rij.spacing = 4;
  d.week_dagen.forEach((dag) => {
    const k = rij.addStack(); k.layoutVertically(); k.spacing = 1;
    k.size = new Size(40, 44);
    k.cornerRadius = 6; k.setPadding(3, 4, 3, 4);
    k.backgroundColor = dag.vandaag ? vlak : achtergrond;
    if (dag.vandaag) { k.borderColor = tekst; k.borderWidth = 1; }
    const top = k.addStack(); top.centerAlignContent();
    label(top, dag.dag, 9, dag.vandaag ? tekst : zacht, dag.vandaag ? "bold" : "semi");
    top.addSpacer();
    const teken = dag.gedaan ? "✓" : dag.verleden ? "–" : dag.vandaag ? "●" : "";
    if (teken) label(top, teken, 9, dag.gedaan ? kleur.groen : dag.vandaag ? (kleur[d.status] || zacht) : zacht, "bold");
    const t = k.addText(dag.tekst || (dag.verleden ? "rust" : ""));
    t.font = Font.systemFont(8); t.textColor = dag.gedaan || dag.vandaag ? tekst : zacht; t.lineLimit = 2; t.minimumScaleFactor = 0.7;
    k.addSpacer();
  });
}

function dagInfo(w, d) {
  const rij = w.addStack(); rij.centerAlignContent();
  if (d.bedtijd) label(rij, "🛏 Vanavond slapen om " + d.bedtijd, 10, tekst, "semi");
  rij.addSpacer();
}

function knop(rij, tekstKnop, url, breedte) {
  const k = rij.addStack();
  k.url = url;
  k.size = new Size(breedte, 30);
  k.backgroundColor = vlak; k.cornerRadius = 9;
  k.centerAlignContent();
  k.addSpacer();
  label(k, tekstKnop, 12, tekst, "semi");
  k.addSpacer();
}

function voet(w, d, breedte) {
  const df = new DateFormatter(); df.dateFormat = "HH:mm";
  if (d.vers === false) {
    label(w, "⚠︎ Slaap van vannacht nog niet binnen", 8, kleur.oranje);
  } else {
    const sync = d.laatsteSync ? df.string(new Date(String(d.laatsteSync).replace(" ", "T").replace(/\+00$/, "+00:00"))) : "–";
    label(w, (d.bedtijd ? "🛏 Slapen om " + d.bedtijd + "  ·  " : "") + "iPhone-sync " + sync + " · widget " + df.string(new Date()), 8, zacht);
  }
  w.addSpacer(4);
  const rij = w.addStack(); rij.centerAlignContent();
  const derde = Math.floor((breedte - 16) / 3);
  knop(rij, d.slaapscore_bron === "apple" ? "😴  Score ✓" : "😴  Score", SLAAP_URL, derde);
  rij.addSpacer(8);
  knop(rij, "↻  Ververs", VERVERS_URL, derde);
  rij.addSpacer(8);
  knop(rij, "Dashboard  ›", DASHBOARD, derde);
}

// ---------- widget sizes
function bouwWidget(d, size) {
  const w = new ListWidget();
  w.backgroundColor = achtergrond;
  w.url = DASHBOARD;
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  const c = kleur[d.status] || kleur.onbekend;

  if (size === "small") {
    w.setPadding(12, 12, 12, 12);
    kop(w, d, c, false);
    w.addSpacer(2);
    label(w, nl(d.herstel), 32, c, "bold");
    const a = w.addText(d.advies || "–"); a.font = Font.semiboldSystemFont(12); a.textColor = tekst; a.lineLimit = 3; a.minimumScaleFactor = 0.7;
    w.addSpacer();
    label(w, "Slaap " + nl(d.slaap_u, 1) + " u · HR " + nl(d.slaap_hr), 9, zacht);
    return w;
  }

  if (size === "medium") {
    w.setPadding(12, 14, 10, 14);
    kop(w, d, c, true);
    w.addSpacer(4);
    scoreEnTraining(w, d, c, 14, 2);
    w.addSpacer(6);
    vitalsRij(w, d, false);
    w.addSpacer();
    const rij = w.addStack(); rij.centerAlignContent();
    knop(rij, "😴  Score", SLAAP_URL, 92);
    rij.addSpacer(8);
    knop(rij, "↻  Ververs", VERVERS_URL, 92);
    rij.addSpacer(8);
    knop(rij, "Dashboard  ›", DASHBOARD, 92);
    return w;
  }

  // large (and extra large): everything
  w.setPadding(14, 14, 10, 14);
  kop(w, d, c, true);
  w.addSpacer(6);
  scoreEnTraining(w, d, c, 16, 2);
  w.addSpacer(6);
  onderdelenBlok(w, d, 5);
  w.addSpacer(6);
  vitalsRij(w, d, true);
  w.addSpacer(6);
  weekStrip(w, d);
  w.addSpacer();
  voet(w, d, 300);
  return w;
}

function foutWidget(msg) {
  const w = new ListWidget();
  w.backgroundColor = achtergrond;
  w.url = DASHBOARD;
  label(w, "Hybrid Training", 12, zacht, "semi");
  w.addSpacer(4);
  const t = w.addText(msg); t.font = Font.systemFont(12); t.textColor = tekst;
  return w;
}

let widget;
const size = config.widgetFamily || "large";
const params = (args && args.queryParameters) || {};
if (!config.runsInWidget && params.actie === "slaapscore") await vraagAppleScore();
try {
  const d = await laadSamenvatting();
  try { d.laatsteSync = await laadSync(); } catch (e) { d.laatsteSync = null; }
  // Show Apple's score as soon as it is typed in; the recovery score follows at the next morning run.
  if (d.slaapscore_bron !== "apple" && d.datum === vandaagIso()) {
    try {
      const a = await laadAppleScore();
      if (a != null) { d.slaapscore = a; d.slaapscore_bron = "apple"; }
    } catch (e) { /* keep the estimate */ }
  }
  widget = bouwWidget(d, size);
} catch (e) {
  widget = foutWidget("Kon de gegevens niet laden: " + e.message);
}
if (config.runsInWidget) {
  Script.setWidget(widget);
} else if (size === "small") {
  await widget.presentSmall();
} else if (size === "medium") {
  await widget.presentMedium();
} else {
  await widget.presentLarge();
}
Script.complete();
