"use strict";
/* YouTube公開スケジュール（再設計版 2026-12-01）
   トップ画面は各話の「タイトル・現在の状態・公開日・再生数」を一目で確認するボード。
   状態の正本はリポジトリの status.json（チャンネル・話数・状態・公開日・タイトル。
   タイトルは2026-12-01のレイナの決定で全話分を入れる。企画内容は入れない）。
   再生数は stats.json（モチが節目ごとに更新）。制作報告に合わせてモチが更新し、
   アプリは開くたびに読み込む。このアプリ側で状態を編集する機能は持たない。
   確認できていない話は status.json 側で "unknown"（未確認）とし、
   公開日が決まっていない話は date を null（未定）にする。推測では埋めない。
   ネタ倉庫は従来どおり表示だけ（正本は非公開リポジトリ eastradio-ideas の ideas.json）。
   読み取りキーは localStorage の専用キーにだけ置く。 */

const STATUSES = {
  script_writing: { label: "台本作成中",     dot: "#f97316", chipBg: "#ffedd5", chipFg: "#9a3412" },
  script_done:    { label: "台本完成",       dot: "#eab308", chipBg: "#fef9c3", chipFg: "#854d0e" },
  audio:          { label: "音声制作中",     dot: "#3b82f6", chipBg: "#dbeafe", chipFg: "#1e40af" },
  video:          { label: "動画組み立て中", dot: "#3b82f6", chipBg: "#dbeafe", chipFg: "#1e40af" },
  assembled:      { label: "組み立て完了",   dot: "#6366f1", chipBg: "#e0e7ff", chipFg: "#3730a3" },
  unlisted:       { label: "限定公開中",     dot: "#a855f7", chipBg: "#f3e8ff", chipFg: "#6b21a8" },
  scheduled:      { label: "公開予約中",     dot: "#22c55e", chipBg: "#dcfce7", chipFg: "#166534" },
  published:      { label: "公開済み",       dot: "#ffffff", ring: "#9ca3af", chipBg: "#15803d", chipFg: "#ffffff" },
  cancelled:      { label: "没（公開中止）", dot: "#6b7280", chipBg: "#e5e7eb", chipFg: "#374151" },
  unknown:        { label: "未確認",         dot: "#9ca3af", chipBg: "#e5e7eb", chipFg: "#374151" }
};
function statusChipHtml(st) {
  return '<span class="stchip" style="background:' + (st.chipBg || "#e5e7eb") + ";color:" + (st.chipFg || "#374151") + '">' + st.label + "</span>";
}
const CHANNELS = {
  east:    { label: "イーストラジオ045",   bg: "#dbeafe", fg: "#1e40af", bar: "#3b82f6", color: "#3b82f6", tint: "rgba(59,130,246,.18)", sub: "日本語 ・ 火曜／金曜 19:00" },
  fareast: { label: "Far East RADIO 045", bg: "#dcfce7", fg: "#166534", bar: "#22c55e", color: "#22c55e", tint: "rgba(34,197,94,.16)", sub: "英語 ・ 月曜／木曜 9:00" },
  shinen:  { label: "時代の暗渠",         bg: "#f3e8ff", fg: "#6b21a8", bar: "#a855f7", color: "#a855f7", tint: "rgba(168,85,247,.18)", sub: "歴史ドキュメンタリー ・ 水曜／土曜 19:00" },
  cross:   { label: "EAST CROSS",         bg: "#fef3c7", fg: "#92400e", bar: "#f59e0b", color: "#f59e0b", tint: "rgba(245,158,11,.16)", sub: "準備中" },
  puroresu:{ label: "プロレス浪漫飛行",   short: "プロレス",   bg: "#fee2e2", fg: "#991b1b", bar: "#dc2626", color: "#dc2626", tint: "rgba(220,38,38,.16)", sub: "日本語 ・ プロレス ・ 火曜／金曜 17:00（〜2026年）／月曜／水曜／金曜 17:00（2027年〜）" },
  shikaku: { label: "真実の死角",         short: "死角",         bg: "#e2e8f0", fg: "#0f172a", bar: "#334155", color: "#334155", tint: "rgba(51,65,85,.16)", sub: "日本語 ・ 未解決事件ドキュメンタリー ・ 日曜" },
  moshimo: { label: "空想科学特区",       short: "空想",       bg: "#e0e7ff", fg: "#312e81", bar: "#4338ca", color: "#4338ca", tint: "rgba(67,56,202,.16)", sub: "日本語 ・ 水曜／土曜 17:00（〜2026年）／火曜／木曜／土曜 17:00（2027年〜）" },
  rin:     { label: "リン -Rin Official-", short: "リン", bg: "#fae8ff", fg: "#701a75", bar: "#c026d3", color: "#c026d3", tint: "rgba(192,38,211,.16)", sub: "音楽 ・ 不定期公開 ／ 作業用BGM（約120分）も制作予定" }
};
const CHANNEL_ORDER = ["east", "fareast", "shinen", "cross", "puroresu", "shikaku", "moshimo", "rin"];
/* 廃止済みチャンネル（2026-12-05 レイナ決定で shinen・shikaku も廃止）：主一覧と公開予定一覧に出さない。データ自体は残し、カレンダーには残る */
const ABOLISHED_CH = ["east", "shinen", "shikaku"];
const STATUS_CACHE_LS = "eastradio-schedule-status-cache";

