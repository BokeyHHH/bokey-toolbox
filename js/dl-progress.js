/*! 共用進度計算（施工日誌／施工進度表共用；解鎖版新增）
 * 為什麼要這支：兩頁原本各自算「預定％／實際％／落後天數」，同一份資料會出現兩個答案。
 * 這一支是唯一口徑：兩頁、列印、Excel 全部呼叫同一份 compute()。
 * 口徑（與報告 PLAN-R2 一致）：
 *   計價範圍 = 標單中 count===true 的項次；w = 契約量 × 單價（契約量 > 0 且單價為有限數）
 *   A（實際）= Σ(截至基準日含當日累計量 × 單價) ÷ W
 *   P（預定）= Σ(w × frac) ÷ W，frac(s,e,d)= d<s?0 : d>=e?1 : (d−s+1)/(e−s+1)
 *   P 只在「所有 w>0 的計入項都有有效排程」時才算，否則 null（不給半套數字去誤導進度結論）
 *   落後/超前 = 整日差，A<P 找 P 首次達到 A 的日期，A>P 找 P 首次超過 A 的日期；A>1 視為超量不推天數
 * 沒有 DOM、沒有依賴；瀏覽器掛 window.DLProgress，Node 用 module.exports（給 tools/test-dlprogress.mjs）。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DLProgress = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const MS = 86400000;
  const EPS = 1e-9;
  const TOL = 0.0005;

  const pad = (n) => String(n).padStart(2, '0');

  // 'YYYY-MM-DD' → 整數日序（以 1970-01-01 為 0；用 UTC 避免時區位移）
  function dayNum(date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
    if (!m) return null;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    if (!Number.isFinite(t)) return null;
    const d = new Date(t);
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
    return Math.round(t / MS);
  }

  function dayStr(n) {
    const d = new Date(n * MS);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }

  const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

  // 單價：0 合法；缺值回 null（不猜價）
  function priceOf(item) {
    const p = num(item && item.price);
    return p == null || p < 0 ? null : p;
  }

  // 權重：契約量 > 0 且單價可解析才可計價
  function weightOf(item) {
    const q = num(item && item.qty);
    const p = priceOf(item);
    return q == null || q <= 0 || p == null ? null : q * p;
  }

  // 預定完成比例（每日收工口徑；單日項當日即 1）
  function frac(s, e, d) {
    if (s == null || e == null || d == null) return 0;
    if (e < s) return 0;
    if (d < s) return 0;
    if (d >= e) return 1;
    return (d - s + 1) / (e - s + 1);
  }

  const fmtMoney = (n) => Math.round(n).toLocaleString('zh-TW');
  const fmtPct = (x) => (x == null ? '—' : (x * 100).toFixed(1) + '%');

  function compute(boq, logs, refDate) {
    if (!Array.isArray(logs)) throw new TypeError('logs 必須是陣列');
    const ref = dayNum(refDate);
    if (ref == null) throw new TypeError('refDate 必須是 YYYY-MM-DD');

    const out = {
      ref: dayStr(ref), refDay: ref,
      status: 'ok', W: 0, done: 0, A: null, P: null, overrun: false,
      lag: { kind: 'none', days: null, text: '—' },
      excluded: [], overrunItems: [], unscheduled: { count: 0, weight: 0, pct: 0 },
      range: null, loggedDays: 0, laterLogDays: 0,
      plannedAt: () => null, actualAt: () => null, dailyActual: new Map(),
      text: { contract: '—', done: '—', actual: '—', planned: '—', lag: '—', note: '' },
    };

    // 日誌天數先算：即使「全部取消計入」或「沒有標單」，兩頁的已填天數也要是同一個數字（R4 C4）
    const dated = logs.filter((l) => l && dayNum(l.date) != null);
    out.loggedDays = dated.filter((l) => dayNum(l.date) <= ref).length;
    out.laterLogDays = dated.length - out.loggedDays;

    if (!boq || !Array.isArray(boq.items) || !boq.items.length) {
      out.status = 'noBoq';
      out.text.note = '這個工地還沒有標單';
      return out;
    }

    const items = boq.items;
    const counted = items.filter((it) => it && it.count === true);
    if (!counted.length) {
      out.status = 'noCounted';
      out.text.note = '沒有勾選「計入進度」的項次';
      return out;
    }

    const plan = boq.plan && typeof boq.plan === 'object' ? boq.plan : {};
    const usable = [];
    let W = 0;
    for (const it of counted) {
      const w = weightOf(it);
      if (w == null) {
        out.excluded.push({
          key: it.key, no: it.no || '', desc: it.desc || '',
          reason: num(it.qty) == null || num(it.qty) <= 0 ? 'noQty' : 'noPrice',
        });
        continue;
      }
      const p = plan[it.key];
      const s = Array.isArray(p) && p.length === 2 ? dayNum(p[0]) : null;
      const e = Array.isArray(p) && p.length === 2 ? dayNum(p[1]) : null;
      const badPlan = !!(s == null || e == null || e < s) && !!(p && Array.isArray(p));
      if (badPlan) out.excluded.push({ key: it.key, no: it.no || '', desc: it.desc || '', reason: 'badPlan' });
      usable.push({ item: it, w, s: s != null && e != null && e >= s ? s : null, e: s != null && e != null && e >= s ? e : null });
      W += w;
    }
    out.W = W;

    // 逐日累計（只算 <= ref 的日誌）
    const cum = new Map(); // key -> qty
    const sorted = dated.sort((a, b) => dayNum(a.date) - dayNum(b.date));
    const priceOfKey = new Map(usable.map((u) => [u.item.key, priceOf(u.item)]));
    let done = 0;
    for (const l of sorted) {
      const d = dayNum(l.date);
      if (d > ref) continue;   // 已是上面 laterLogDays 算過的，不重複累加
      const itemsQty = l.items && typeof l.items === 'object' ? l.items : {};
      let add = 0;
      for (const [k, v] of Object.entries(itemsQty)) {
        if (!priceOfKey.has(k)) continue;
        const q = num(v);
        if (q == null || q === 0) continue;
        cum.set(k, (cum.get(k) || 0) + q);
        add += q * priceOfKey.get(k);
      }
      done += add;
      if (W > EPS) out.dailyActual.set(d, done / W);
    }
    const notes = [];
    const priceOrQtyMissing = out.excluded.filter(row => row.reason === 'noPrice' || row.reason === 'noQty').length;
    if (priceOrQtyMissing) notes.push(`${priceOrQtyMissing} 個項次已勾選但缺契約量／單價，未計入`);
    for (const { item } of usable) {
      const ratio = (cum.get(item.key) || 0) / item.qty;
      if (ratio > 1 + EPS) out.overrunItems.push({ key: item.key, no: item.no, desc: item.desc, pct: ratio });
    }
    if (out.overrunItems.length) notes.push(`${out.overrunItems.length} 項超過契約量`);
    if (W <= EPS) {
      out.status = 'noWeight';
      out.text.contract = fmtMoney(0);
      out.text.note = ['計入進度的項次沒有可計價的金額', ...notes].join('。');
      return out;
    }
    out.done = done;
    out.A = done / W;
    out.overrun = out.A > 1 + EPS;

    // 排程只影響預定進度與差異天數。
    const needPlan = usable.filter(u => u.w > EPS);
    const scheduled = needPlan.filter(u => u.s != null);
    const missing = needPlan.filter(u => u.s == null);
    out.unscheduled.count = missing.length;
    out.unscheduled.weight = missing.reduce((s, u) => s + u.w, 0);
    out.unscheduled.pct = out.unscheduled.weight / W;
    const planOk = missing.length === 0;
    out.status = planOk ? 'ok' : (scheduled.length ? 'incomplete' : 'noPlan');
    if (scheduled.length) {
      const start = Math.min(...scheduled.map(u => u.s)), end = Math.max(...scheduled.map(u => u.e));
      out.range = { start, end, startStr: dayStr(start), endStr: dayStr(end) };
    }

    if (planOk) {
      const plannedAt = (d) => {
        let s = 0;
        for (const u of usable) if (u.w > EPS && u.s != null) s += u.w * frac(u.s, u.e, d);
        return s / W;
      };
      out.plannedAt = plannedAt;
      out.P = plannedAt(ref);

      // 落後／超前（整日）
      if (out.overrun) {
        out.lag = { kind: 'overrun', days: null, text: '實際已超過契約量（超量）' };
      } else if (Math.abs(out.P - out.A) < TOL) {
        out.lag = { kind: 'onTrack', days: 0, text: '符合預定（0 天）' };
      } else {
        const lo = out.range ? out.range.start - 1 : ref - 400;
        const hi = out.range ? out.range.end : ref;
        const firstAtLeast = (target) => {
          let a = lo, b = hi;
          if (plannedAt(a) >= target - EPS) return a;
          while (b - a > 1) {
            const m = Math.floor((a + b) / 2);
            if (plannedAt(m) >= target - EPS) b = m; else a = m;
          }
          return b;
        };
        if (out.A < out.P) {
          let d1 = firstAtLeast(out.A);
          // 恰落在平臺上：取該平臺內最靠近基準日的日期
          const lastAtMost = (target) => {
            let a = lo, b = hi;
            if (plannedAt(b) <= target + EPS) return b;
            while (b - a > 1) {
              const m = Math.floor((a + b) / 2);
              if (plannedAt(m) <= target + EPS) a = m; else b = m;
            }
            return a;
          };
          if (Math.abs(plannedAt(d1) - out.A) <= EPS) {
            const d2 = lastAtMost(out.A);
            if (d2 > d1) d1 = d2;
          }
          const days = ref - d1;
          out.lag = days >= 1
            ? { kind: 'behind', days, text: `落後 ${days} 天` }
            : { kind: 'behind', days: 0, text: '落後不到 1 天' };
        } else {
          const d1 = firstAtLeast(out.A);
          const days = Math.max(1, d1 - ref);
          out.lag = { kind: 'ahead', days, text: `超前 ${days} 天` };
        }
      }
      out.actualAt = (d) => {
        let actual = 0;
        for (const [day, value] of out.dailyActual) { if (day <= d) actual = value; else break; }
        return actual;
      };
    } else {
      notes.unshift(out.status === 'noPlan'
        ? '還沒有預定排程（進度項次與排程）'
        : `排程未齊：${missing.length} 項、占 ${(out.unscheduled.pct * 100).toFixed(1)}% 金額未排`);
    }

    out.text.contract = fmtMoney(out.W);
    out.text.done = fmtMoney(out.done);
    out.text.actual = fmtPct(out.A);
    out.text.planned = planOk ? fmtPct(out.P) : '—';
    out.text.lag = out.lag.text;
    out.text.note = notes.join('。');
    return out;
  }

  return { compute, weightOf, priceOf, frac, dayNum, dayStr, fmtMoney, fmtPct };
});
