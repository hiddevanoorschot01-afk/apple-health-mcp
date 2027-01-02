// Hybrid Training widget for the iOS app Scriptable (https://scriptable.app).
// Same look as the dashboard: dark with mountains, Apple-style rings (recovery, sleep, week),
// today's session with a muscle figure, last night's vitals and the week with mini figures.
// Tap the widget to open the full dashboard.
//
// Setup: paste this script into Scriptable, fill in SLEUTEL (your MCP_SECRET),
// add a Scriptable widget to the home screen and pick this script.
// Large shows everything; medium and small show the essentials.

const SERVER = "https://apple-health-mcp-weld-iota.vercel.app";
const SLEUTEL = "PLAK-HIER-JE-MCP_SECRET".trim();
const DASHBOARD = "https://claude.ai/artifact/KEHQuNifF2n9DmKmjoW9yA";
// Name of this script in Scriptable; the refresh button runs it.
const SCRIPT_NAAM = Script.name() || "Hybrid Training";
const VERVERS_URL = "scriptable:///run/" + encodeURIComponent(SCRIPT_NAAM);
// Apple does not share its sleep score with other apps, so this button asks you to type it in.
const SLAAP_URL = VERVERS_URL + "?actie=slaapscore";

const DOEL_KRACHT = 3, DOEL_RUNS = 3, DOEL_RUSTIG = 80;

// Reads the server's answer; says plainly what is wrong instead of a cryptic error.
function leesAntwoord(req, text) {
  const code = req.response && req.response.statusCode;
  if (SLEUTEL.startsWith("PLAK-HIER")) throw new Error("je sleutel staat nog niet in het script (regel const SLEUTEL).");
  if (code === 401 || code === 403) throw new Error("de server weigert je sleutel (" + code + "). Controleer of de sleutel in const SLEUTEL precies klopt, zonder spaties.");
  const line = text.split("\n").find((l) => l.startsWith("data: "));
  let payload;
  try { payload = JSON.parse(line ? line.slice(6) : text); } catch (e) { throw new Error("onverwacht antwoord van de server (" + (code || "?") + "): " + String(text).slice(0, 80)); }
  if (!payload.result) throw new Error("server: " + ((payload.error && payload.error.message) || JSON.stringify(payload).slice(0, 80)));
  if (payload.result.isError) throw new Error("server: " + payload.result.content[0].text.slice(0, 100));
  return JSON.parse(payload.result.content[0].text);
}

async function healthSql(query) {
  const req = new Request(SERVER + "/api/mcp");
  req.method = "POST";
  req.headers = { "Content-Type": "application/json", "Accept": "application/json, text/event-stream", "Authorization": "Bearer " + SLEUTEL };
  req.body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "health_sql", arguments: { query } } });
  const text = await req.loadString();
  return leesAntwoord(req, text);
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
  const rows = leesAntwoord(req, text);
  if (!rows.length) throw new Error("Nog geen samenvatting");
  const r = rows[0];
  const d = { ...r.extra, herstel: r.qty == null ? null : Math.round(Number(r.qty)) };
  if (typeof d.onderdelen === "string") { try { d.onderdelen = JSON.parse(d.onderdelen); } catch (e) { d.onderdelen = [d.onderdelen]; } }
  if (!Array.isArray(d.onderdelen)) d.onderdelen = [];
  if (typeof d.week_dagen === "string") { try { d.week_dagen = JSON.parse(d.week_dagen); } catch (e) { d.week_dagen = []; } }
  if (!Array.isArray(d.week_dagen)) d.week_dagen = [];
  return d;
}


// Strength or other sessions already on the server today (shows "✓ Gedaan").
async function laadTrainingVandaag() {
  return await healthSql("select name, round(duration_s / 60) as min from workouts where (start at time zone 'Europe/Amsterdam')::date = '" + vandaagIso() + "' and duration_s >= 900 order by start");
}