function esc(s) { return String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function pad2(n) { return String(n).padStart(2, "0"); }
function statusOf(e) { return STATUSES[e && e.status] || STATUSES.unknown; }
function fmtDate(ymd) {
  if (!ymd) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd));
  if (!m) return null;
  const dow = "日月火水木金土"[new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay()];
  return Number(m[2]) + "/" + Number(m[3]) + "(" + dow + ")";
}
function fmtUpdated(iso) {
  const d = new Date(iso || "");
  if (isNaN(d)) return "";
  return "状態は " + (d.getMonth() + 1) + "月" + d.getDate() + "日 " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + " 時点の情報です";
}


/* ----- 月間公開カレンダー（2026-12-02 友依頼） -----
   正本は status.json のみ。カレンダー専用データは作らない。
   基本公開曜日：〜2026年は 月=fareast／火=puroresu／木=fareast／金=puroresu。
   2027年からは（2026-12-12 レイナ決定）月=fareast+puroresu／火=moshimo／水=puroresu／木=fareast+moshimo／金=puroresu／土=moshimo／日=なし。週間8本。
   Far East RADIO 045 は2027年も月曜／木曜 9:00で継続（継続期間は未確定）、リンは不定期のため未登録判定の対象外。
   未登録の判定範囲：データ開始日(2026-11-24)から「今日+7日」まで。
   それより先の未来は未定が通常のため空白にする（警告も出さない）。 */
const EXPECTED_BY_DOW = { 0: [], 1: ["fareast"], 2: ["puroresu"], 3: [], 4: ["fareast"], 5: ["puroresu"], 6: [] };
const EXPECTED_BY_DOW_2027 = { 0: [], 1: ["fareast", "puroresu"], 2: ["moshimo"], 3: ["puroresu"], 4: ["fareast", "moshimo"], 5: ["puroresu"], 6: ["moshimo"] };
const SCHEDULE_2027_START = "2027-01-01";
const MISSING_START = "2026-11-24";
/* 対象外の枠：2026-12-01 east は第3話を 12/2 19:00 へ予約し直し済みのため未登録にしない（2026-12-02 レイナ指示「新しい予約したんだからいい」）。2026-12-18 puroresu は第6話を 12/20 へ移動済みのため未登録にしない（2026-12-20 レイナ指示） */
const MISSING_EXEMPT = { "2026-12-01|east": true, "2026-12-18|puroresu": true };
let calCursor = null;           // {y, m} 表示中の月（mは0始まり）
let boardDataCache = null, boardStatsCache = null;
function ymdOf(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
function todayYmd() { return ymdOf(new Date()); }
function horizonYmd() { const d = new Date(); d.setDate(d.getDate() + 7); return ymdOf(d); }
function epDateTime(e) {
  if (!e || !e.date) return null;
  const t = /^(\d{2}):(\d{2})/.test(e.time || "") ? e.time : "19:00";
  const d = new Date(e.date + "T" + t + ":00");
  return isNaN(d) ? null : d;
}
function isOverdue(e) { const dt = epDateTime(e); return !!dt && dt < new Date() && e.status !== "published"; }
function expectedSlots(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd); if (!m) return [];
  const table = ymd >= SCHEDULE_2027_START ? EXPECTED_BY_DOW_2027 : EXPECTED_BY_DOW;
  return table[new Date(+m[1], +m[2] - 1, +m[3]).getDay()] || [];
}
function missingSlots(items, fromYmd, toYmd) {
  const out = [];
  const have = new Set(items.filter(e => e && e.date).map(e => e.date + "|" + e.ch));
  const firstDate = {};
  items.forEach(e => { if (e && e.date && (!firstDate[e.ch] || e.date < firstDate[e.ch])) firstDate[e.ch] = e.date; });
  let d = new Date(fromYmd + "T00:00:00"); const end = new Date(toYmd + "T00:00:00");
  while (d <= end) {
    const ymd = ymdOf(d);
    for (const ch of expectedSlots(ymd)) if (firstDate[ch] && ymd >= firstDate[ch] && !MISSING_EXEMPT[ymd + "|" + ch] && !have.has(ymd + "|" + ch)) out.push({ date: ymd, ch: ch });
    d.setDate(d.getDate() + 1);
  }
  return out;
}
function reservationText(e) {
  if (!e) return "未登録";
  if (e.status === "published") return "公開済み（予約完了）";
  if (e.status === "scheduled") return "予約済み";
  if (e.date) return "予約未確認";
  return "公開日未定のため未設定";
}
function publishedText(e) {
  if (!e) return "未登録";
  if (e.status === "published") return "公開確認済み";
  if (isOverdue(e)) return "要確認（公開時刻を過ぎても未確認）";
  return "未公開（予定）";
}
function viewsForEpisode(e, stats) {
  if (!stats || !stats.views) return null;
  if (e.vid && stats.views["vid:" + e.vid] !== undefined) return stats.views["vid:" + e.vid];
  return stats.views[e.ch + ":" + e.ep];
}

