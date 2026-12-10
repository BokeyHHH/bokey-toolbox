/*
 * 施工進度表依標單與施工日誌繪製甘特圖，與施工日誌共用排程編輯器。
 * 資料：window.DL_STORE（boq.items／boq.plan／logs）。
 * 進度數字（契約金額／預定％／實際％／落後天數／說明文字）一律來自 window.DLProgress.compute()，
 * 本檔只負責「逐列」的顯示用數字（項次權重、逐列比例用 DLProgress.weightOf／priceOf／frac）。
 * 版面：容器寬 < 900px 用精簡左欄（項次＋名稱），其餘欄位點列展開；列印／PDF 一律用桌面欄寬。
 * 甘特圖用「虛擬捲動」（只畫看得到的列，一次字串組 HTML、單一事件監聽），8000 筆也能跑。
 * 示範標單只存在頁面記憶體，不寫入 DL_STORE。
 */
(function () {
  const DP = window.DLProgress;
  const HDR = 44;           // 表頭高
  const LABELS = ['項次', '工程項目', '單位', '契約量', '單價', '金額', '預定起訖', '實際％'];
  const lay = (rh, cols) => ({ rh, cols, lw: cols.reduce((a, c) => a + c[1], 0) });
  const COLS_FULL = [['no', 64], ['name', 230], ['unit', 42], ['qty', 72], ['price', 72], ['amt', 92], ['plan', 132], ['act', 58]];
  const COLS_DESK = [['no', 64], ['name', 224], ['unit', 44], ['qty', 74], ['price', 74], ['amt', 98], ['plan', 150], ['act', 64]];
  const PAPER = lay(26, COLS_FULL); // A3 紙本：列高 26px，與 ROWS_PP=31 搭配不動
  const DESK = lay(40, COLS_DESK);  // 桌面螢幕：對齊 .bk-table--dense（40px 列高），放寬日期／金額／百分比欄免截字
  const MOB = lay(46, [['no', 36], ['name', 100]]); // 觸控列高 46px、左欄 136px
  const NARROW = 900;       // 容器寬低於此值用精簡版面（含 844px 橫向手機）
  const LIMIT = 300;        // 單次輸出列數門檻
  const BATCH = 150;        // 分批時每批列數（PDF 先畫成一張整頁畫布，列數少一點才不會超過瀏覽器畫布上限）
  const ROWS_PP = 31;       // A3 橫式每頁列數：實際分頁與預估共用，每頁都有欄名與時間軸

  const STYLE = `
.sc-page { padding: 4px 0 24px; }
.sc-hint { margin: 0 0 12px; font-size: var(--fs-2, 14px); color: var(--muted, #3c4339); }
.sc-nw { white-space: nowrap; }
.sc-demo { display: flex; align-items: flex-start; gap: var(--s2, 8px); margin: 0 0 var(--s3, 12px); padding: var(--s2, 8px) var(--s3, 12px); font: 400 var(--fs-2, 14px)/var(--lh-2, 20px) var(--font, inherit); border: 1px solid var(--warn, #6e3b00); border-radius: var(--r1, 6px); white-space: normal; }
.sc-demo .bk-i { margin-top: 2px; font-size: 16px; }
.sc-demo a { color: inherit; font-weight: 600; text-decoration: underline; }
.sc-note { margin: 0 0 var(--s3, 12px); padding: var(--s2, 8px) var(--s3, 12px); font: 400 var(--fs-2, 14px)/var(--lh-2, 20px) var(--font, inherit); border: 1px solid var(--rule-strong, #7d8577); border-radius: var(--r1, 6px); white-space: normal; }
.sc-page .bk-empty__action { display: flex; flex-wrap: wrap; gap: var(--s2, 8px); align-items: center; }
.sc-page .sc-stats { grid-template-columns: 1fr 1fr; margin: 0 0 var(--s3, 12px); }
.sc-page .sc-stat-pair { grid-column: 1 / -1; gap: var(--s2, 8px); padding: var(--s2, 8px) var(--s3, 12px); }
.sc-pair-cols { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s3, 12px); align-items: baseline; }
.sc-pair-col { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.sc-diff-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s1, 4px) var(--s2, 8px); padding-top: var(--s2, 8px); border-top: 1px solid var(--rule, #d6d9cc); }
.sc-page .bk-stat--minor { padding: var(--s2, 8px) var(--s3, 12px); }
.sc-page .bk-stat--minor .bk-stat__value { font-size: var(--fs-3, 16px); line-height: var(--lh-3, 24px); }
.sc-page .sc-stat-dur { grid-column: 1 / -1; flex-direction: row; flex-wrap: wrap; align-items: baseline; gap: 2px var(--s2, 8px); }
.sc-page .sc-stat-dur .bk-stat__label { margin-right: 2px; }
@media (min-width: 768px) {
  .sc-page .sc-stats { grid-template-columns: minmax(270px, 1.45fr) repeat(3, minmax(150px, 1fr)); }
  .sc-page .sc-stat-pair { grid-column: auto; padding: var(--s3, 12px) var(--s4, 16px); }
  .sc-page .bk-stat--minor { padding: var(--s3, 12px) var(--s4, 16px); }
  .sc-page .sc-stat-dur { grid-column: auto; flex-direction: column; gap: 2px; }
}
@media (max-width: 600px) {
  .sc-page { padding-top: 0; }
  .sc-page .bk-pagehead { gap: 6px var(--s3, 12px); margin-bottom: var(--s2, 8px); padding-bottom: 6px; }
  #content .sc-page .bk-pagehead > div:first-child { flex-basis: 100%; }
  .sc-page .bk-pagehead__title { font-size: 19px; line-height: 24px; }
  .sc-page .bk-pagehead__meta { font-size: var(--fs-1, 12px); line-height: 17px; }
  .sc-page .bk-pagehead .bk-btn { padding: 0 var(--s3, 12px); }
  .sc-demo { font-size: var(--fs-1, 12px); line-height: 17px; padding: 6px var(--s2, 8px); margin-bottom: var(--s2, 8px); }
  .sc-page .sc-stats { margin-bottom: var(--s2, 8px); }
  .sc-page .sc-stat-pair { gap: 3px; padding: 5px var(--s3, 12px); }
  .sc-page .sc-stat-pair .bk-stat__value { font-size: 20px; line-height: 24px; }
  .sc-diff-row { padding-top: 4px; }
  .sc-page .bk-stat--minor { padding: 5px var(--s3, 12px); }
  .sc-page .bk-stat--minor .bk-stat__value { font-size: 15px; line-height: 20px; }
}
.sc-page .bk-btn[data-act="print"] { max-width: 100%; white-space: normal; text-align: left; }
.sc-bar-tools { display: flex; flex-wrap: wrap; gap: var(--s2, 8px) var(--s4, 16px); align-items: center; margin-bottom: var(--s2, 8px); font-size: var(--fs-2, 14px); }
.sc-tgrp { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2, 8px) var(--s3, 12px); max-width: 100%; }
.sc-tgrp--date { flex-wrap: nowrap; }
.sc-tpair { display: inline-flex; flex-wrap: nowrap; align-items: center; gap: var(--s2, 8px) var(--s3, 12px); max-width: 100%; }
.sc-tpair--search { flex: 1 1 auto; gap: var(--s2, 8px); }
.sc-bar-tools label { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; white-space: nowrap; color: var(--ink-2, #2b3328); }
.sc-bar-tools input[type=text], .sc-bar-tools input[type=date], .sc-bar-tools select { min-height: 44px; box-sizing: border-box; padding: 5px 8px; font: inherit; font-size: var(--fs-3, 16px); color: var(--ink, #171b15); border: 1px solid var(--rule-strong, #7d8577); border-radius: var(--r1, 6px); background: var(--surface, #fdfdfb); }
.sc-bar-tools input[type=text] { flex: 1 1 120px; min-width: 110px; width: 160px; max-width: 220px; }
.sc-page .sc-ex-grp { width: auto; flex: none; flex-wrap: nowrap; }
@media (max-width: 480px) {
  .sc-bar-tools { gap: 6px var(--s2, 8px); }
  .sc-tgrp--date { width: 100%; }
  .sc-tgrp--date input[type=date] { max-width: 146px; }
  .sc-tgrp--view { width: 100%; gap: 6px var(--s2, 8px); }
  .sc-tpair--search { width: 100%; }
  .sc-page .sc-ex-grp .bk-btn { padding: 0 10px; gap: 4px; }
}
.sc-scroll { position: relative; overflow: auto; min-height: 320px; max-height: calc(100vh - 340px); }
.sc-g { --dw: 9px; --dow: 1; --wk: #f1f3f6; font-size: 12px; color: #1f2937; }
.sc-hd { display: flex; height: ${HDR}px; position: sticky; top: 0; z-index: 4; background: #f6f7f9; border-bottom: 1px solid #d9dde4; }
.sc-hl { position: sticky; left: 0; z-index: 5; flex: none; display: flex; background: #f6f7f9; border-right: 1px solid #d9dde4; font-weight: 600; }
.sc-ht { position: relative; flex: none; }
.sc-ht .m { position: absolute; top: 0; height: 22px; line-height: 22px; padding-left: 4px; border-left: 1px solid #d9dde4; overflow: hidden; white-space: nowrap; font-weight: 600; }
.sc-ht .w { position: absolute; top: 22px; height: 22px; line-height: 22px; padding-left: 2px; border-left: 1px solid #e8ebf0; font-size: 10px; color: #3f3f46; white-space: nowrap; }
.sc-c { flex: none; padding: 0 5px; height: 100%; display: flex; align-items: center; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; border-right: 1px solid #eef0f3; box-sizing: border-box; }
.sc-hl .sc-c { align-items: center; } .sc-c.r { justify-content: flex-end; } .sc-c.c { justify-content: center; }
.sc-body { position: relative; }
.sc-rows { position: absolute; left: 0; right: 0; }
.sc-row { display: flex; border-bottom: 1px solid #f0f2f5; break-inside: avoid; page-break-inside: avoid; }
.sc-row.grp { background: #fafbfc; font-weight: 600; }
.sc-l { position: sticky; left: 0; z-index: 2; flex: none; display: flex; background-color: #fff; border-right: 1px solid #d9dde4; }
.sc-row.grp .sc-l { background-color: #fafbfc; }
.sc-row.late .sc-l .nm { color: #c4313b; }
.sc-l .nm { display: block; overflow: hidden; text-overflow: ellipsis; }
.sc-lm { cursor: pointer; -webkit-tap-highlight-color: transparent; }
.sc-lm:focus-visible { outline: 2px solid var(--focus, #094a8a); outline-offset: -2px; }
.sc-car { flex: none; width: 12px; font-size: 10px; color: #3f3f46; }
.sc-ic { flex: none; margin-right: 2px; color: #c4313b; }
.sc-tag { flex: none; margin-right: 4px; padding: 0 4px; font-size: 10px; font-weight: 600; line-height: 16px; color: #c4313b; border: 1px solid #c4313b; border-radius: 3px; }
.sc-row.dt { background: #f4f7fc; }
.sc-dtl { position: sticky; left: 0; z-index: 2; flex: none; display: flex; align-items: center; gap: 14px; padding: 0 10px; box-sizing: border-box; background: #f4f7fc; font-size: 13px; white-space: nowrap; overflow: hidden; border-right: 1px solid #d9dde4; }
.sc-dtl small { margin-right: 4px; font-size: 11px; color: #3f3f46; }
.sc-dtl .sc-gb { min-height: 44px; padding: 0 var(--s3, 12px); }
.sc-dtl.sc-dn { display: block; white-space: normal; font-size: 12px; line-height: 1.3; padding-top: 5px; padding-bottom: 5px; overflow-y: auto; overflow-x: hidden; overflow-wrap: anywhere; }
.sc-tg { border: 0; background: none; padding: 0 3px 0 0; font-size: 11px; color: #3f3f46; cursor: pointer; }
.sc-sp2 { display: inline-block; width: 14px; flex: none; }
.sc-tl { position: relative; flex: none; height: 100%;
  background-image: linear-gradient(90deg, var(--wk) 0, var(--wk) var(--dw), transparent var(--dw), transparent calc(var(--dw) * 6), var(--wk) calc(var(--dw) * 6), var(--wk) calc(var(--dw) * 7));
  background-size: calc(var(--dw) * 7) 100%; background-position-x: calc(var(--dw) * var(--dow) * -1); }
.sc-bar { position: absolute; height: 12px; background: #cfe0fb; border: 1px solid #8fb4f0; border-radius: 3px; overflow: hidden; box-sizing: border-box; }
.sc-bar u { display: block; height: 100%; background: #3fb43f; }
.sc-bar.g { height: 8px; background: #9aa6b8; border-color: #6b7a90; border-radius: 1px; }
.sc-bar.g u { background: #3f7a3f; }
.sc-row.late .sc-bar { background: #f6c4c4; border-color: #e5484d; }
.sc-row.late .sc-bar u { background: #e5484d; }
.sc-p { position: absolute; top: 0; font-size: 10px; color: #4b5563; white-space: nowrap; font-style: normal; }
.sc-today { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: #e5484d; z-index: 1; pointer-events: none; }
/* 螢幕甘特套用 Bokey 設計系統 token（僅限 .sc-page，絕不影響 #scPv／#skPrintRoot 內的 .sc-doc 紙張） */
.sc-page .sc-scroll { overflow: auto; }
.sc-page .sc-g { --wk: var(--page, #f4f3ee); font-size: var(--fs-2, 14px); color: var(--ink, #171b15); }
.sc-page .sc-hd { background: var(--page, #f4f3ee); color: var(--muted, #3c4339); border-bottom-color: var(--rule-strong, #7d8577); font-size: var(--fs-1, 12px); }
.sc-page .sc-hl { background: var(--page, #f4f3ee); color: var(--muted, #3c4339); border-right-color: var(--rule-strong, #7d8577); }
.sc-page .sc-ht .m { border-left-color: var(--rule, #d6d9cc); color: var(--ink-2, #2b3328); }
.sc-page .sc-ht .w { border-left-color: var(--rule, #d6d9cc); color: var(--muted, #3c4339); }
.sc-page .sc-c { border-right-color: var(--rule, #d6d9cc); }
.sc-page .sc-row { border-bottom-color: var(--rule, #d6d9cc); }
.sc-page .sc-l { background-color: var(--surface, #fdfdfb); border-right-color: var(--rule-strong, #7d8577); }
.sc-page .sc-row.grp, .sc-page .sc-row.grp .sc-l { background-color: var(--accent-wash, #eceff2); }
.sc-page .sc-row.late .sc-l .nm, .sc-page .sc-ic { color: var(--danger, #991b1b); }
.sc-page .sc-tag { color: var(--danger, #991b1b); border-color: var(--danger, #991b1b); background: var(--danger-wash, #fbeceb); }
.sc-page .sc-car, .sc-page .sc-tg, .sc-page .sc-p, .sc-page .sc-dtl small { color: var(--muted, #3c4339); }
.sc-page .sc-row.dt, .sc-page .sc-dtl { background: var(--accent-wash, #eceff2); border-right-color: var(--rule-strong, #7d8577); }
.sc-page .sc-bar { background: var(--accent-wash, #eceff2); border-color: var(--rule-strong, #7d8577); }
.sc-page .sc-bar u { background: var(--ok, #134e29); }
.sc-page .sc-bar.g { background: var(--rule, #d6d9cc); border-color: var(--accent, #1a242f); }
.sc-page .sc-bar.g u { background: var(--accent, #1a242f); }
.sc-page .sc-row.late .sc-bar { background: var(--danger-wash, #fbeceb); border-color: var(--danger, #991b1b); }
.sc-page .sc-row.late .sc-bar u { background: var(--danger, #991b1b); }
.sc-page .sc-today { background: var(--ochre-line, #c85010); }
.sc-page .sc-lg i { border-color: var(--rule-strong, #7d8577); background: var(--accent-wash, #eceff2); }
.sc-page .sc-lg i.a { background: var(--ok, #134e29); border-color: var(--ok, #134e29); }
.sc-page .sc-lg i.l { background: var(--danger-wash, #fbeceb); border-color: var(--danger, #991b1b); }
.sc-page .sc-lg i.t { background: var(--ochre-line, #c85010); border: 0; }
.sc-page .sc-lg i.w { background: var(--page, #f4f3ee); border-color: var(--rule, #d6d9cc); }
.sc-lg { display: inline-flex; align-items: center; gap: 4px; margin-right: 12px; font-size: 12px; }
.sc-lg i { display: inline-block; width: 22px; height: 10px; border: 1px solid #8fb4f0; background: #cfe0fb; }
.sc-lg i.a { background: #3fb43f; border-color: #3fb43f; } .sc-lg i.l { background: #f6c4c4; border-color: #e5484d; }
.sc-lg i.t { width: 2px; height: 14px; background: #e5484d; border: 0; } .sc-lg i.w { background: #f1f3f6; border-color: #d9dde4; }
.sc-pv-wrap { flex: 1; overflow: auto; padding: 20px 12px 40px; }
.sc-pv-info { padding: 8px 14px; font-size: 13px; background: var(--page, #f4f3ee); border-bottom: 1px solid var(--rule, #d6d9cc); color: var(--ink-2, #2b3328); }
.sc-pv-info.over { background: var(--warn-wash, #fbf1dc); color: var(--warn, #6e3b00); }
.sc-pv-info select { max-width: 100%; margin-left: 6px; padding: 5px 8px; font: inherit; }
.sc-doc { width: 1500px; margin: 0 auto; padding: 8mm 6mm; background: #fff; color: #000; box-shadow: 0 4px 20px rgba(0,0,0,.18); font-family: "Microsoft JhengHei", "PingFang TC", "Noto Sans TC", sans-serif; }
.sc-doc h1 { margin: 0 0 6px; font-size: 22px; text-align: center; letter-spacing: 4px; }
.sc-doc .sc-meta { display: flex; flex-wrap: wrap; gap: 2px 28px; margin-bottom: 6px; font-size: 13px; }
.sc-doc .sc-stat { margin: 4px 0 8px; font-size: 13px; }
.sc-doc, .sc-doc * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sc-doc .sc-l { position: static; }
.sc-doc .sc-hd, .sc-doc .sc-hl { position: static; }
.sc-pg { break-after: page; page-break-after: always; }
.sc-pg:last-child { break-after: auto; page-break-after: auto; }
.sc-run { margin: 0 0 6px; font-size: 13px; font-weight: 600; }
/* 紙本（可能黑白影印）：週末用斜線網紋、格線加深到 #999、週刻度字 ≥ 9pt（12px） */
.sc-doc .sc-tl { background-image: var(--wkimg); background-size: calc(var(--dw) * 7) 6px; background-repeat: repeat; }
.sc-doc .sc-row { border-bottom-color: #999; }
.sc-doc .sc-c { border-right-color: #999; }
.sc-doc .sc-hd { border-bottom: 1px solid #666; }
.sc-doc .sc-ht .m { border-left-color: #666; }
.sc-doc .sc-ht .w { border-left-color: #999; font-size: 12px; color: #000; }
.sc-doc .sc-p, .sc-doc .sc-tag, .sc-doc .sc-ic, .sc-doc .sc-car { font-size: 12px; }
.sc-doc .sc-p { color: #000; }
@media print { #skPrintRoot .sc-doc { width: auto; margin: 0; padding: 0; box-shadow: none; } }
`;
  function ensureCss() {
    if (document.getElementById('scStyle')) return;
    const s = document.createElement('style');
    s.id = 'scStyle';
    s.textContent = STYLE;
    document.head.appendChild(s);
  }

  /* ---------- 小工具 ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ico = id => `<svg class="bk-i" aria-hidden="true"><use href="#${id}"/></svg>`;
  const day = DP.dayNum, dstr = DP.dayStr;
  const dow = n => (n + 4) % 7; // 0 = 週日
  const todayStr = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const money = n => (n == null ? '' : Math.round(n).toLocaleString('zh-TW'));
  const num = n => (n == null ? '' : Number(n).toLocaleString('zh-TW', { maximumFractionDigits: 3 }));
  const pct = DP.fmtPct;
  const pct1 = x => (x == null ? '' : +(x * 100).toFixed(1)); // Excel 百分比：全表同一個四捨五入
  const sd = s => (s ? s.slice(2).replace(/-/g, '/') : '');
  const EPS = 1e-9;

  // 核定工期（含展延）的完工日；日曆天扣除「不計工期日」，工作天另扣週六日
  function endDay(info) {
    const s = info.start ? day(info.start) : null;
    if (s == null || !(info.days + info.ext)) return null;
    const n = info.days + info.ext, offs = new Set((info.offDays || []).map(day));
    let d = s, cnt = 0;
    for (let i = 0; i < 20000; i++, d++) {
      if (offs.has(d) || (info.dayType === 'work' && (dow(d) === 0 || dow(d) === 6))) continue;
      if (++cnt >= n) return d;
    }
    return null;
  }

  /* ---------- 計算模型 ---------- */
  function build(boq, logs, refStr) {
    const p = DP.compute(boq, logs, refStr); // 統計數字唯一來源
    const items = boq.items, plan = boq.plan || {}, info = boq.info || {};
    const ref = p.refDay;
    const idx = new Map(items.map((it, i) => [it.key, i]));
    const kids = new Set();
    items.forEach(it => { if (it.parent && idx.has(it.parent) && it.parent !== it.key) kids.add(it.parent); });

    const cumQ = {}; // 截至基準日各項累計數量（只供逐列顯示）
    logs.forEach(l => {
      const d = day(l.date);
      if (d == null || d > ref) return;
      for (const [k, q] of Object.entries(l.items || {})) if (idx.has(k) && Number.isFinite(Number(q))) cumQ[k] = (cumQ[k] || 0) + Number(q);
    });

    // 逐列：葉節點用自己的數字，上層項次彙總「計入進度的下層葉節點」
    const depthOf = (it, n = 0) => (it.parent && idx.has(it.parent) && n < 30 ? depthOf(items[idx.get(it.parent)], n + 1) + 1 : 0);
    const rows = items.map(it => {
      const pl = plan[it.key];
      const r = { it, depth: depthOf(it), grp: kids.has(it.key), w: 0, cv: 0, pv: 0, s: null, e: null };
      if (!r.grp) {
        r.w = DP.weightOf(it) || 0;
        r.cq = cumQ[it.key] || 0;
        r.cv = r.cq * (DP.priceOf(it) || 0);
        const s = Array.isArray(pl) ? day(pl[0]) : null, e = Array.isArray(pl) ? day(pl[1]) : null;
        if (s != null && e != null && e >= s) { r.s = s; r.e = e; r.pv = r.w * DP.frac(s, e, ref); }
      }
      return r;
    });
    const byKey = new Map(rows.map(r => [r.it.key, r]));
    rows.forEach(r => {
      if (r.grp || r.it.count !== true) return;
      let q = byKey.get(r.it.parent), n = 0;
      while (q && n++ < 30) {
        q.w += r.w; q.cv += r.cv; q.pv += r.pv;
        if (r.s != null) { q.s = q.s == null ? r.s : Math.min(q.s, r.s); q.e = q.e == null ? r.e : Math.max(q.e, r.e); }
        q = byKey.get(q.it.parent);
      }
    });
    rows.forEach(r => {
      r.planPct = r.w > 0 ? r.pv / r.w : null;
      r.actPct = r.w > 0 ? r.cv / r.w : null;
      r.late = r.e != null && r.e < ref && r.actPct != null && r.actPct < 1 - EPS;
      r.lag = r.w > 0 && r.planPct - r.actPct > 0.0005;
    });

    const end = endDay(info);
    // 時間軸範圍（對齊週一～週日）
    const ds = [ref];
    rows.forEach(r => { if (r.s != null) ds.push(r.s, r.e); });
    const st = info.start ? day(info.start) : null;
    if (st != null) ds.push(st);
    if (end) ds.push(end);
    logs.forEach(l => { const d = day(l.date); if (d != null) ds.push(d); });
    const lo0 = Math.min(...ds), hi0 = Math.max(...ds);
    const t0 = lo0 - ((dow(lo0) + 6) % 7) - 7, t1 = hi0 + ((7 - dow(hi0)) % 7) + 7;
    return { rows, ref, p, end, t0, t1, lo0, hi0 };
  }

  /* ---------- 甘特圖 HTML ---------- */
  // g：{dw, tlW, lay, lw, rh, mob, vw}
  function gOf(M, dw, mob, vw, paper) {
    const L = paper ? PAPER : mob ? MOB : DESK;
    return { dw, tlW: Math.ceil((M.t1 - M.t0 + 1) * dw), lay: L, lw: L.lw, rh: L.rh, mob, vw, paper };
  }
  // 週末斜線網紋（只給紙本）：7 天一個圖塊，第 0 天（週日）與第 6 天（週六）畫斜線，黑白影印也看得出週末
  const hatch = dw => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${7 * dw}" height="6"><defs><pattern id="h" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="#e6e6e6"/><line x1="0" y1="0" x2="0" y2="4" stroke="#555" stroke-width="1.2"/></pattern></defs><rect x="0" width="${dw}" height="6" fill="url(#h)"/><rect x="${6 * dw}" width="${dw}" height="6" fill="url(#h)"/></svg>`;
    return `url('data:image/svg+xml,${encodeURIComponent(svg)}')`;
  };
  const gStyle = (M, g) => `--dw:${g.dw}px;--dow:${dow(M.t0)}${g.paper ? `;--wkimg:${hatch(g.dw)}` : ''}`;
  const todayLine = (M, g) => `<div class="sc-today" style="left:${g.lw + (M.ref - M.t0 + 0.5) * g.dw}px"></div>`;

  function headHTML(M, g) {
    let ms = '';
    for (let d = M.t0; d <= M.t1;) {
      const dt = new Date(d * 864e5), y = dt.getUTCFullYear(), m = dt.getUTCMonth();
      const nextM = Math.round(Date.UTC(y, m + 1, 1) / 864e5), e = Math.min(nextM, M.t1 + 1), wd = (e - d) * g.dw;
      ms += `<span class="m" style="left:${(d - M.t0) * g.dw}px;width:${wd}px">${wd >= 48 ? `${y}/${String(m + 1).padStart(2, '0')}` : String(m + 1)}</span>`;
      d = e;
    }
    let ws = '';
    const wkStep = g.paper ? Math.max(1, Math.ceil(46 / (7 * g.dw))) : 1; // 紙本 12px 字，每個標籤至少留 46px
    if (g.dw >= 6 || g.paper) for (let d = M.t0; d <= M.t1; d += 7 * wkStep) ws += `<span class="w" style="left:${(d - M.t0) * g.dw}px">${dstr(d).slice(5).replace('-', '/')}</span>`;
    const lh = g.lay.cols.map(([, w], i) => `<div class="sc-c ${i >= 3 && i <= 5 ? 'r' : i === 7 ? (g.paper ? 'c' : 'r') : ''}" style="width:${w}px">${LABELS[i]}</div>`).join('');
    return `<div class="sc-hd"><div class="sc-hl" style="width:${g.lw}px">${lh}</div><div class="sc-ht" style="width:${g.tlW}px">${ms}${ws}</div></div>`;
  }

  const flagOf = r => (r.late ? '逾期' : r.lag ? '落後' : '');

  function rowHTML(r, M, g, paper, collapsed, expanded) {
    const it = r.it, cw = g.lay.cols.map(c => `style="width:${c[1]}px"`), flag = flagOf(r), nm = paper ? '' : ' bk-num';
    let left;
    if (g.mob) {
      const open = expanded.has(it.key);
      left = `<div class="sc-l sc-lm" style="width:${g.lw}px" role="button" tabindex="0" aria-expanded="${open}" data-ex="${esc(it.key)}" aria-label="${esc(`${it.no} ${it.desc}${flag ? `，${flag}` : ''}，${open ? '收合' : '展開'}詳情`)}">
        <div class="sc-c${nm}" ${cw[0]}>${esc(it.no)}</div>
        <div class="sc-c" ${cw[1]}><span class="sc-car" aria-hidden="true">${open ? '▾' : '▸'}</span>${flag ? '<span class="sc-ic" aria-hidden="true">⚠</span>' : ''}<span class="nm" style="padding-left:${r.depth * 6}px">${esc(it.desc)}</span></div></div>`;
    } else {
      const tg = r.grp && !paper ? `<button type="button" class="sc-tg" data-tg="${esc(it.key)}" aria-expanded="${!collapsed.has(it.key)}" aria-label="${esc(`${collapsed.has(it.key) ? '展開' : '收合'}下層：${it.no} ${it.desc}`)}">${collapsed.has(it.key) ? '▶' : '▼'}</button>` : '<span class="sc-sp2"></span>';
      left = `<div class="sc-l" style="width:${g.lw}px">
      <div class="sc-c${nm}" ${cw[0]} title="${esc(it.no)}">${esc(it.no)}</div>
      <div class="sc-c" ${cw[1]} title="${esc(it.desc)}"><span style="padding-left:${r.depth * 12}px;flex:none"></span>${tg}${flag ? `<b class="sc-tag">${flag}</b>` : ''}<span class="nm">${esc(it.desc)}</span></div>
      <div class="sc-c c" ${cw[2]}>${esc(it.unit)}</div>
      <div class="sc-c r${nm}" ${cw[3]}>${r.grp ? '' : num(it.qty)}</div>
      <div class="sc-c r${nm}" ${cw[4]}>${r.grp ? '' : num(it.price)}</div>
      <div class="sc-c r${nm}" ${cw[5]}>${money(r.grp ? r.w : it.amount != null ? it.amount : r.w)}</div>
      <div class="sc-c${nm}" ${cw[6]}>${r.s != null ? `${sd(dstr(r.s))}～${sd(dstr(r.e))}` : '—'}</div>
      <div class="sc-c ${paper ? 'c' : 'r'}${nm}" ${cw[7]}>${pct(r.actPct)}</div></div>`;
    }
    let bar = '';
    if (r.s != null) {
      const L = (r.s - M.t0) * g.dw, Wd = Math.max(2, (r.e - r.s + 1) * g.dw), f = Math.min(1, Math.max(0, r.actPct || 0)) * 100;
      bar = `<b class="sc-bar${r.grp ? ' g' : ''}" style="top:${(g.rh - (r.grp ? 8 : 12)) / 2}px;left:${L}px;width:${Wd}px"><u style="width:${f}%"></u></b><em class="sc-p${nm}" style="line-height:${g.rh}px;left:${L + Wd + 3}px">${pct(r.actPct)}</em>`;
    }
    return `<div class="sc-row${r.grp ? ' grp' : ''}${r.late ? ' late' : ''}" style="height:${g.rh}px">${left}<div class="sc-tl" style="width:${g.tlW}px">${bar}</div></div>`;
  }

  // 精簡版面的詳情列：第 k 行（1～3），寬度＝可視寬度，貼在左側不隨橫向捲動
  const DET_LINES = 4; // 第 1 行＝完整項次與名稱（左欄在手機被截斷），其後 3 行為數字
  function detHTML(r, k, g, collapsed) {
    const it = r.it, c = (t, v, n) => `<span><small>${t}</small><span${n ? ' class="bk-num"' : ''}>${v}</span></span>`;
    const status = r.late ? '逾期未完成' : r.lag ? '落後' : r.actPct != null && r.actPct >= 1 - EPS ? '完成' : '';
    const stCls = r.late || r.lag ? ' bk-badge--danger' : status ? ' bk-badge--ok' : '';
    let body;
    if (k === 1) return `<div class="sc-row dt" style="height:${g.rh}px"><div class="sc-dtl sc-dn" style="width:${g.vw}px;height:100%"><span class="bk-num">${esc(it.no)}</span> ${esc(it.desc)}</div></div>`;
    else if (k === 2) body = c('單位', esc(it.unit) || '—') + c('契約量', (r.grp ? '' : num(it.qty)) || '—', 1) + c('單價', (r.grp ? '' : num(it.price)) || '—', 1);
    else if (k === 3) body = c('金額', money(r.grp ? r.w : it.amount != null ? it.amount : r.w) || '—', 1) + c('實際％', pct(r.actPct), 1) + (status ? `<span class="bk-badge${stCls}">${status}</span>` : '');
    else body = c('預定起訖', r.s != null ? `${sd(dstr(r.s))}～${sd(dstr(r.e))}` : '—', 1)
      + (r.grp ? `<button type="button" class="bk-btn sc-gb" data-tg="${esc(it.key)}" aria-expanded="${!collapsed.has(it.key)}" aria-label="${esc(`${collapsed.has(it.key) ? '展開' : '收合'}下層：${it.no} ${it.desc}`)}">${collapsed.has(it.key) ? '展開下層' : '收合下層'}</button>` : '');
    return `<div class="sc-row dt" style="height:${g.rh}px"><div class="sc-dtl" style="width:${g.vw}px;height:100%">${body}</div></div>`;
  }

  /* ---------- 輸出 ---------- */
  const loading = {};
  const loadLib = (key, url, err) => {
    if (window[key]) return Promise.resolve(window[key]);
    loading[key] = loading[key] || new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = url;
      s.onload = () => res(window[key]);
      s.onerror = () => { loading[key] = null; rej(new Error(err)); };
      document.head.appendChild(s);
    });
    return loading[key];
  };
  const loadXlsx = () => loadLib('XLSX', 'js/vendor/xlsx.full.min.js', '無法載入 Excel 元件，請重新整理後再試');
  // PDF：與 SelfCheckPrint.downloadPdf 同一組設定，但產生 blob 交給 DLShare.saveBlob（LINE 等 in-app 才有後備）
  async function savePdf(el, filename, opt) {
    const h = await loadLib('html2pdf', 'js/vendor/html2pdf.bundle.min.js', '無法載入 PDF 元件。可改按「列印」，在列印視窗選「另存為 PDF」。');
    const blob = await h().set({
      margin: [10, 10, 12, 10], filename, image: { type: 'jpeg', quality: 0.95 },
      html2canvas: { scale: 2, allowTaint: true, backgroundColor: '#ffffff', windowWidth: Math.max(window.innerWidth, opt.windowWidth || 1024), scrollX: 0, scrollY: 0 },
      jsPDF: { unit: 'mm', format: opt.format, orientation: opt.orientation },
      pagebreak: { mode: ['css', 'legacy'], avoid: ['tr', '.pp-signs'] },
    }).from(el).outputPdf('blob');
    return window.DLShare.saveBlob(blob, filename);
  }
  const safeName = s => s.replace(/\s+/g, '_').replace(/[\\/:*?"<>|]/g, '-');

  // 一張紙（桌面欄寬）：rows 只含這一批的列；每批都有表頭與時間軸
  const chunk = rows => { const o = []; for (let i = 0; i < rows.length; i += ROWS_PP) o.push(rows.slice(i, i + ROWS_PP)); return o.length ? o : [[]]; };
  function paperHTML(boq, M, rows, projName, demo, bTag) {
    const info = boq.info || {}, p = M.p, dw = Math.max(0.5, (1500 - 48 - PAPER.lw - 4) / (M.t1 - M.t0 + 1)), g = gOf(M, dw, false, 0, true);
    const meta = [['工程名稱', info.title || ''], ['工地', projName], ['業主', info.owner || ''], ['承攬廠商', info.contractor || ''], ['基準日', dstr(M.ref)], ['列印日期', todayStr()], ['', demo ? '示範資料（非正式標單）' : '']]
      .filter(x => x[1]).map(([k, v]) => `<span>${k ? `${k}：` : ''}${esc(v)}</span>`).join('');
    const stat = `契約金額 ${p.text.contract}　預定 ${p.text.planned}　實際 ${p.text.actual}　${esc(p.text.lag)}　已填日誌 ${p.loggedDays} 天${p.text.note ? `　※${esc(p.text.note)}` : ''}`;
    const lg = '<span class="sc-lg"><i></i>預定進度</span><span class="sc-lg"><i class="a"></i>實際完成</span><span class="sc-lg"><i class="l"></i>逾期未完成</span><span class="sc-lg"><i class="t"></i>基準日</span><span class="sc-lg"><i class="w"></i>週末</span>';
    // 每頁都是獨立一段：欄名列＋月／週刻度＋該頁的列（列不跨頁切斷），續頁加一行小標題與頁碼
    const cs = chunk(rows), none = new Set();
    const pgs = cs.map((c, i) => {
      const pn = `${bTag ? `${bTag}　` : ''}第 ${i + 1}／${cs.length} 頁`;
      const top = i === 0
        ? `<h1>施工進度表${demo ? '（示範資料）' : ''}</h1><div class="sc-meta">${meta}<span>${pn}</span></div><div class="sc-stat">${stat}</div><div class="sc-stat">${lg}</div>`
        : `<div class="sc-run">施工進度表　${esc(projName)}　基準日 ${dstr(M.ref)}　${pn}</div>`;
      return `<div class="sc-pg">${top}<div class="sc-g" style="${gStyle(M, g)}">${headHTML(M, g)}<div class="sc-body" style="position:relative;height:${c.length * g.rh}px"><div>${c.map(r => rowHTML(r, M, g, true, none, none)).join('')}</div>${todayLine(M, g)}</div></div></div>`;
    }).join('');
    return `<div class="pp-doc sc-doc">${pgs}</div>`;
  }

  async function exportXlsx(boq, M, projName) {
    const X = await loadXlsx();
    const info = boq.info || {}, p = M.p;
    const head = ['項次', '工程項目', '單位', '契約量', '單價', '金額', '預定開始', '預定完成', '累計完成量', '實際完成％', '預定％（基準日）', '狀態', '計入進度'];
    const rows1 = M.rows.map(r => [r.it.no, r.it.desc, r.it.unit, r.it.qty, r.it.price, r.it.amount != null ? r.it.amount : r.grp ? r.w : null,
      r.s != null ? dstr(r.s) : '', r.e != null ? dstr(r.e) : '',
      r.grp ? '' : Number(r.cq.toPrecision(15)), // 與日誌頁匯出同一精度，不截成 3 位
      pct1(r.actPct), pct1(r.planPct),
      r.late ? '逾期未完成' : r.lag ? '落後' : r.actPct != null && r.actPct >= 1 - EPS ? '完成' : '', r.it.count === true ? '是' : '']);
    // 每週：預定／實際一律取自 DLProgress（plannedAt／actualAt），排程未齊時兩欄留空並附說明
    const wk = [['週起日', '預定累計％', '實際累計％']];
    if (p.text.note) wk.push([`※${p.text.note}`, '', '']);
    const pts = [];
    for (let d = M.lo0; d < M.hi0; d += 7) pts.push(d);
    pts.push(M.hi0);
    pts.forEach(d => wk.push([dstr(d), pct1(p.plannedAt(d)), d <= M.ref ? pct1(p.actualAt(d)) : '']));
    const wb = X.utils.book_new();
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([[`施工進度表　${info.title || ''}　${projName}　基準日 ${dstr(M.ref)}`], head, ...rows1]), '項次明細');
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(wk), '每週預定實際');
    const buf = X.write(wb, { bookType: 'xlsx', type: 'array' });
    return window.DLShare.saveBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${safeName(`施工進度表_${projName}_${todayStr()}`)}.xlsx`);
  }

  /* ---------- 示範資料（只在頁面記憶體，不寫入工地） ---------- */
  function makeDemo() {
    const b = day(todayStr()) - 30, D = n => dstr(b + n);
    const it = (key, no, desc, unit, qty, price, parent, count) => ({ key, no, desc, unit, qty, price, amount: qty != null ? qty * price : null, parent: parent || '', count: !!count });
    const items = [
      it('A', '壹', '假設工程', '', null, 0), it('A1', '壹.1', '圍籬及安全設施', '式', 1, 180000, 'A', 1), it('A2', '壹.2', '臨時水電', '式', 1, 120000, 'A', 1),
      it('B', '貳', '基礎工程', '', null, 0), it('B1', '貳.1', '基地開挖', 'm3', 1200, 350, 'B', 1), it('B2', '貳.2', '基礎鋼筋', 'ton', 85, 32000, 'B', 1),
      it('B3', '貳.3', '基礎模板', 'm2', 950, 780, 'B', 1), it('B4', '貳.4', '基礎混凝土', 'm3', 420, 3200, 'B', 1),
      it('C', '參', '結構體工程', '', null, 0), it('C1', '參.1', '1F 結構', '式', 1, 2400000, 'C', 1), it('C2', '參.2', '2F 結構', '式', 1, 2400000, 'C', 1), it('C3', '參.3', '屋頂版', '式', 1, 1500000, 'C', 1),
    ];
    const plan = { A1: [D(0), D(10)], A2: [D(0), D(7)], B1: [D(8), D(28)], B2: [D(20), D(45)], B3: [D(22), D(48)], B4: [D(40), D(55)], C1: [D(50), D(80)], C2: [D(75), D(105)], C3: [D(100), D(120)] };
    const logs = [{ date: D(6), items: { A1: 0.8, A2: 0.7 } }, { date: D(12), items: { A1: 0.2, A2: 0.3, B1: 300 } }, { date: D(20), items: { B1: 500 } }];
    return { boq: { info: { title: '示範工程（示範資料，僅供預覽）', start: D(0), days: 150, dayType: 'calendar', ext: 0 }, source: { name: '示範資料', type: 'demo' }, items, plan }, logs };
  }

  /* ---------- 頁面 ---------- */
  registerPage('schedule', {
    render: () => '<div class="sc-page" id="scRoot"><div class="bk-empty"><p class="bk-empty__hint">載入中…</p></div></div><dialog id="scPlan"></dialog><dialog class="sk-preview" id="scPv" aria-label="施工進度表列印預覽"></dialog>',
    mount(el) {
      ensureCss();
      const root = el.querySelector('#scRoot'), pv = el.querySelector('#scPv'), S = window.DL_STORE;
      const project = window.APP_STORE.current();
      const active = () => root.isConnected && project === window.APP_STORE.current();
      let boq = null, logs = [], M = null, ref = todayStr(), scale = 'week', fCount = false, fLag = false, kw = '', shown = [], ents = [], range = [-1, -1], g = null, lastW = 0;
      let demoBoq = null; // 示範標單：只在這個頁面的記憶體
      const isDemo = () => demoBoq !== null && boq === demoBoq.boq;
      const collapsed = new Set(), expanded = new Set();
      const projName = () => (S.projectName() || '').trim() || '工地';
      const inApp = !!(window.DLShare && window.DLShare.inApp);

      function rowsShown() {
        const ok = r => (!fCount || r.it.count === true) && (!fLag || r.lag) && (!kw || `${r.it.no} ${r.it.desc}`.toLowerCase().includes(kw));
        const byKey = new Map(M.rows.map(r => [r.it.key, r]));
        if (fCount || fLag || kw) {
          const keep = new Set();
          M.rows.forEach(r => {
            if (!ok(r)) return;
            for (let x = r, n = 0; x && n++ < 30; x = byKey.get(x.it.parent)) keep.add(x.it.key);
          });
          return M.rows.filter(r => keep.has(r.it.key));
        }
        const hid = new Map();
        const isHidden = r => {
          if (hid.has(r.it.key)) return hid.get(r.it.key);
          hid.set(r.it.key, false); // 防循環
          const p = byKey.get(r.it.parent);
          const h = !!p && p !== r && (collapsed.has(p.it.key) || isHidden(p));
          hid.set(r.it.key, h);
          return h;
        };
        return M.rows.filter(r => !isHidden(r));
      }

      function recalc() { M = build(boq, logs, ref); }

      function statsHTML() {
        const info = boq.info || {}, p = M.p, t = p.text;
        const dur = info.start
          ? `<span class="sc-nw bk-num">${esc(info.start)} 開工</span>・<span class="sc-nw bk-num">${info.days}${info.dayType === 'work' ? ' 工作天' : ' 日曆天'}</span>${info.ext ? `<span class="sc-nw bk-num">＋展延 ${info.ext}</span>` : ''}`
          : '未設定開工日';
        const lagBadge = p.lag.kind === 'behind' ? ' bk-badge--danger' : p.lag.kind === 'ahead' ? ' bk-badge--ok' : '';
        return `<div class="bk-stat bk-stat--pair sc-stat-pair">
            <div class="sc-pair-cols">
              <div class="sc-pair-col"><span class="bk-stat__label">預定％</span><b class="bk-stat__value bk-num">${t.planned}</b><span class="bk-stat__unit">基準日 <span class="bk-num sc-nw">${ref}</span></span></div>
              <div class="sc-pair-col"><span class="bk-stat__label">實際％</span><b class="bk-stat__value bk-num">${t.actual}</b><span class="bk-stat__unit">依日誌累計數量</span></div>
            </div>
            <div class="sc-diff-row"><span class="bk-stat__label">進度差異</span><span class="bk-badge${lagBadge} bk-num">${esc(t.lag)}</span><span class="bk-stat__unit">實際 vs 預定％</span></div>
          </div>
          <div class="bk-stat bk-stat--minor"><span class="bk-stat__label">契約金額</span><b class="bk-stat__value bk-num">${t.contract}</b><span class="bk-stat__unit">${p.excluded.length ? `另有 ${p.excluded.length} 項缺量／價未計` : '計入進度的項次'}</span></div>
          <div class="bk-stat bk-stat--minor"><span class="bk-stat__label">已填天數</span><b class="bk-stat__value bk-num sc-nw">${p.loggedDays} 天</b>${p.laterLogDays ? `<span class="bk-stat__unit">另有 ${p.laterLogDays} 天晚於基準日</span>` : ''}</div>
          <div class="bk-stat bk-stat--minor sc-stat-dur"><span class="bk-stat__label">工期</span><b class="bk-stat__value">${M.end ? `<span class="sc-nw">完工</span> <span class="bk-num sc-nw">${dstr(M.end)}</span>` : '—'}</b><span class="bk-stat__unit">${dur}</span></div>`;
      }

      function drawAll() {
        if (!boq) {
          root.innerHTML = `<header class="bk-pagehead"><div><h1 class="bk-pagehead__title">施工進度表</h1><p class="bk-pagehead__meta">${esc(projName())}</p></div></header>
            <div class="bk-panel bk-empty">
              <h2 class="bk-empty__title">尚無工程標單</h2>
              <p class="bk-empty__hint">先到施工日誌匯入標單，本頁會自動依標單與日誌計算進度並繪製甘特圖。</p>
              <div class="bk-empty__action">
                <a class="bk-btn bk-btn--primary" href="#/daily-log">前往施工日誌匯入標單</a>
                <button type="button" class="bk-btn" data-act="demo">看示範畫面（不會寫入工地）</button>
              </div>
            </div>`;
          return;
        }
        const demo = isDemo();
        const editPlan = demo ? '' : `<button type="button" class="bk-btn" data-act="plan">${ico('i-edit')}編輯排程</button>`;
        const meta = `${esc(projName())}${boq.info && boq.info.title ? `・${esc(boq.info.title)}` : ''}`;
        root.innerHTML = `<header class="bk-pagehead">
            <div><h1 class="bk-pagehead__title">施工進度表</h1><p class="bk-pagehead__meta">${meta}</p></div>
            <div class="bk-pagehead__actions"><div class="bk-btn-group">${editPlan}
              <button type="button" class="bk-btn" data-act="print">${ico('i-print')}列印／PDF</button>
              <button type="button" class="bk-btn" data-act="xlsx">${ico('i-excel')}匯出 Excel</button>
            </div></div>
          </header>
          ${demo ? `<div class="bk-badge--warn sc-demo" role="status">${ico('i-warn')}<span>目前是「示範資料」：只存在這個畫面，離開或重新整理就消失，不會寫入工地。正式標單請到 <a href="#/daily-log">施工日誌</a> 匯入。</span></div>` : ''}
          ${M.p.text.note ? `<div class="bk-badge--info sc-note" role="status">${esc(M.p.text.note)}</div>` : ''}
          <div class="bk-stats sc-stats" id="scCards"></div>
          <div class="sc-bar-tools">
            <div class="sc-tgrp sc-tgrp--date">
              <label>基準日 <input type="date" id="scRef" value="${ref}"></label>
              <label>刻度 <select id="scScale"><option value="week">週</option><option value="month">月</option></select></label>
            </div>
            <div class="sc-tgrp sc-tgrp--view">
              <div class="sc-tpair">
                <label><input type="checkbox" id="scFC"> 只顯示計入進度</label>
                <label><input type="checkbox" id="scFL"> 只看落後</label>
              </div>
              <div class="sc-tpair sc-tpair--search">
                <input type="text" id="scKw" placeholder="搜尋項次／名稱" aria-label="搜尋項次或名稱" value="${esc(kw)}">
                <div class="bk-btn-group sc-ex-grp"><button type="button" class="bk-btn" data-act="open" aria-label="展開全部工項">${ico('i-expand')}展開全部</button><button type="button" class="bk-btn" data-act="close" aria-label="收合全部工項">${ico('i-collapse')}收合全部</button></div>
              </div>
            </div>
          </div>
          <div class="sc-msg sk-pv-msg" id="scMsg" role="status" hidden></div>
          <div class="bk-panel sc-scroll" id="scScroll"></div>
          <p class="sc-hint" style="margin-top:8px"><span class="sc-lg"><i></i>預定進度</span><span class="sc-lg"><i class="a"></i>實際完成比例</span><span class="sc-lg"><i class="l"></i>逾期未完成（另有「逾期」「落後」文字／⚠）</span><span class="sc-lg"><i class="t"></i>基準日</span><span class="sc-lg"><i class="w"></i>週末</span></p>`;
        root.querySelector('#scScale').value = scale;
        root.querySelector('#scFC').checked = fCount;
        root.querySelector('#scFL').checked = fLag;
        refresh(true);
      }

      function refresh(center) {
        root.querySelector('#scCards').innerHTML = statsHTML();
        const old = root.querySelector('#scScroll');
        const keep = old && !center ? [old.scrollLeft, old.scrollTop] : null;
        lastW = root.clientWidth;
        shown = rowsShown();
        const mob = lastW < NARROW;
        ents = mob ? shown.flatMap(r => (expanded.has(r.it.key) ? [{ r, k: 0 }, ...Array.from({ length: DET_LINES }, (_, i) => ({ r, k: i + 1 }))] : [{ r, k: 0 }])) : shown.map(r => ({ r, k: 0 }));
        const sc = root.querySelector('#scScroll');
        g = gOf(M, scale === 'week' ? 9 : 3, mob, sc.clientWidth - 2);
        sc.innerHTML = `<div class="sc-g bk-table--dense" style="${gStyle(M, g)};width:${g.lw + g.tlW}px">${headHTML(M, g)}<div class="sc-body" style="height:${ents.length * g.rh}px"><div class="sc-rows" id="scRows"></div>${todayLine(M, g)}</div></div>`;
        if (!shown.length) sc.querySelector('.sc-body').innerHTML = '<div class="bk-empty"><p class="bk-empty__hint">沒有符合條件的項次</p></div>';
        range = [-1, -1];
        // 篩選／折疊時保留捲動位置；第一次、換刻度、換基準日時把基準日線捲到「扣掉左欄後的可視時間軸」偏左處
        sc.scrollLeft = keep ? keep[0] : Math.max(0, (M.ref - M.t0) * g.dw - (sc.clientWidth - g.lw) * 0.4);
        if (keep) sc.scrollTop = keep[1];
        slice();
      }

      function slice() {
        const sc = root.querySelector('#scScroll'), rows = root.querySelector('#scRows');
        if (!sc || !rows || !g) return;
        const rh = g.rh, top = Math.max(0, sc.scrollTop - HDR), h = sc.clientHeight || 600;
        const a = Math.max(0, Math.floor(top / rh) - 5), b = Math.min(ents.length, Math.ceil((top + h) / rh) + 5);
        if (a >= range[0] && b <= range[1]) return;
        const a2 = Math.max(0, a - 20), b2 = Math.min(ents.length, b + 20);
        range = [a2, b2];
        rows.style.top = `${a2 * rh}px`;
        rows.innerHTML = ents.slice(a2, b2).map(e => (e.k ? detHTML(e.r, e.k, g, collapsed) : rowHTML(e.r, M, g, false, collapsed, expanded))).join('');
      }

      const msg = t => { const m = root.querySelector('#scMsg'); m.textContent = t || ''; m.hidden = !t; };

      function toggleEx(k) {
        expanded.has(k) ? expanded.delete(k) : expanded.add(k);
        refresh();
        const b = root.querySelector(`[data-ex="${CSS.escape(k)}"]`);
        if (b) b.focus({ preventScroll: true });
      }

      /* ----- 列印／PDF：先給「N 列、約 M 頁」，超過門檻分批（每批各有表頭與時間軸，只建該批 DOM） ----- */
      let batches = [], bi = 0, busy = false, pvMsg = '';
      const pages = n => Math.max(1, Math.ceil(n / ROWS_PP));
      const receipt = {
        share: '已交給分享面板。',
        download: '已開始下載。',
        aborted: '已取消分享。',
        hint: '若未取得檔案，請用 Safari 或 Chrome 開啟本頁後再試。'
      };
      const NOPRINT = 'App 內建瀏覽器不支援列印，請改用預覽中的 PDF 下載按鈕，或用 Safari／Chrome 開啟後再列印。';
      const noOf = r => r.it.no || r.it.desc || '';
      const partOf = b => (b.length ? `${noOf(b[0])}～${noOf(b[b.length - 1])}` : '');
      const pdfName = i => safeName(`施工進度表_${projName()}_${todayStr()}${partOf(batches[i]) ? `_項次${partOf(batches[i])}` : ''}`) + '.pdf';

      function openPreview() {
        const N = shown.length, size = N > LIMIT ? BATCH : Math.max(N, 1);
        batches = [];
        for (let i = 0; i < N; i += size) batches.push(shown.slice(i, i + size));
        if (!batches.length) batches = [[]];
        bi = 0; busy = false; pvMsg = '';
        drawPv();
        pv.showModal();
      }
      function drawPv() {
        const N = shown.length, multi = batches.length > 1, b = batches[bi], dis = busy ? ' disabled' : '';
        const info = multi
          ? `本次共 <b>${N}</b> 列、共 <b>${batches.reduce((a, x) => a + pages(x.length), 0)}</b> 頁，超過 ${LIMIT} 列，已分成 <b>${batches.length}</b> 批、每批最多 ${BATCH} 列（${pages(BATCH)} 頁），每一頁都重複欄名與時間軸。
             <label>目前批次<select data-pvsel${dis}>${batches.map((x, i) => `<option value="${i}"${i === bi ? ' selected' : ''}>第 ${i + 1}／${batches.length} 批：項次 ${esc(partOf(x))}（${x.length} 列、${pages(x.length)} 頁）</option>`).join('')}</select></label>`
          : `本次 <b>${N}</b> 列、<b>${pages(N)}</b> 頁（A3 橫式），每頁都有欄名與時間軸`;
        pv.innerHTML = `<div class="sk-pv-bar"><button type="button" class="bk-btn" data-pv="back"${busy ? ' disabled' : ''}>${ico('i-back')}關閉</button>
          <div class="sk-pv-title"><b>施工進度表（A3 橫式）</b><span>${esc(projName())}　基準日 <span class="bk-num">${ref}</span></span></div>
          <div class="bk-btn-group"><button type="button" class="bk-btn" data-pv="print"${dis}>${ico('i-print')}列印${multi ? '此批' : ''}${inApp ? '（App 內不支援）' : ''}</button><button type="button" class="bk-btn bk-btn--primary" data-pv="pdf"${dis}>${ico('i-pdf')}下載${multi ? '此批' : ''} PDF</button>${multi ? `<button type="button" class="bk-btn" data-pv="all"${dis}>${ico('i-pdf')}全部 ${batches.length} 批 PDF</button>` : ''}</div></div>
          <div class="sc-pv-info${multi ? ' over' : ''}" role="status">${info}</div>
          <div class="sk-pv-msg" role="status"${pvMsg ? '' : ' hidden'}>${esc(pvMsg)}</div><div class="sc-pv-wrap">${paperHTML(boq, M, b, projName(), boq.source && boq.source.name === '示範資料', multi ? `第 ${bi + 1}／${batches.length} 批` : '')}</div>`;
      }
      const onNoPrint = () => { if (!root.isConnected) return window.removeEventListener('print-unsupported', onNoPrint); if (pv.open) { pvMsg = NOPRINT; drawPv(); } };
      window.addEventListener('print-unsupported', onNoPrint);
      pv.addEventListener('change', e => { if (e.target.hasAttribute('data-pvsel')) { bi = +e.target.value; drawPv(); } });
      pv.addEventListener('click', async e => {
        const b = e.target.closest('[data-pv]');
        if (!b || busy) return;
        const act = b.dataset.pv, opt = { format: 'a3', orientation: 'landscape', windowWidth: 1600 };
        if (act === 'back') return pv.close();
        if (act === 'print') { if (inApp) { pvMsg = NOPRINT; return drawPv(); } return window.SelfCheckPrint.print(pv.querySelector('.sc-pv-wrap'), 'A3 landscape'); }
        busy = true; pvMsg = '產生中…'; drawPv();
        try {
          const from = act === 'all' ? 0 : bi, to = act === 'all' ? batches.length : bi + 1;
          for (let i = from; i < to; i++) {
            bi = i; pvMsg = `產生中…（第 ${i + 1}／${batches.length} 批）`; drawPv();
            await new Promise(r => setTimeout(r, 30));
            const result = await savePdf(pv.querySelector('.pp-doc'), pdfName(i), opt);
            pvMsg = (batches.length > 1 ? `第 ${i + 1} 批：` : '') + receipt[result];
            if (result === 'aborted' || result === 'hint') break;
          }
        } catch (err) { pvMsg = err.message || String(err); }
        busy = false; drawPv();
      });

      root.addEventListener('click', async e => {
        const ex = e.target.closest('[data-ex]');
        if (ex) return toggleEx(ex.dataset.ex);
        const tg = e.target.closest('[data-tg]');
        if (tg) { const k = tg.dataset.tg; collapsed.has(k) ? collapsed.delete(k) : collapsed.add(k); return refresh(); }
        const b = e.target.closest('[data-act]');
        if (!b) return;
        const a = b.dataset.act;
        try {
          if (a === 'demo') { demoBoq = makeDemo(); return load(); }
          if (a === 'plan' && boq && !isDemo() && active()) {
            return window.openDLPlanEditor({
              store: S, project, boq, dialog: el.querySelector('#scPlan'), active,
              async refresh() {
                await load();
                root.querySelector('[data-act=plan]')?.focus({ preventScroll: true });
              }
            });
          }
          if (a === 'open') { collapsed.clear(); return refresh(); }
          if (a === 'close') { M.rows.forEach(r => { if (r.grp) collapsed.add(r.it.key); }); return refresh(); }
          if (a === 'print') return openPreview();
          if (a === 'xlsx') { msg(''); msg(receipt[await exportXlsx(boq, M, projName())]); }
        } catch (err) { msg(err.message || String(err)); }
      });
      root.addEventListener('keydown', e => {
        const ex = e.target.closest && e.target.closest('[data-ex]');
        if (ex && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggleEx(ex.dataset.ex); }
      });
      root.addEventListener('input', e => {
        if (e.target.id === 'scKw') { kw = e.target.value.trim().toLowerCase(); refresh(); }
      });
      root.addEventListener('change', e => {
        const t = e.target;
        if (t.id === 'scRef' && /^\d{4}-\d{2}-\d{2}$/.test(t.value) && day(t.value) != null) { ref = t.value; recalc(); refresh(true); }
        else if (t.id === 'scScale') { scale = t.value; refresh(true); }
        else if (t.id === 'scFC') { fCount = t.checked; refresh(); }
        else if (t.id === 'scFL') { fLag = t.checked; refresh(); }
      });
      root.addEventListener('scroll', e => { if (e.target.id === 'scScroll') slice(); }, true);
      // 轉向／縮放：寬度變了就依新的可用寬度重排（含左欄寬、基準日紅線、詳情列寬）
      const onResize = () => {
        if (!root.isConnected) return window.removeEventListener('resize', onResize);
        if (boq && g && root.clientWidth !== lastW) refresh();
      };
      window.addEventListener('resize', onResize);

      async function load() {
        try {
          if (!S) throw new Error('找不到資料來源 DL_STORE');
          const data = await S.load();
          if (!active()) return;
          ({ boq, logs } = data);
          if (!boq && demoBoq) ({ boq, logs } = demoBoq); // 示範資料不進 DL_STORE，正式標單一出現就不再使用
          if (boq) recalc();
          drawAll();
        } catch (err) { root.innerHTML = `<div class="bk-panel bk-empty"><h2 class="bk-empty__title">載入失敗</h2><p class="bk-empty__hint">${esc(err.message || err)}</p></div>`; }
      }
      load();
    },
  });
})();