// ---------- look (always dark, like the dashboard)
const BG = new Color("#0a0c0f");
const tekst = new Color("#EEF1F5"), zacht = new Color("#8D95A3"), vlak = new Color("#1B1F26");
const kleur = { groen: new Color("#34C77B"), oranje: new Color("#FF9F0A"), rood: new Color("#FF453A"), onbekend: new Color("#8D95A3") };
const RING = [["#34C77B", "#123D27"], ["#8F8BFF", "#2A2850"], ["#3D8BFF", "#13294F"]];
const statusTekst = { groen: "Groen · klaar om te trainen", oranje: "Oranje · rustig aan", rood: "Rood · rustdag", onbekend: "Nog geen meting" };
const DAGEN = ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"];
const MND = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const DOEL_WEEK = 5;

const nl = (v, d = 0) => (v == null ? "–" : Number(v).toFixed(d).replace(".", ","));

function label(stack, t, size, color, weight) {
  const l = stack.addText(String(t));
  l.font = weight === "bold" ? Font.heavySystemFont(size) : weight ? Font.semiboldSystemFont(size) : Font.systemFont(size);
  l.textColor = color;
  l.lineLimit = 1;
  l.minimumScaleFactor = 0.6;
  return l;
}

// ---------- which muscles a session trains (same rules as the dashboard)
function spieren(titel) {
  const t = String(titel || "").toLowerCase(), s = new Set();
  const add = (a) => a.forEach((k) => s.add(k));
  if (/hyrox/.test(t)) add(["borst", "schouders", "triceps", "biceps", "onderarmen", "rug", "buik", "quads", "hamstrings", "billen", "kuiten"]);
  if (/push/.test(t)) add(["borst", "schouders", "triceps"]);
  if (/pull|rug/.test(t)) add(["rug", "biceps", "onderarmen", "schouders"]);
  if (/benen|been|legs|lower/.test(t)) add(["quads", "hamstrings", "billen", "kuiten", "buik"]);
  if (/upper|bovenlichaam/.test(t)) add(["borst", "rug", "schouders", "triceps", "biceps"]);
  if (/arm/.test(t)) add(["biceps", "triceps", "onderarmen"]);
  if (/schouder/.test(t)) s.add("schouders");
  if (/buik|core/.test(t)) s.add("buik");
  if (/fiets/.test(t)) add(["quads", "kuiten"]);
  if (/loop|lopen|run/.test(t)) add(["quads", "hamstrings", "kuiten"]);
  return s;
}

// ---------- anatomical figure (same shapes as the dashboard; left half mirrored)
const SIL = 'M100 56 L88 58 Q72 66 58 74 Q40 80 38 102 Q36 128 38 150 Q30 186 29 212 Q29 230 34 244 Q40 252 46 246 Q48 230 50 214 Q56 190 60 164 Q62 182 66 196 Q56 240 60 290 Q63 310 70 322 Q60 350 64 382 L63 418 L95 418 L93 398 Q97 360 93 326 Q99 300 99 262 L100 252 Z';
const F_MID = '<ellipse cx="100" cy="32" rx="19" ry="24"/><path d="M89 52 L111 52 L115 70 L85 70Z"/>';
const F_L = [
    ['rug', 'M87 62 Q74 68 62 76 L72 82 Q82 76 90 74Z'],
    ['schouders', 'M62 76 Q46 80 42 98 Q43 112 50 120 Q58 106 68 94 Q72 84 66 78Z'],
    ['borst', 'M99 78 L74 82 Q63 92 63 108 Q68 122 84 124 Q97 123 99 112Z'],
    ['biceps', 'M49 120 Q41 134 41 152 Q43 165 51 169 Q59 158 61 140 Q60 126 54 117Z'],
    ['onderarmen', 'M43 170 Q35 188 33 208 Q33 220 37 230 L45 230 Q53 206 56 182 Q54 171 48 167Z'],
    ['', 'M34 232 Q30 244 34 254 Q42 258 46 248 L46 232Z'],
    ['buik', 'M65 124 Q63 142 68 160 Q72 176 79 186 L81 130 Q73 127 65 124Z'],
    ['buik', 'M84 128 L97 128 L97 144 L84 144Z M84 147 L97 147 L97 163 L84 163Z M84 166 L97 166 L97 183 L84 183Z M84 186 L98 186 L98 214 Q90 210 86 200Z'],
    ['', 'M69 188 Q72 208 86 222 L99 228 L99 216 Q87 206 80 188Z'],
    ['quads', 'M69 206 Q59 242 63 282 Q67 300 75 306 Q77 270 79 240 Q77 220 71 208Z'],
    ['quads', 'M82 228 Q75 262 77 296 Q83 304 89 298 Q93 262 91 238 Q87 229 82 228Z'],
    ['quads', 'M92 280 Q96 296 92 308 Q86 312 82 306 Q86 294 92 280Z'],
    ['quads', 'M92 234 Q98 242 98 262 Q96 276 92 280 Q92 256 90 240Z'],
    ['', 'M74 312 Q72 322 76 330 Q84 334 92 328 Q94 318 90 310 Q82 316 74 312Z'],
    ['kuiten', 'M72 332 Q63 352 67 382 L73 398 Q70 362 77 330Z'],
    ['kuiten', 'M78 332 Q72 362 75 398 L83 399 Q85 362 88 334Z'],
    ['', 'M66 402 L90 402 L94 416 L63 416Z']
  ];