function detailHtmlForEpisode(e, stats) {
  const c = CHANNELS[e.ch] || { label: e.ch };
  const st = statusOf(e);
  const views = viewsForEpisode(e, stats);
  const d = fmtDate(e.date);
  return '<div class="detailcard" style="border-left:6px solid ' + (c.bar || "#999") + '">' +
    '<div class="dtitle">' + esc(c.label) + " 第" + esc(e.ep) + "話</div>" +
    (e.title ? '<div class="drow"><span>タイトル</span><b>' + esc(e.title) + "</b></div>" : "") +
    '<div class="drow"><span>公開予定日時</span><b>' + (d ? d + " " + esc(e.time || "19:00") : "未定") + "</b></div>" +
    '<div class="drow"><span>現在の制作工程</span><b>' + st.label + "</b></div>" +
    '<div class="drow"><span>予約公開状況</span><b>' + reservationText(e) + "</b></div>" +
    '<div class="drow"><span>一般公開確認状況</span><b>' + publishedText(e) + "</b></div>" +
    (Number.isSafeInteger(views) && views >= 0 ? '<div class="drow"><span>再生数</span><b>' + views.toLocaleString("ja-JP") + "回</b></div>" : "") +
    "</div>";
}
function showDetail(html) {
  const box = document.getElementById("calDetail");
  box.innerHTML = html;
  box.style.display = "";
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
function showEpisodeDetail(ch, ep, date, time) {
  const items = (boardDataCache && boardDataCache.episodes) || [];
  /* リンのように同じ話数に予告・本編・宣伝の3件がある場合があるため、日時でも絞り込む（先頭の1件だけ開いてしまう不具合の修正） */
  let e = null;
  if (date) {
    const cands = items.filter(x => x && x.ch === ch && String(x.ep) === String(ep) && x.date === date);
    e = cands.find(x => !time || x.time === time) || cands[0] || null;
  }
  if (!e) e = items.find(x => x && x.ch === ch && String(x.ep) === String(ep));
  if (e) showDetail(detailHtmlForEpisode(e, boardStatsCache));
}
function detailClick(el) {
  showEpisodeDetail(el.getAttribute("data-ch"), el.getAttribute("data-ep"), el.getAttribute("data-date"), el.getAttribute("data-time"));
}
function showMissingDetail(ymd, ch) {
  const c = CHANNELS[ch] || { label: ch };
  const d = fmtDate(ymd);
  const t = ch === "fareast" ? "09:00" : (ch === "puroresu" || ch === "moshimo") ? "17:00" : "19:00";
  showDetail('<div class="detailcard" style="border-left:6px solid ' + (c.bar || "#999") + '">' +
    '<div class="dtitle">' + esc(c.label) + " 未登録</div>" +
    '<div class="drow"><span>公開予定日時</span><b>' + (d || ymd) + " " + t + "（基本公開曜日）</b></div>" +
    '<div class="drow"><span>状態</span><b>この日の動画が status.json に登録されていません</b></div></div>');
}
function renderCalendar(items) {
  const now = new Date();
  if (!calCursor) calCursor = { y: now.getFullYear(), m: now.getMonth() };
  document.getElementById("calMonthTitle").textContent = calCursor.y + "年" + (calCursor.m + 1) + "月";
  const byDate = {};
  /* 廃止済みチャンネルはカレンダーにも出さない（2026-12-05 レイナ指示）。データ自体は status.json に残す */
  items.forEach(e => { if (e && e.date && !ABOLISHED_CH.includes(e.ch)) { (byDate[e.date] = byDate[e.date] || []).push(e); } });
  const miss = {};
  missingSlots(items, MISSING_START, horizonYmd()).forEach(s => { (miss[s.date] = miss[s.date] || []).push(s.ch); });
  const first = new Date(calCursor.y, calCursor.m, 1);
  const startOffset = (first.getDay() + 6) % 7; // 月曜始まり
  const gridStart = new Date(calCursor.y, calCursor.m, 1 - startOffset);
  const tYmd = todayYmd();
  const daysInMonth = new Date(calCursor.y, calCursor.m + 1, 0).getDate();
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
  let html = "";
  for (let i = 0; i < totalCells; i++) {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    const ymd = ymdOf(d);
    const inMonth = d.getMonth() === calCursor.m;
    const eps = (byDate[ymd] || []).slice().sort((a, b) => CHANNEL_ORDER.indexOf(a.ch) - CHANNEL_ORDER.indexOf(b.ch) || (Number(a.ep) || 0) - (Number(b.ep) || 0));
    let chips = eps.map(e => {
      const c = CHANNELS[e.ch] || {};
      /* 警告文言（要確認）はカレンダーに出さない。状態の詳細はタップ先の詳細で確認できる */
      const kind = /Shorts/.test(e.title || "") ? "Shorts" : "本編";
      return '<button type="button" class="calchip" data-ch="' + esc(e.ch) + '" data-ep="' + esc(e.ep) + '" data-date="' + esc(e.date || "") + '" data-time="' + esc(e.time || "") + '" style="background:' + (c.tint || "#333") + ";color:" + (c.fg || "#111") + ";border-left:4px solid " + (c.bar || "#999") + '">' + esc(c.short || c.label || e.ch) + esc(e.ep) + " " + kind + (e.status === "published" ? " 公開済" : "") + "</button>";
    }).join("");
    if (inMonth || eps.length) {
      chips += (miss[ymd] || []).filter(ch => inMonth).map(ch => {
        const c = CHANNELS[ch] || {};
        return '<button type="button" class="calchip missing" data-miss="' + ymd + "|" + ch + '" style="color:' + (c.bar || "#999") + ";border-color:" + (c.bar || "#999") + '">未登録</button>';
      }).join("");
    }
    html += '<div class="calcell' + (inMonth ? "" : " out") + (ymd === tYmd ? " today" : "") + '">' +
      '<div class="calday">' + d.getDate() + "</div>" + chips + "</div>";
  }
  const grid = document.getElementById("calGrid");
  grid.innerHTML = html;
  grid.querySelectorAll("[data-ep]").forEach(b => b.addEventListener("click", () => detailClick(b)));
  grid.querySelectorAll("[data-miss]").forEach(b => b.addEventListener("click", () => { const p = b.getAttribute("data-miss").split("|"); showMissingDetail(p[0], p[1]); }));
}
function computeWarnings(items) {
  const warns = [];
  items.forEach(e => {
    if (!e || !e.date) return;
    if (isOverdue(e)) warns.push({ kind: "要確認", ch: e.ch, ep: e.ep, date: e.date, text: "公開時刻を過ぎても公開未確認" });
    else if (e.status !== "scheduled" && e.status !== "published") {
      const dt = epDateTime(e); const lim = new Date(); lim.setDate(lim.getDate() + 7);
      if (dt && dt <= lim) warns.push({ kind: "予約未確認", ch: e.ch, ep: e.ep, date: e.date, text: "公開日が7日以内ですが公開予約が未設定（現在：" + statusOf(e).label + "）" });
    }
  });
  missingSlots(items, MISSING_START, horizonYmd()).forEach(s => {
    warns.push({ kind: "未登録", ch: s.ch, ep: null, date: s.date, text: "基本公開曜日ですが動画が登録されていません" });
  });
  warns.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return warns;
}
function renderWarnings(items) {
  const box = document.getElementById("warnBox");
  if (!box) return; /* 警告セクションは一覧画面から外した（警告自体は詳細側で確認できる） */
  const warns = computeWarnings(items);
  if (!warns.length) { box.innerHTML = '<p class="muted" style="margin:0">警告はありません。</p>'; return; }
  box.innerHTML = warns.map(w => {
    const c = CHANNELS[w.ch] || {};
    return '<div class="warnrow"><span class="warnkind">' + w.kind + "</span>" +
      '<span class="warnmain">' + esc(c.label || w.ch) + (w.ep ? " 第" + esc(w.ep) + "話" : "") + " ・ " + esc(fmtDate(w.date) || w.date) + " 19:00</span>" +
      '<span class="warntext">' + esc(w.text) + "</span></div>";
  }).join("");
}
function renderUpNext(items, stats) {
  const box = document.getElementById("upNextList");
  if (!box) return;
  const t = todayYmd();
  const next = items.filter(e => e && e.date && e.date >= t && e.status !== "published" && e.status !== "cancelled" && !ABOLISHED_CH.includes(e.ch))
    .slice().sort((a, b) => String(a.date + (a.time || "")).localeCompare(String(b.date + (b.time || ""))) || CHANNEL_ORDER.indexOf(a.ch) - CHANNEL_ORDER.indexOf(b.ch)).slice(0, 10);
  if (!next.length) { box.innerHTML = '<p class="muted">これからの公開予定はありません。</p>'; return; }
  box.innerHTML = next.map(e => {
    const c = CHANNELS[e.ch] || {}; const st = statusOf(e);
    const views = viewsForEpisode(e, stats);
    return '<button type="button" class="nextcard" data-ch="' + esc(e.ch) + '" data-ep="' + esc(e.ep) + '" data-date="' + esc(e.date || "") + '" data-time="' + esc(e.time || "") + '" style="border-left-color:' + (c.bar || "#999") + '">' +
      '<span class="nextdate">' + esc(fmtDate(e.date) || e.date) + " " + esc(e.time || "19:00") + (e.date === t ? '<span class="todaybadge">今日</span>' : "") + "</span>" +
      '<span class="nextchan" style="color:' + (c.fg || "#111827") + '">' + esc(c.label || e.ch) + " 第" + esc(e.ep) + "話</span>" +
      (e.title ? '<span class="eptitle">' + esc(e.title) + "</span>" : "") +
      '<span class="nextmeta">' + statusChipHtml(st) +
      (Number.isSafeInteger(views) && views >= 0 ? '<span class="epviews">▶ ' + views.toLocaleString("ja-JP") + "回</span>" : "") + "</span>" +
      "</button>";
  }).join("");
  box.querySelectorAll("[data-ep]").forEach(b => b.addEventListener("click", () => detailClick(b)));
}
function renderViewsList(items, stats) {
  const box = document.getElementById("viewsList");
  if (!box) return;
  /* 公開済みの再生数はここにまとめて出す（2026-12-29 レイナ「再生数がわからん」への対応）。
     新しい順。再生数がまだ記録されていないものは「再生数：未記録」と明示する */
  const pub = items.filter(e => e && e.status === "published" && !ABOLISHED_CH.includes(e.ch))
    .slice().sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(b.time || "").localeCompare(String(a.time || "")) || CHANNEL_ORDER.indexOf(a.ch) - CHANNEL_ORDER.indexOf(b.ch));
  if (!pub.length) { box.innerHTML = '<p class="muted">公開済みの動画はまだありません。</p>'; return; }
  box.innerHTML = pub.map(e => {
    const c = CHANNELS[e.ch] || {};
    const views = viewsForEpisode(e, stats);
    const has = Number.isSafeInteger(views) && views >= 0;
    return '<button type="button" class="viewrow" data-ch="' + esc(e.ch) + '" data-ep="' + esc(e.ep) + '" data-date="' + esc(e.date || "") + '" data-time="' + esc(e.time || "") + '">' +
      '<span class="viewmain">' +
      '<span class="viewdate">' + esc(fmtDate(e.date) || e.date || "日付不明") + " " + esc(e.time || "") + " 公開</span>" +
      '<span class="viewchan" style="color:' + (c.fg || "#111827") + '">' + esc(c.label || e.ch) + " 第" + esc(e.ep) + "話</span>" +
      (e.title ? '<span class="eptitle">' + esc(e.title) + "</span>" : "") +
      "</span>" +
      (has ? '<span class="viewnum">▶ ' + views.toLocaleString("ja-JP") + "<small> 回</small></span>" : '<span class="viewnum" style="font-size:14px;color:#6b7280">再生数：未記録</span>') +
      "</button>";
  }).join("");
  box.querySelectorAll("[data-ep]").forEach(b => b.addEventListener("click", () => detailClick(b)));
}
function renderPublishList(items, stats) {
  const box = document.getElementById("publishList");
  /* 廃止済みチャンネルは主一覧に出さない（データ自体は残し、カレンダーには残る）。
     過去の公開済みは一覧に出さない（カレンダーで見られる）。2026-12-29 レイナ「見にくい」への対応 */
  const t = todayYmd();
  const dated = items.filter(e => e && e.date && e.date >= t && e.status !== "cancelled" && !ABOLISHED_CH.includes(e.ch)).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)) || CHANNEL_ORDER.indexOf(a.ch) - CHANNEL_ORDER.indexOf(b.ch));
  if (!dated.length) { box.innerHTML = '<p class="muted">今日以降の公開予定はありません。</p>'; return; }
  box.innerHTML = dated.map(e => {
    const c = CHANNELS[e.ch] || {}; const st = statusOf(e);
    const views = viewsForEpisode(e, stats);
    return '<button type="button" class="pubrow" data-ch="' + esc(e.ch) + '" data-ep="' + esc(e.ep) + '" data-date="' + esc(e.date || "") + '" data-time="' + esc(e.time || "") + '">' +
      '<span class="pubtop"><span class="pubdate">' + esc(fmtDate(e.date) || e.date) + " " + esc(e.time || "19:00") + "</span>" + statusChipHtml(st) + "</span>" +
      '<span class="pubchan" style="color:' + (c.fg || "#111827") + '">' + esc(c.label || e.ch) + " 第" + esc(e.ep) + "話</span>" +
      (e.title ? '<span class="eptitle">' + esc(e.title) + "</span>" : "") +
      (Number.isSafeInteger(views) && views >= 0 ? '<span class="epviews">▶ ' + views.toLocaleString("ja-JP") + "回</span>" : "") +
      "</button>";
  }).join("");
  box.querySelectorAll("[data-ep]").forEach(b => b.addEventListener("click", () => detailClick(b)));
}

