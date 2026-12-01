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
  script_writing: { label: "台本作成中",     dot: "#f97316" },
  script_done:    { label: "台本完成",       dot: "#eab308" },
  audio:          { label: "音声制作中",     dot: "#3b82f6" },
  video:          { label: "動画組み立て中", dot: "#3b82f6" },
  assembled:      { label: "組み立て完了",   dot: "#6366f1" },
  unlisted:       { label: "限定公開中",     dot: "#a855f7" },
  scheduled:      { label: "公開予約中",     dot: "#22c55e" },
  published:      { label: "公開済み",       dot: "#ffffff", ring: "#9ca3af" },
  unknown:        { label: "未確認",         dot: "#9ca3af" }
};
const CHANNELS = {
  east:    { label: "イーストラジオ045",   bg: "#dbeafe", fg: "#1e40af", bar: "#2563eb", sub: "日本語 ・ 火曜／金曜 19:00" },
  fareast: { label: "Far East RADIO 045", bg: "#fee2e2", fg: "#991b1b", bar: "#dc2626", sub: "英語 ・ 月曜／木曜 19:00" },
  shinen:  { label: "深淵の系譜",         bg: "#e8e3d8", fg: "#4a3f2a", bar: "#8a6d3b", sub: "歴史ドキュメンタリー" },
  cross:   { label: "EAST CROSS",         bg: "#ede9fe", fg: "#5b21b6", bar: "#7c3aed", sub: "準備中" }
};
const CHANNEL_ORDER = ["east", "fareast", "shinen", "cross"];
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
  const nbox = document.getElementById("boardNotice");
  nbox.textContent = notice || "";
  nbox.style.display = notice ? "" : "none";
  const box = document.getElementById("episodeList");
  const upd = document.getElementById("boardUpdated");
  const items = (data && Array.isArray(data.episodes)) ? data.episodes : [];
  if (!items.length) {
    box.innerHTML = '<p class="muted">表示できる話がありません。</p>';
    upd.textContent = "";
    return;
  }
  /* 公開済みは一覧に出さない（2026-12-01 運用ルール：履歴として status.json に残し、画面には表示しない）。 */
  const publishedCount = items.filter(e => e && e.status === "published").length;
  const visible = items.filter(e => e && e.status !== "published");
  let html = "";
  for (const key of CHANNEL_ORDER) {
    const group = visible.filter(e => e && e.ch === key).sort((a, b) => (Number(a.ep) || 0) - (Number(b.ep) || 0));
    if (!group.length) continue;
    const c = CHANNELS[key];
    html += '<div class="chhead" style="background:' + c.bg + ";color:" + c.fg + ";border-left:8px solid " + c.bar + '">' +
      '<span class="chname">' + c.label + '</span><span class="chcount">全' + group.length + '話</span>' +
      (c.sub ? '<span class="chsub">' + c.sub + "</span>" : "") + "</div>";
    html += group.map(e => {
      const st = statusOf(e);
      const d = fmtDate(e.date);
      const views = stats && stats.views ? stats.views[e.ch + ":" + e.ep] : null;
      return '<div class="eprow">' +
        '<div class="epbody">' +
        '<div class="epmain">' +
        '<span class="epno">第' + esc(e.ep) + '話</span>' +
        '<span class="epstatus"><span class="dot" style="background:' + st.dot + (st.ring ? ";border:2px solid " + st.ring : "") + '"></span>' + st.label + "</span>" +
        (d ? '<span class="epdate">' + d + (e.time ? " " + esc(e.time) : "") + "</span>" : '<span class="epdate none">未定</span>') +
        "</div>" +
        (e.title ? '<div class="eptitle">' + esc(e.title) + "</div>" : "") +
        (typeof views === "number" ? '<div class="epviews">再生数 ' + views.toLocaleString("ja-JP") + "回</div>" : "") +
        "</div>" +
        "</div>";
    }).join("");
  }
  if (publishedCount) html += '<p class="muted">公開済みの ' + publishedCount + ' 本は一覧から外しています（履歴として裏側に残っています）</p>';
  box.innerHTML = html;
  upd.textContent = data && data.updated ? fmtUpdated(data.updated) : "";
}
async function loadBoard() {
  let stats = null;
  try {
    const sres = await fetch("stats.json?t=" + Date.now(), { cache: "no-store" });
    if (sres.ok) stats = await sres.json();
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
      renderBoard(saved.data, "前回取得分を表示中（取得日時：" + when + "）", saved.stats || stats);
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
    (it.summary ? '<div style="font-size:14px;margin-top:6px;white-space:pre-wrap;word-break:break-word">' + esc(it.summary) + "</div>" : "") +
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
  showTab("scrList");
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
});