const B_MID = '<ellipse cx="100" cy="32" rx="19" ry="24"/><path d="M89 52 L111 52 L115 70 L85 70Z"/>';
const B_L = [
    ['rug', 'M100 56 L88 60 Q74 70 62 78 L78 92 Q92 104 100 132Z'],
    ['schouders', 'M62 78 Q46 82 43 100 Q47 112 53 116 Q60 100 72 90Z'],
    ['rug', 'M74 94 Q66 106 70 122 Q80 120 90 110 Q84 100 78 94Z'],
    ['rug', 'M68 124 Q66 152 76 178 Q86 188 97 192 L97 142 Q90 120 90 112 Q80 122 68 124Z'],
    ['rug', 'M92 150 L98 150 L98 206 L90 204 Q88 178 92 150Z'],
    ['triceps', 'M50 118 Q41 134 41 152 Q45 167 53 169 Q60 153 60 135 Q58 123 54 115Z'],
    ['onderarmen', 'M43 170 Q35 188 33 208 Q33 220 37 230 L45 230 Q53 206 56 182 Q54 171 48 167Z'],
    ['', 'M34 232 Q30 244 34 254 Q42 258 46 248 L46 232Z'],
    ['billen', 'M98 208 Q80 206 71 216 Q65 234 73 252 Q87 260 99 254Z'],
    ['hamstrings', 'M71 258 Q63 282 67 306 Q73 316 81 310 Q85 284 83 262Z'],
    ['hamstrings', 'M86 262 Q94 264 98 268 Q98 294 94 310 Q88 314 84 308 Q88 284 86 262Z'],
    ['', 'M74 314 Q72 322 76 328 Q84 332 92 328 Q94 320 90 312 Q82 318 74 314Z'],
    ['kuiten', 'M72 330 Q61 348 67 370 Q75 374 81 366 Q83 346 81 330Z'],
    ['kuiten', 'M84 330 Q94 342 92 368 Q86 374 82 368 Q86 348 84 330Z'],
    ['kuiten', 'M71 372 Q73 390 79 400 L86 400 Q90 386 90 372 Q82 380 71 372Z'],
    ['', 'M66 402 L90 402 L94 416 L63 416Z']
  ];

function svgPad(d, tx) {
  const p = new Path(), tok = d.match(/[MLQZ]|-?\d*\.?\d+/g) || [];
  let i = 0, cmd = "";
  const pt = () => { const x = Number(tok[i++]), y = Number(tok[i++]); return tx(x, y); };
  while (i < tok.length) {
    if (/[MLQZ]/.test(tok[i])) cmd = tok[i++];
    if (cmd === "M") { p.move(pt()); cmd = "L"; }
    else if (cmd === "L") p.addLine(pt());
    else if (cmd === "Q") { const c = pt(), e = pt(); p.addQuadCurve(e, c); }
    else if (cmd === "Z") { p.closeSubpath(); }
    else i++;
  }
  return p;
}