/* ----- 最新版へ更新（古い版の残りを消して読み直す） ----- */
async function forceUpdate() {
  try {
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const r of regs) await r.unregister();
    }
    if (window.caches) {
      const keys = await caches.keys();
      for (const k of keys) await caches.delete(k);
    }
  } catch (e) { /* 消せなくても読み直しはする */ }
  location.reload();
}

/* ----- 画面切り替え（下タブ） ----- */
let currentTab = "scrList";
function show(id) {
  document.querySelectorAll(".screen").forEach(el => el.style.display = "none");
  document.getElementById(id).style.display = "block";
  window.scrollTo(0, 0);
}
function showTab(id) {
  currentTab = id;
  document.getElementById("tabList").classList.toggle("on", id === "scrList");
  document.getElementById("tabIdeas").classList.toggle("on", id === "scrIdeas");
  document.getElementById("tabSettings").classList.toggle("on", id === "scrSettings");
  if (id === "scrList") loadBoard();
  if (id === "scrIdeas") loadIdeas();
  if (id === "scrSettings") renderSettings();
  show(id);
}

/* ----- 公開スケジュール（状態ボード） -----
   status.json を開くたびに取り直す。取れたら localStorage に控えを取り、
   取れなかったら前回分を「前回取得分」と明示して出す。 */