function figuurImg(view, aan, w, h) {
  const ctx = new DrawContext(); ctx.size = new Size(w, h); ctx.opaque = false; ctx.respectScreenScale = true;
  const s = Math.min(w / 160, h / 422), ox = (w - 160 * s) / 2 - 20 * s, oy = (h - 422 * s) / 2;
  const L = view === "back" ? B_L : F_L;
  const draw = (d, fill, stroke, lw) => [false, true].forEach((mir) => {
    const p = svgPad(d, (x, y) => new Point(ox + (mir ? 200 - x : x) * s, oy + y * s));
    if (fill) { ctx.addPath(p); ctx.setFillColor(fill); ctx.fillPath(); }
    if (stroke) { ctx.addPath(p); ctx.setStrokeColor(stroke); ctx.setLineWidth(lw); ctx.strokePath(); }
  });
  draw(SIL, new Color("#222831"));
  ctx.setFillColor(new Color("#222831"));
  ctx.fillEllipse(new Rect(ox + 81 * s, oy + 8 * s, 38 * s, 48 * s));
  ctx.fillRect(new Rect(ox + 89 * s, oy + 50 * s, 22 * s, 20 * s));
  L.forEach(([m, d]) => {
    const on = m && aan.has(m);
    if (on) draw(d, null, new Color("#3D8BFF", 0.35), Math.max(2, 5 * s));
  });
  L.forEach(([m, d]) => {
    const on = m && aan.has(m);
    draw(d, on ? new Color("#3B8CFF") : m ? new Color("#3C434D") : new Color("#2A3038"), on ? new Color("#A8D4FF") : new Color("#0D1014"), Math.max(0.5, 1.1 * s));
  });
  return ctx.getImage();
}

// ---------- Apple-style rings
function ringenImg(waarden, size) {
  const ctx = new DrawContext(); ctx.size = new Size(size, size); ctx.opaque = false; ctx.respectScreenScale = true;
  const lw = size * 0.095, c = size / 2;
  waarden.forEach((v, i) => {
    const r = c - lw / 2 - i * (lw + size * 0.02);
    const bg = new Path(); bg.addEllipse(new Rect(c - r, c - r, 2 * r, 2 * r));
    ctx.addPath(bg); ctx.setStrokeColor(new Color(RING[i][1])); ctx.setLineWidth(lw); ctx.strokePath();
    const p = Math.max(0, Math.min(1, v || 0));
    if (p <= 0) return;
    const n = Math.max(2, Math.round(120 * p)), pts = [];
    for (let k = 0; k <= n; k++) { const a = -Math.PI / 2 + 2 * Math.PI * p * k / n; pts.push(new Point(c + r * Math.cos(a), c + r * Math.sin(a))); }
    const arc = new Path(); arc.addLines(pts);
    ctx.addPath(arc); ctx.setStrokeColor(new Color(RING[i][0])); ctx.setLineWidth(lw); ctx.strokePath();
    ctx.setFillColor(new Color(RING[i][0]));
    [pts[0], pts[pts.length - 1]].forEach((q) => ctx.fillEllipse(new Rect(q.x - lw / 2, q.y - lw / 2, lw, lw)));
  });
  return ctx.getImage();
}