function renderBoard(data, notice, stats) {
  boardDataCache = data; boardStatsCache = stats;
  const nbox = document.getElementById("boardNotice");
  const stamp = stats && stats.updated ? new Date(stats.updated) : null;
  const validStamp = stamp && Number.isFinite(stamp.getTime()) && stamp.getTime() <= Date.now();
  const statsNotice = validStamp
    ? "再生数：最終確認 " + stamp.toLocaleString("ja-JP", {timeZone:"Asia/Tokyo", hour12:false}) + "（保存値・リアルタイムではありません）"
    : "再生数：取得日時未確認";
  const combinedNotice = [notice, statsNotice].filter(Boolean).join(" / ");
  nbox.textContent = combinedNotice;
  nbox.style.display = "";
  const box = document.getElementById("episodeList");
  const upd = document.getElementById("boardUpdated");
  const items = (data && Array.isArray(data.episodes)) ? data.episodes : [];
  if (!items.length) {
    box.innerHTML = '<p class="muted">表示できる話がありません。</p>';
    document.getElementById("calGrid").innerHTML = "";
    const wb = document.getElementById("warnBox"); if (wb) wb.innerHTML = "";
    document.getElementById("publishList").innerHTML = "";
    const un = document.getElementById("upNextList"); if (un) un.innerHTML = "";
    const vl = document.getElementById("viewsList"); if (vl) vl.innerHTML = "";
    if (upd) upd.textContent = "";
    return;
  }
  renderCalendar(items);
  renderWarnings(items);
  renderUpNext(items, stats);
  renderViewsList(items, stats);
  renderPublishList(items, stats);
  /* 制作進捗一覧：公開済みは除外する（公開履歴はカレンダーと公開予定一覧に残る。2026-12-02 友依頼）
     廃止済みの east も主一覧から外す（2026-12-05 レイナ指示。データ自体は残し、カレンダーには残る）
     一覧の各カードに出すのは 話数・タイトル・状態チップ・公開日・再生数 だけ */
  /* 予約済みは上の「今日・これから」と「公開予定一覧」に出るので、ここは制作中だけに絞る（二重表示をなくす） */
  const visible = items.filter(e => e && e.status !== "published" && e.status !== "scheduled" && e.status !== "cancelled" && !ABOLISHED_CH.includes(e.ch));
  let html = "";
  for (const key of CHANNEL_ORDER) {
    if (ABOLISHED_CH.includes(key)) continue;
    const group = visible.filter(e => e && e.ch === key).sort((a, b) => (Number(a.ep) || 0) - (Number(b.ep) || 0));
    if (!group.length) continue;
    const c = CHANNELS[key];
    html += '<div class="chhead" style="background:' + c.bg + ";color:" + c.fg + ";border-left:8px solid " + c.bar + '">' +
      '<span class="chname">' + c.label + "</span></div>";
    html += group.map(e => {
      const st = statusOf(e);
      const d = fmtDate(e.date);
      const views = viewsForEpisode(e, stats);
      return '<div class="eprow">' +
        '<div class="eptop">' +
        '<span class="epno" style="color:' + c.fg + '">第' + esc(e.ep) + '話</span>' +
        statusChipHtml(st) +
        (d ? '<span class="epdate">' + d + (e.time ? " " + esc(e.time) : "") + "</span>" : '<span class="epdate none">未定</span>') +
        "</div>" +
        (e.title ? '<div class="eptitle">' + esc(e.title) + "</div>" : "") +
        (Number.isSafeInteger(views) && views >= 0 ? '<div class="epviews">▶ ' + views.toLocaleString("ja-JP") + "回</div>" : "") +
        "</div>";
    }).join("");
  }
  box.innerHTML = html || '<p class="muted">制作中の話はありません。</p>';
  /* 取得時刻などのメタ情報は一覧に出さない（2026-12-05 レイナ指示） */
  if (upd) upd.textContent = "";
}
async function loadBoard() {
  let stats = null;
  try {
    const sres = await fetch("stats.json?t=" + Date.now(), { cache: "no-store" });
    if (sres.ok) { const candidate = await sres.json(); if (candidate && candidate.views && typeof candidate.views === "object") stats = candidate; }
  } catch (e) { /* 再生数が取れなくてもボードは出す */ }
  try {
    const res = await fetch("status.json?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) throw new Error("http " + res.status);
    const data = await res.json();
    if (!data || !Array.isArray(data.episodes)) throw new Error("bad json");
    try { localStorage.setItem(STATUS_CACHE_LS, JSON.stringify({ fetchedAt: new Date().toISOString(), data: data, stats: stats })); } catch (e) {}
    renderBoard(data, "", stats);
  } catch (err) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STATUS_CACHE_LS) || "null"); } catch (e) {}
    if (saved && saved.data && Array.isArray(saved.data.episodes)) {
      const when = saved.fetchedAt ? saved.fetchedAt.replace("T", " ").slice(0, 16) : "日時不明";
      renderBoard(saved.data, "前回取得分を表示中（取得日時：" + when + "）", stats || saved.stats);
    } else {
      renderBoard(null, "", stats);
      document.getElementById("episodeList").innerHTML = '<p class="muted">状態を取得できませんでした。通信できる場所で開き直してください。</p>';
    }
  }
}

/* ----- ネタ倉庫（ideas.json・非公開リポジトリ・読み取り専用） -----
   正本は非公開リポジトリ k017dam-ops/eastradio-ideas の ideas.json（スキーマは IDEAS_JSON.md）。
   GitHub API の contents エンドポイントを、読み取りキー付きで叩いて表示だけする。
   キーと取得キャッシュは localStorage の専用キーにだけ置く。 */
const IDEAS_KEY_LS = "eastradio-schedule-ideas-key";
const IDEAS_CACHE_LS = "eastradio-schedule-ideas-cache";
const IDEAS_API_URL = "https://api.github.com/repos/k017dam-ops/eastradio-ideas/contents/ideas.json";
/* 分類・状態のラベルは IDEAS_JSON.md の対応表どおり */
const IDEA_CATEGORIES = {
  favorite:  { label: "好きな作品・人物",     bg: "#fce7f3", fg: "#9d174d" },
  views:     { label: "再生数を意識した企画", bg: "#e0f2fe", fg: "#075985" },
  crossover: { label: "ジャンル横断企画",     bg: "#ede9fe", fg: "#5b21b6" },
  timely:    { label: "時事企画",             bg: "#fef3c7", fg: "#92400e" },
  series:    { label: "長期シリーズ",         bg: "#dcfce7", fg: "#166534" }
};
const IDEA_STATUSES = {
  candidate: { label: "候補",     bg: "#e5e7eb", fg: "#374151", bar: "#9ca3af" },
  adopted:   { label: "採用済み", bg: "#dcfce7", fg: "#166534", bar: "#16a34a" },
  hold:      { label: "保留",     bg: "#fef3c7", fg: "#92400e", bar: "#f59e0b" },
  producing: { label: "制作中",   bg: "#dbeafe", fg: "#1e40af", bar: "#2563eb" },
  produced:  { label: "制作済み", bg: "#ede9fe", fg: "#5b21b6", bar: "#8b5cf6" }
};
let ideasFilter = "all";
let ideasItemsCache = null;   // 直近に描画した企画（分類フィルタの切り替え用）
let ideasNoticeText = "";
function ideaCategoryOf(it) {
  return IDEA_CATEGORIES[it.category] || { label: String(it.category || "その他"), bg: "#e5e7eb", fg: "#374151" };
}
function ideaStatusOf(it) { return IDEA_STATUSES[it.status] || IDEA_STATUSES.candidate; }
function fmtIdeaDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  if (!m) return "";
  return Number(m[2]) + "/" + Number(m[3]);
}
function sortIdeaItems(items) {
  return items.slice().sort((a, b) =>
    String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")) ||
    String(a.id || "").localeCompare(String(b.id || "")));
}
function ideaItemHtml(it) {
  const cat = ideaCategoryOf(it), st = ideaStatusOf(it);
  let chips = '<span class="catchip" style="background:' + cat.bg + ";color:" + cat.fg + '">' + esc(cat.label) + "</span>" +
    '<span class="catchip" style="background:' + st.bg + ";color:" + st.fg + '">' + esc(st.label) + "</span>";
  if (it.priority === "high") chips += '<span class="catchip" style="background:#fee2e2;color:#b91c1c">優先度：高</span>';
  if (it.priority === "low") chips += '<span class="catchip" style="background:#f1f5f9;color:#64748b">優先度：低</span>';
  if (it.needsPrep) chips += '<span class="catchip" style="background:#fff7ed;color:#9a3412">事前準備あり</span>';
  if (it.linkedSchedule && it.linkedSchedule.episode != null && it.linkedSchedule.episode !== "") {
    chips += '<span class="catchip" style="background:#dcfce7;color:#166534">第' + esc(it.linkedSchedule.episode) + "話の制作予定へ移行済み</span>";
  }
  return '<div class="prodcard" style="border-left-color:' + st.bar + '">' +
    '<div class="title">' + esc(it.title) + "</div>" +
    '<div class="prodmeta">' + chips + "</div>" +
    (it.summary ? '<div style="font-size:14.5px;line-height:1.65;margin-top:8px;white-space:pre-wrap;word-break:break-word">' + esc(it.summary) + "</div>" : "") +
    (it.timing ? '<div class="sub">公開時期の候補：' + esc(it.timing) + "</div>" : "") +
    (it.memo ? '<div class="memo">メモ：' + esc(it.memo) + "</div>" : "") +
    (it.updatedAt ? '<div class="sub">更新：' + fmtIdeaDate(it.updatedAt) + (it.updatedBy ? "（" + esc(it.updatedBy) + "）" : "") + "</div>" : "") +
    "</div>";
}
function renderIdeaFilters() {
  const box = document.getElementById("ideasFilters");
  const items = ideasItemsCache || [];
  const keys = ["all"].concat(Object.keys(IDEA_CATEGORIES));
  box.innerHTML = keys.map(k => {
    const label = k === "all" ? "すべて" : IDEA_CATEGORIES[k].label;
    const n = k === "all" ? items.length : items.filter(it => it.category === k).length;
    return '<button type="button" class="chip' + (ideasFilter === k ? " on" : "") + '" data-ifilter="' + k + '">' + esc(label) + (n ? " " + n : "") + "</button>";
  }).join("");
  box.querySelectorAll("[data-ifilter]").forEach(b => b.addEventListener("click", () => {
    ideasFilter = b.getAttribute("data-ifilter");
    renderIdeas(ideasItemsCache, ideasNoticeText);
  }));
}
function renderIdeas(items, notice) {
  ideasNoticeText = notice || "";
  const nbox = document.getElementById("ideasNotice");
  nbox.textContent = ideasNoticeText;
  nbox.style.display = ideasNoticeText ? "" : "none";
  const box = document.getElementById("ideasList");
  if (!items) {
    document.getElementById("ideasFilters").innerHTML = "";
    box.innerHTML = "";
    return;
  }
  ideasItemsCache = items;
  renderIdeaFilters();
  if (!items.length) {
    box.innerHTML = '<p class="muted">ネタ倉庫はまだ空です。企画は友が倉庫側で登録します。</p>';
    return;
  }
  const filtered = sortIdeaItems(items).filter(it => ideasFilter === "all" || it.category === ideasFilter);
  box.innerHTML = filtered.length ? filtered.map(ideaItemHtml).join("") : '<p class="muted">この分類の企画はまだありません。</p>';
}
function readIdeasCache() {
  try {
    const s = JSON.parse(localStorage.getItem(IDEAS_CACHE_LS) || "null");
    return (s && s.data && Array.isArray(s.data.items)) ? s : null;
  } catch (e) { return null; }
}
async function loadIdeas() {
  const nbox = document.getElementById("ideasNotice");
  const box = document.getElementById("ideasList");
  const key = (localStorage.getItem(IDEAS_KEY_LS) || "").trim();
  if (!key) {
    ideasItemsCache = null;
    document.getElementById("ideasFilters").innerHTML = "";
    nbox.textContent = ""; nbox.style.display = "none";
    box.innerHTML = '<p class="muted">キーが未設定のため表示できません。設定タブで読み取りキーを入れてください。</p>';
    return;
  }
  nbox.textContent = "読み込み中…";
  nbox.style.display = "";
  try {
    const res = await fetch(IDEAS_API_URL, {
      headers: { "Authorization": "Bearer " + key, "Accept": "application/vnd.github.raw+json" },
      cache: "no-store"
    });
    if (res.status === 401 || res.status === 403) {
      const cached = readIdeasCache();
      if (cached) {
        renderIdeas(cached.data.items, "キーを確認してください（認証エラー " + res.status + "）。前回取得分を表示しています。");
      } else {
        ideasItemsCache = null;
        document.getElementById("ideasFilters").innerHTML = "";
        nbox.textContent = ""; nbox.style.display = "none";
        box.innerHTML = '<p class="muted">キーを確認してください。設定タブで読み取りキーを入れ直してください。</p>';
      }
      return;
    }
    if (!res.ok) throw new Error("http " + res.status);
    const data = await res.json();
    if (!data || !Array.isArray(data.items)) throw new Error("bad json");
    try { localStorage.setItem(IDEAS_CACHE_LS, JSON.stringify({ fetchedAt: new Date().toISOString(), data: data })); } catch (e) {}
    renderIdeas(data.items, "");
  } catch (err) {
    const cached = readIdeasCache();
    if (cached) {
      const when = cached.fetchedAt ? cached.fetchedAt.replace("T", " ").slice(0, 16) : "日時不明";
      renderIdeas(cached.data.items, "前回取得分を表示中（取得日時：" + when + "）");
    } else {
      ideasItemsCache = null;
      document.getElementById("ideasFilters").innerHTML = "";
      nbox.textContent = ""; nbox.style.display = "none";
      box.innerHTML = '<p class="muted">ネタ倉庫を取得できませんでした。通信できる場所で開き直してください。</p>';
    }
  }
}