// ---------- background: night sky with snowy mountains fading into black
function achtergrondImg(w, h, bergH) {
  const ctx = new DrawContext(); ctx.size = new Size(w, h); ctx.opaque = true; ctx.respectScreenScale = true;
  ctx.setFillColor(BG); ctx.fillRect(new Rect(0, 0, w, h));
  const top = [[7, 11, 22], [26, 40, 70], [74, 90, 122]];
  const band = 40;
  for (let i = 0; i < band; i++) {
    const t = i / (band - 1), a = t < .5 ? top[0].map((v, j) => v + (top[1][j] - v) * t * 2) : top[1].map((v, j) => v + (top[2][j] - v) * (t - .5) * 2);
    ctx.setFillColor(new Color("#" + a.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")));
    ctx.fillRect(new Rect(0, bergH * t, w, bergH / band + 1));
  }
  for (let k = 0; k < 40; k++) { const x = (k * 97.3) % w, y = (k * 53.7) % (bergH * .55); ctx.setFillColor(new Color("#FFFFFF", 0.25 + (k % 5) * 0.12)); ctx.fillEllipse(new Rect(x, y, 1.3, 1.3)); }
  const poly = (pts, col) => { const p = new Path(); p.addLines(pts.map(([x, y]) => new Point(x * w, y * bergH))); p.closeSubpath(); ctx.addPath(p); ctx.setFillColor(col); ctx.fillPath(); };
  poly([[0, .72], [.08, .62], [.15, .66], [.24, .52], [.32, .58], [.42, .46], [.5, .54], [.6, .44], [.7, .55], [.8, .48], [.9, .58], [1, .52], [1, 1.2], [0, 1.2]], new Color("#5A6A88", 0.75));
  poly([[0, .9], [.12, .74], [.22, .78], [.34, .56], [.45, .34], [.52, .26], [.57, .33], [.63, .24], [.7, .35], [.78, .32], [.88, .5], [1, .6], [1, 1.2], [0, 1.2]], new Color("#2A3242"));
  poly([[.45, .34], [.52, .26], [.57, .33], [.63, .24], [.7, .35], [.78, .32], [.82, .4], [.76, .41], [.72, .38], [.68, .45], [.63, .37], [.6, .45], [.56, .39], [.52, .46], [.49, .4], [.42, .43]], new Color("#D5DDE8", 0.85));
  poly([[.63, .24], [.7, .35], [.68, .45], [.63, .37]], new Color("#9AA8BD"));
  poly([[.52, .26], [.57, .33], [.56, .39], [.52, .46], [.5, .33]], new Color("#AEBACB"));
  poly([[0, 1], [.1, .86], [.2, .9], [.3, .8], [.42, .88], [.55, .82], [.66, .9], [.78, .8], [.9, .86], [1, .82], [1, 1.2], [0, 1.2]], new Color("#12161D"));
  for (let i = 0; i < 24; i++) { ctx.setFillColor(new Color("#0a0c0f", (i + 1) / 24)); ctx.fillRect(new Rect(0, bergH * (0.7 + i * 0.0125 * 2), w, bergH * 0.026 + 1)); }
  ctx.setFillColor(BG); ctx.fillRect(new Rect(0, bergH * 1.3, w, h));
  ctx.setFillColor(new Color("#0a0c0f", 0.25)); ctx.fillRect(new Rect(0, 0, w, bergH));
  return ctx.getImage();
}

// ---------- blocks
function kop(w, d, c, klein) {
  const nu = new Date();
  const k = w.addStack(); k.centerAlignContent();
  const l = k.addStack(); l.layoutVertically();
  label(l, DAGEN[nu.getDay()].toUpperCase(), klein ? 18 : 22, tekst, "bold");
  label(l, nu.getDate() + " " + MND[nu.getMonth()] + (d.wedstrijd_dagen != null ? "  ·  nog " + d.wedstrijd_dagen + " d tot de kwartmarathon" : ""), 10, new Color("#C9D3E3"));
  k.addSpacer();
  const pill = k.addStack(); pill.centerAlignContent(); pill.setPadding(4, 8, 4, 8); pill.cornerRadius = 11;
  pill.backgroundColor = new Color("#0C0F14", 0.7);
  label(pill, "● ", 9, c); label(pill, (statusTekst[d.status] || "–").split(" · ")[0], 11, tekst, "semi");
}

function ringBlok(w, d, size) {
  const r = w.addStack(); r.centerAlignContent();
  const img = r.addImage(ringenImg([d.herstel == null ? 0 : d.herstel / 100, d.slaap_u == null ? 0 : d.slaap_u / 8, (d.week_kracht || 0) / DOEL_WEEK], size));
  img.imageSize = new Size(size, size);
  r.addSpacer(12);
  const m = r.addStack(); m.layoutVertically(); m.spacing = 3;
  const rij = (i, naam, waarde, van) => {
    const s = m.addStack(); s.centerAlignContent();
    label(s, "● ", 9, new Color(RING[i][0])); label(s, naam, 11, zacht); s.addSpacer(8);
    label(s, waarde, 17, tekst, "bold"); s.addSpacer(3); label(s, van, 10, zacht);
  };
  m.spacing = 2;
  rij(0, "Herstel", nl(d.herstel), "/ 100");
  rij(1, "Slaap", nl(d.slaap_u, 1) + " u", d.slaapscore != null ? "score " + nl(d.slaapscore) + (d.slaapscore_bron === "apple" ? "" : "?") : "");
  rij(2, "Week", nl(d.week_kracht || 0), "/ " + DOEL_WEEK + " trainingen");
  return r;
}

function trainingBlok(w, d, maxItems, figH) {
  const box = w.addStack(); box.backgroundColor = new Color("#14171C", 0.92); box.cornerRadius = 14; box.setPadding(8, 8, 8, 10);
  box.borderColor = new Color("#272C34"); box.borderWidth = 1;
  const m = spieren(d.titel_echt || d.advies);
  const f = box.addStack(); f.layoutVertically();
  const duo = f.addStack(); duo.spacing = 0;
  const i1 = duo.addImage(figuurImg("front", m, figH * 0.42, figH)); i1.imageSize = new Size(figH * 0.42, figH);
  const i2 = duo.addImage(figuurImg("back", m, figH * 0.42, figH)); i2.imageSize = new Size(figH * 0.42, figH);
  box.addSpacer(8);
  const r = box.addStack(); r.layoutVertically(); r.spacing = 2;
  label(r, d.gedaan ? "✓ Gedaan vandaag" : "Training van vandaag", 9, d.gedaan ? kleur.groen : zacht, "semi");
  const t = r.addText(d.titel_echt || d.advies || "–"); t.font = Font.boldSystemFont(14); t.textColor = tekst; t.lineLimit = 2; t.minimumScaleFactor = 0.75;
  if (d.gedaan && d.trainingen_vandaag) label(r, d.trainingen_vandaag, 9, zacht);
  if (d.bedtijd && d.gedaan) label(r, "🛏 Vanavond slapen om " + d.bedtijd, 9, zacht);
  r.addSpacer(2);
  (d.gedaan ? [] : (d.onderdelen || [])).filter((o) => !/^(warming-up|cooling-down)/i.test(o)).slice(0, maxItems).forEach((o) => {
    const regel = r.addStack();
    label(regel, "• ", 9, new Color("#6FB1FF"));
    const tt = regel.addText(String(o).split(" · ")[0]); tt.font = Font.systemFont(9.5); tt.textColor = tekst; tt.lineLimit = 1; tt.minimumScaleFactor = 0.8;
  });
  r.addSpacer();
  return box;
}

function vitals(w, d) {
  const v = w.addStack(); v.spacing = 6;
  const tegel = (naam, waarde, sub, c) => {
    const s = v.addStack(); s.layoutVertically(); s.backgroundColor = vlak; s.cornerRadius = 9; s.setPadding(4, 7, 4, 7);
    label(s, naam, 8, zacht); const x = s.addStack(); x.bottomAlignContent(); label(x, waarde, 13, c || tekst, "semi"); if (sub) { x.addSpacer(2); label(x, sub, 8, zacht); }
  };
  tegel("HRV", nl(d.hrv), d.hrv_basis != null ? "/" + nl(d.hrv_basis) : "");
  tegel("Slaap-HR", nl(d.slaap_hr), "bpm", d.slaap_hr == null ? null : d.slaap_hr >= 50 ? kleur.rood : d.slaap_hr > 45 ? kleur.oranje : null);
  tegel("Score", nl(d.slaapscore) + (d.slaapscore_bron === "apple" ? "" : "?"), "", d.slaapscore_bron === "apple" ? null : kleur.oranje);
  tegel("VO₂max", nl(d.vo2max, 1), "");
}

function weekStrip(w, d, breedte) {
  if (!d.week_dagen.length) return;
  const rij = w.addStack(); rij.spacing = 3;
  const cw = (breedte - 18) / 7;
  d.week_dagen.forEach((dag) => {
    const k = rij.addStack(); k.layoutVertically(); k.size = new Size(cw, 50); k.cornerRadius = 8; k.setPadding(3, 3, 2, 3);
    k.backgroundColor = dag.vandaag ? new Color("#1F4FA8") : vlak;
    if (dag.vandaag) { k.borderColor = new Color("#3D7BFF"); k.borderWidth = 1; }
    const top = k.addStack(); top.centerAlignContent();
    label(top, dag.dag, 8, dag.vandaag ? tekst : zacht, "semi"); top.addSpacer();
    if (dag.gedaan) label(top, "✓", 8, kleur.groen, "bold");
    const t = k.addText(dag.tekst || (dag.verleden ? "rust" : "")); t.font = Font.semiboldSystemFont(7.5); t.textColor = tekst; t.lineLimit = 1; t.minimumScaleFactor = 0.6;
    const m = spieren(dag.tekst);
    const fr = k.addStack(); fr.addSpacer();
    const img = fr.addImage(figuurImg([...m].some((x) => ["rug", "hamstrings", "billen"].includes(x)) && !m.has("borst") && !m.has("quads") ? "back" : "front", m, 14, 28)); img.imageSize = new Size(14, 28);
    fr.addSpacer();
  });
}

function knop(rij, tekstKnop, url, breedte) {
  const k = rij.addStack();
  k.url = url; k.size = new Size(breedte, 24);
  k.backgroundColor = vlak; k.cornerRadius = 9; k.centerAlignContent();
  k.addSpacer(); label(k, tekstKnop, 11, tekst, "semi"); k.addSpacer();
}

function knoppen(w, d, breedte) {
  const rij = w.addStack(); rij.centerAlignContent();
  const derde = Math.floor((breedte - 12) / 3);
  knop(rij, d.slaapscore_bron === "apple" ? "😴 Score ✓" : "😴 Score", SLAAP_URL, derde); rij.addSpacer(6);
  knop(rij, "↻ Ververs", VERVERS_URL, derde); rij.addSpacer(6);
  knop(rij, "Dashboard ›", DASHBOARD, derde);
}

function voet(w, d) {
  const df = new DateFormatter(); df.dateFormat = "HH:mm";
  if (d.vers === false) return label(w, "⚠︎ Slaap van vannacht nog niet binnen · open Health Auto Export", 8, kleur.oranje);
  const sync = d.laatsteSync ? df.string(new Date(String(d.laatsteSync).replace(" ", "T").replace(/\+00$/, "+00:00"))) : "–";
  label(w, (d.bedtijd ? "🛏 Slapen om " + d.bedtijd + "  ·  " : "") + "sync " + sync + " · widget " + df.string(new Date()), 8, zacht);
}

// ---------- widget sizes
function bouwWidget(d, size) {
  const w = new ListWidget();
  w.backgroundColor = BG;
  w.url = DASHBOARD;
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  const c = kleur[d.status] || kleur.onbekend;

  if (size === "small") {
    w.backgroundImage = achtergrondImg(170, 170, 95);
    w.setPadding(10, 10, 10, 10);
    const t = w.addStack(); t.centerAlignContent();
    label(t, DAGEN[new Date().getDay()].slice(0, 2).toUpperCase() + " " + new Date().getDate(), 12, tekst, "bold"); t.addSpacer(); label(t, "●", 10, c);
    w.addSpacer(4);
    const r = w.addStack(); r.centerAlignContent();
    const img = r.addImage(ringenImg([d.herstel == null ? 0 : d.herstel / 100, d.slaap_u == null ? 0 : d.slaap_u / 8, (d.week_kracht || 0) / DOEL_WEEK], 70)); img.imageSize = new Size(70, 70);
    r.addSpacer(6);
    const m = r.addStack(); m.layoutVertically();
    label(m, nl(d.herstel), 24, tekst, "bold"); label(m, "herstel", 8, zacht);
    label(m, nl(d.slaap_u, 1) + " u", 12, new Color(RING[1][0]), "semi");
    w.addSpacer();
    const a = w.addText((d.gedaan ? "✓ " : "") + (d.titel_echt || d.advies || "–")); a.font = Font.semiboldSystemFont(11); a.textColor = tekst; a.lineLimit = 2; a.minimumScaleFactor = 0.7;
    return w;
  }

  if (size === "medium") {
    w.backgroundImage = achtergrondImg(340, 160, 80);
    w.setPadding(10, 12, 10, 12);
    const top = w.addStack(); top.centerAlignContent();
    label(top, DAGEN[new Date().getDay()].toUpperCase(), 16, tekst, "bold"); top.addSpacer();
    label(top, "● ", 9, c); label(top, (statusTekst[d.status] || "–").split(" · ")[0], 10, tekst, "semi");
    w.addSpacer(4);
    const mid = w.addStack(); mid.centerAlignContent();
    const ri = mid.addImage(ringenImg([d.herstel == null ? 0 : d.herstel / 100, d.slaap_u == null ? 0 : d.slaap_u / 8, (d.week_kracht || 0) / DOEL_WEEK], 74)); ri.imageSize = new Size(74, 74);
    mid.addSpacer(8);
    const m = mid.addStack(); m.layoutVertically(); m.spacing = 1;
    const kv = (i, n, v) => { const s = m.addStack(); s.centerAlignContent(); label(s, "● ", 7, new Color(RING[i][0])); label(s, n + " ", 9, zacht); label(s, v, 12, tekst, "bold"); };
    kv(0, "Herstel", nl(d.herstel)); kv(1, "Slaap", nl(d.slaap_u, 1) + " u"); kv(2, "Week", nl(d.week_kracht || 0) + "/" + DOEL_WEEK);
    m.addSpacer(3);
    const tt = m.addText((d.gedaan ? "✓ " : "") + (d.titel_echt || d.advies || "–")); tt.font = Font.semiboldSystemFont(11); tt.textColor = tekst; tt.lineLimit = 2; tt.minimumScaleFactor = 0.75;
    mid.addSpacer();
    const sp = spieren(d.titel_echt || d.advies);
    const f1 = mid.addImage(figuurImg("front", sp, 34, 80)); f1.imageSize = new Size(34, 80);
    const f2 = mid.addImage(figuurImg("back", sp, 34, 80)); f2.imageSize = new Size(34, 80);
    w.addSpacer();
    knoppen(w, d, 316);
    return w;
  }

  // large (and extra large): everything
  w.backgroundImage = achtergrondImg(340, 360, 110);
  w.setPadding(11, 12, 10, 12);
  kop(w, d, c, false);
  w.addSpacer(4);
  ringBlok(w, d, 64);
  w.addSpacer(5);
  trainingBlok(w, d, 3, 60);
  w.addSpacer(5);
  vitals(w, d);
  w.addSpacer(5);
  weekStrip(w, d, 314);
  w.addSpacer();
  if (d.vers === false) { voet(w, d); w.addSpacer(2); }
  knoppen(w, d, 314);
  return w;
}

function foutWidget(msg) {
  const w = new ListWidget();
  w.backgroundColor = BG;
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
  // Show Apple's score as soon as it is typed in; the recovery score follows at the next run.
  if (d.slaapscore_bron !== "apple" && d.datum === vandaagIso()) {
    try {
      const a = await laadAppleScore();
      if (a != null) { d.slaapscore = a; d.slaapscore_bron = "apple"; }
    } catch (e) { /* keep the estimate */ }
  }
  // Already trained today? Then the session shows as done.
  try {
    const tr = await laadTrainingVandaag();
    if (tr.length && !/^rust/i.test(d.advies || "")) { d.gedaan = true; d.trainingen_vandaag = tr.map((x) => Math.round(Number(x.min)) + " min").join(" + ") + " getraind"; }
  } catch (e) { /* not important */ }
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