/* ----- 設定 ----- */
function renderSettings() {
  const saved = localStorage.getItem(IDEAS_KEY_LS) || "";
  const input = document.getElementById("ideasKey");
  if (input) input.value = saved;
  const st = document.getElementById("ideasKeyState");
  if (st) st.textContent = saved ? "キーは設定済みです。ネタ倉庫タブで表示できます。" : "キーは未設定です。";
}

/* ----- 起動 ----- */
document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("tabList").addEventListener("click", () => showTab("scrList"));
  document.getElementById("tabIdeas").addEventListener("click", () => showTab("scrIdeas"));
  document.getElementById("tabSettings").addEventListener("click", () => showTab("scrSettings"));
  document.getElementById("btnIdeasKeySave").addEventListener("click", () => {
    const v = document.getElementById("ideasKey").value.trim();
    if (v) localStorage.setItem(IDEAS_KEY_LS, v); else localStorage.removeItem(IDEAS_KEY_LS);
    renderSettings();
    alert(v ? "キーを保存しました" : "キーを消しました");
  });
  document.getElementById("btnIdeasKeyClear").addEventListener("click", () => {
    if (!confirm("読み取りキーを消しますか？ネタ倉庫が見られなくなります。")) return;
    localStorage.removeItem(IDEAS_KEY_LS);
    renderSettings();
  });
  document.querySelectorAll(".btn-update").forEach(b => b.addEventListener("click", forceUpdate));
  const prev = document.getElementById("calPrev"), next = document.getElementById("calNext"), todayB = document.getElementById("calToday");
  if (prev) prev.addEventListener("click", () => { if (!calCursor) calCursor = { y: new Date().getFullYear(), m: new Date().getMonth() }; calCursor.m--; if (calCursor.m < 0) { calCursor.m = 11; calCursor.y--; } if (boardDataCache) renderCalendar(boardDataCache.episodes || []); });
  if (next) next.addEventListener("click", () => { if (!calCursor) calCursor = { y: new Date().getFullYear(), m: new Date().getMonth() }; calCursor.m++; if (calCursor.m > 11) { calCursor.m = 0; calCursor.y++; } if (boardDataCache) renderCalendar(boardDataCache.episodes || []); });
  if (todayB) todayB.addEventListener("click", () => { const n = new Date(); calCursor = { y: n.getFullYear(), m: n.getMonth() }; if (boardDataCache) renderCalendar(boardDataCache.episodes || []); });
  showTab("scrList");
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
});
