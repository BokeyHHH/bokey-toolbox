/*! © 2026 黃柏偉 版權所有 All rights reserved. 未經書面同意，不得重製、改作或散布。 */
/**
 * 缺失改善追蹤（主網站與離線版共用，原始檔在 web-prototype/js/pages/defects.js）
 * 把本工地所有自主檢查表打 ✕ 的項目集中列出：缺失編號（2026-缺-012）、負責廠商、改善期限、改善完成。
 * 資料仍存在各張檢查表裡（fix[序號]、extras 每列），這裡只是集中看、集中改：
 *   SK_STORE.listForms()            讀本工地所有檢查表
 *   SK_STORE.updateFix(id, key, {vendor|due|done|nt|ntd|rd|rr})   只改一筆（key＝範本項目序號，或 'x'+其他檢查項目列號）
 *     nt／ntd：缺失改善通知單編號（2026-通-003）／通知日期；rd／rr：複驗日期／複驗結果（ok 合格、ng 不合格）
 *     缺失全部改善後，檢查表的「缺失複查結果」會自動勾「已完成改善」（store 裡處理）
 *   SK_STORE.siteVendors()／setVendors(list)／canEditVendors()   工地的協力廠商名單
 * 照片（改善前中後）在檢查表裡拍：按「開啟檢查表」會切到自主檢查表並打開那一項（window.SK_OPEN）。
 * 可印「缺失改善追蹤一覽表」（依目前的篩選）、依廠商開「缺失改善通知單」，列印／PDF 用 SelfCheckPrint。
 */
(function () {
  const S = () => window.SK_STORE;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const ymd = s => (s ? s.replace(/-/g, '/') : '');
  const pref = {
    get(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  };
  const STATUS = [['open', '未改善'], ['late', '已逾期'], ['done', '已改善'], ['all', '全部']];
  const st = { tpl: null, forms: [], error: null, status: pref.get('df-status', 'open'), vendor: '', year: '', q: '', vendorEdit: false };

  // 自主檢查表 →「柱鋼筋」；查驗紀錄表 →「柱鋼筋（查驗）」
  const shortName = t => (/查驗紀錄表$/.test(t) ? `${t.replace(/(施工)?查驗紀錄表$/, '')}（查驗）`
    : t.replace(/(工程)?(施工)?(工程)?自主檢查表/, '') || t);
  // 已改善＝填了改善完成日期，而且複驗不是「不合格」（複驗不合格要再改善）
  const closed = r => !!r.done && r.rr !== 'ng';
  const isLate = r => !closed(r) && !!r.due && r.due < today();
  const stateOf = r => (closed(r) ? 'done' : isLate(r) ? 'late' : 'open');
  const RR = { ok: '複驗合格', ng: '複驗不合格' };
  const phCount = (ph, k) => ((ph || {})[k] || []).length;

  // 本工地所有缺失
  function rows() {
    const out = [];
    st.forms.forEach(f => {
      const t = st.tpl.templates[f.template];
      if (!t) return;
      const base = { f, form: shortName(t.title), inspect: t.kind === 'inspect', location: f.location || '', date: f.date || '' };
      f.marks.forEach((m, i) => {
        if (m !== 'x') return;
        const x = (f.fix || {})[i] || {};
        out.push({ ...base, key: String(i), itemNo: i + 1, name: t.items[i][0], note: (f.notes || {})[i] || '', ...x });
      });
      (f.extras || []).forEach((x, j) => {
        if (x.mark !== 'x') return;
        out.push({ ...base, key: 'x' + j, itemNo: t.items.length + j + 1, name: x.name || x.std || '', note: x.note || '',
          no: x.no, vendor: x.vendor, due: x.due, done: x.done, ph: x.ph, nt: x.nt, ntd: x.ntd, rd: x.rd, rr: x.rr });
      });
    });
    // 編號順序（沒有編號的放最後：舊資料下次儲存才會排號）
    return out.sort((a, b) => (a.no || '~').localeCompare(b.no || '~') || a.date.localeCompare(b.date));
  }
  function filtered(all) {
    const q = st.q.trim().toLowerCase();
    return all.filter(r => {
      const s = stateOf(r);
      if (st.status === 'open' && s === 'done') return false;
      if (st.status === 'late' && s !== 'late') return false;
      if (st.status === 'done' && s !== 'done') return false;
      if (st.vendor === '-' ? r.vendor : st.vendor && r.vendor !== st.vendor) return false;
      if (st.year && !(r.no || r.date).startsWith(st.year)) return false;
      if (q && ![r.no, r.nt, r.form, r.name, r.note, r.location, r.vendor].some(v => String(v || '').toLowerCase().includes(q))) return false;
      return true;
    });
  }
  const vendors = () => (S().siteVendors && S().siteVendors()) || [];

  /* ---------- 畫面 ---------- */
  function headHTML(all) {
    const open = all.filter(r => !closed(r)).length, late = all.filter(isLate).length, done = all.length - open;
    const years = [...new Set(all.map(r => (r.no || r.date).slice(0, 4)).filter(Boolean))].sort().reverse();
    const vs = [...new Set([...vendors(), ...all.map(r => r.vendor).filter(Boolean)])];
    return `
      <div class="df-head">
        <h2>缺失改善追蹤</h2>
        <span class="sk-project">${esc(S().projectName())}</span>
      </div>
      <div class="df-sum">
        <span class="df-sum-open">未改善 <b>${open}</b> 項</span>
        <span class="df-sum-late ${late ? 'on' : ''}">已逾期 <b>${late}</b> 項</span>
        <span class="df-sum-done">已改善 <b>${done}</b> 項</span>
      </div>
      <div class="df-bar">
        <div class="df-status" role="group" aria-label="狀態">${STATUS.map(([k, label]) =>
          `<button type="button" class="${st.status === k ? 'on' : ''}" data-status="${k}" aria-pressed="${st.status === k}">${label}</button>`).join('')}</div>
        <select data-filter="vendor" aria-label="負責廠商">
          <option value="">全部廠商</option>
          <option value="-" ${st.vendor === '-' ? 'selected' : ''}>未指定廠商</option>
          ${vs.map(v => `<option ${st.vendor === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}
        </select>
        <select data-filter="year" aria-label="年份">
          <option value="">全部年份</option>
          ${years.map(y => `<option ${st.year === y ? 'selected' : ''}>${y}</option>`).join('')}
        </select>
        <input type="search" data-filter="q" value="${esc(st.q)}" placeholder="搜尋編號、位置、項目…" aria-label="搜尋缺失" />
        <span class="df-bar-btns">
          <button type="button" class="sk-btn" data-act="vendors">廠商名單</button>
          <button type="button" class="sk-btn" data-act="notice">改善通知單</button>
          <button type="button" class="sk-btn sk-btn-primary" data-act="print">列印一覽表</button>
        </span>
      </div>`;
  }
  function cardHTML(r) {
    const s = stateOf(r);
    const vs = vendors();
    const opts = r.vendor && !vs.includes(r.vendor) ? [...vs, r.vendor] : vs;
    const tag = r.rr === 'ng' ? '複驗不合格，待再改善' : { open: '待改善', late: '已逾期', done: `已改善 ${ymd(r.done)}` }[s];
    const at = `data-id="${esc(r.f.id)}" data-key="${esc(r.key)}"`;
    const bulk = r.vendor ? rows().filter(x => x.f.id === r.f.id && x.key !== r.key && !x.vendor && !closed(x)).length : 0;
    return `
      <li class="df-card is-${s}">
        <div class="df-top">
          <b class="df-no">${esc(r.no || '（儲存後編號）')}</b>
          <span class="df-tag">${tag}</span>
          ${r.nt ? `<span class="df-nt">${esc(r.nt)}</span>` : ''}
        </div>
        <div class="df-name">${esc(r.form)}・第 ${r.itemNo} 項　${esc(r.name)}</div>
        <div class="df-meta">
          <span>${esc(r.location || '未填位置')}</span>
          <span>檢查 ${ymd(r.date) || '—'}</span>
          <span>前 ${phCount(r.ph, 'b')}・中 ${phCount(r.ph, 'm')}・後 ${phCount(r.ph, 'a')}</span>
        </div>
        ${r.note ? `<div class="df-note">缺失情形：${esc(r.note)}</div>` : ''}
        <div class="df-edit">
          <label>負責廠商<select data-df="vendor" ${at}>
            <option value="">未指定</option>
            ${opts.map(o => `<option ${o === r.vendor ? 'selected' : ''}>${esc(o)}</option>`).join('')}
          </select></label>
          ${bulk ? `<button type="button" class="sk-btn" data-act="vendor-all" ${at}>套用到本表（${bulk}）</button>` : ''}
          <label>改善期限<input type="date" data-df="due" ${at} value="${esc(r.due || '')}" /></label>
          <label class="sk-check"><input type="checkbox" data-df="toggle" ${at} ${r.done ? 'checked' : ''} />已改善</label>
          ${r.done ? `<label>改善完成<input type="date" data-df="done" ${at} value="${esc(r.done)}" /></label>
          <label>複驗<select data-df="rr" ${at}>
            <option value="">未複驗</option>
            ${Object.entries(RR).map(([k, v]) => `<option value="${k}" ${r.rr === k ? 'selected' : ''}>${v.slice(2)}</option>`).join('')}
          </select></label>
          ${r.rr ? `<label>複驗日期<input type="date" data-df="rd" ${at} value="${esc(r.rd || '')}" /></label>` : ''}` : ''}
        </div>
        <button type="button" class="df-open" data-act="open" ${at}>開啟${r.inspect ? '查驗表' : '檢查表'}（拍改善照片）→</button>
      </li>`;
  }
  function listHTML() {
    if (st.error) return `<div class="sk-empty">${esc(st.error)}</div>`;
    if (!st.tpl) return '<div class="sk-empty">載入中…</div>';
    const all = rows();
    const list = filtered(all);
    const noVendor = !vendors().length;
    return headHTML(all) +
      (noVendor && all.length ? `<div class="df-hint">還沒有廠商名單：按「廠商名單」先輸入這個工地的協力廠商，就能替每筆缺失選負責廠商。</div>` : '') +
      `<div class="df-msg" hidden></div>` +
      (list.length ? `<ul class="df-list">${list.map(cardHTML).join('')}</ul>`
        : `<div class="sk-empty">${all.length ? '沒有符合條件的缺失' : '目前沒有缺失。自主檢查表、查驗紀錄表打 ✕ 的項目會自動出現在這裡。'}</div>`);
  }
  function vendorsDlgHTML(msg = '') {
    const editable = S().canEditVendors && S().canEditVendors();
    return `
      <div class="sk-dlg-head">
        <div class="sk-dlg-title"><h3>廠商名單（${esc(S().projectName())}）</h3></div>
        <button type="button" class="sk-dlg-x" data-act="vendors-close" aria-label="關閉"><svg class="bk-i" aria-hidden="true"><use href="#i-close"/></svg></button>
      </div>
      <div class="sk-dlg-body df-vendors">
        ${editable ? `
          <p>一行輸入一家協力廠商，選「負責廠商」時就從這份名單挑，避免打錯字、方便統計。</p>
          <textarea rows="10" data-vendors aria-label="廠商名單" placeholder="例如：\n○○鋼筋行\n○○模板工程行\n○○水電行">${esc(vendors().join('\n'))}</textarea>
          <div class="df-vmsg" ${msg ? '' : 'hidden'}>${esc(msg)}</div>
          <div class="df-vbtns">
            <button type="button" class="sk-btn" data-act="vendors-close">取消</button>
            <button type="button" class="sk-btn sk-btn-primary" data-act="vendors-save">儲存名單</button>
          </div>` : `
          <p>廠商名單由管理者設定。</p>
          <ul>${vendors().map(v => `<li>${esc(v)}</li>`).join('') || '<li>（還沒有名單）</li>'}</ul>`}
      </div>`;
  }

  /* ---------- 缺失改善通知單：依廠商開立，同一張的缺失共用編號 2026-通-003（依通知日期的年份） ---------- */
  const nst = { vendor: '', date: '', due: '', sel: new Set() };
  const rowId = r => `${r.f.id}|${r.key}`;
  const openRows = () => rows().filter(r => !closed(r));
  function nextNotice(date) {
    const y = (date || today()).slice(0, 4);
    const used = rows().map(r => /^(\d{4})-通-(\d+)$/.exec(r.nt || '')).filter(m => m && m[1] === y).map(m => +m[2]);
    return `${y}-通-${String(Math.max(0, ...used) + 1).padStart(3, '0')}`;
  }
  // 已開立的通知單 [{nt, ntd, vendor, list}]，新的在上
  function notices() {
    const map = new Map();
    rows().forEach(r => {
      if (!r.nt) return;
      if (!map.has(r.nt)) map.set(r.nt, { nt: r.nt, ntd: r.ntd || '', vendor: r.vendor || '', list: [] });
      map.get(r.nt).list.push(r);
    });
    return [...map.values()].sort((a, b) => b.nt.localeCompare(a.nt));
  }
  // 換廠商時：預設勾還沒開過通知單的缺失
  function pickVendor(v) {
    nst.vendor = v;
    nst.sel = new Set(openRows().filter(r => r.vendor === v && !r.nt).map(rowId));
  }
  function noticeDlgHTML(msg = '') {
    const open = openRows();
    const vs = [...new Set(open.map(r => r.vendor).filter(Boolean))];
    if (!vs.includes(nst.vendor)) pickVendor(vs[0] || '');
    const list = open.filter(r => r.vendor === nst.vendor);
    const noVendor = open.filter(r => !r.vendor).length;
    const old = notices();
    return `
      <div class="sk-dlg-head">
        <div class="sk-dlg-title"><h3>缺失改善通知單</h3></div>
        <button type="button" class="sk-dlg-x" data-act="n-close" aria-label="關閉"><svg class="bk-i" aria-hidden="true"><use href="#i-close"/></svg></button>
      </div>
      <div class="sk-dlg-body df-notice">
        <h4>開立新通知單</h4>
        ${vs.length ? `
          <p>選廠商、勾要通知的缺失（預設勾還沒開過通知單的），開立後自動編號，可列印或存 PDF 給廠商簽收。</p>
          <div class="df-ngrid">
            <label>受通知廠商<select data-n="vendor">${vs.map(v => `<option ${v === nst.vendor ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
            <label>通知日期<input type="date" data-n="date" value="${esc(nst.date)}" /></label>
            <label>改善期限<input type="date" data-n="due" value="${esc(nst.due)}" /></label>
          </div>
          <small class="df-nhint">改善期限只會套用到還沒填期限的項目，可空白。</small>
          <ul class="df-nlist">${list.map(r => `
            <li><label class="sk-check"><input type="checkbox" data-nsel="${esc(rowId(r))}" ${nst.sel.has(rowId(r)) ? 'checked' : ''} />
              <span><b>${esc(r.no || '')}</b>　${esc(r.form)}・${esc(r.name)}<br>
              <small>${esc(r.location || '未填位置')}${r.due ? `　期限 ${ymd(r.due)}` : ''}${r.nt ? `　已開過 ${esc(r.nt)}` : ''}</small></span></label></li>`).join('')}
          </ul>
          ${noVendor ? `<small class="df-nhint">另有 ${noVendor} 項缺失還沒指定負責廠商，不會出現在這裡。</small>` : ''}
          <div class="df-vmsg" ${msg ? '' : 'hidden'}>${esc(msg)}</div>
          <div class="df-vbtns"><button type="button" class="sk-btn sk-btn-primary" data-act="n-issue">開立 ${esc(nextNotice(nst.date))} 並預覽</button></div>`
        : `<p>目前沒有「已指定負責廠商、還沒改善」的缺失。${noVendor ? `有 ${noVendor} 項缺失還沒指定負責廠商，請先在清單上替缺失選負責廠商。` : ''}</p>`}
        <h4>已開立的通知單</h4>
        ${old.length ? `<ul class="df-nold">${old.map(g => `
          <li><span><b>${esc(g.nt)}</b>　${esc(g.vendor)}　${ymd(g.ntd)}<br><small>共 ${g.list.length} 項，已改善 ${g.list.filter(closed).length} 項</small></span>
            <button type="button" class="sk-btn" data-act="n-view" data-nt="${esc(g.nt)}">預覽</button></li>`).join('')}</ul>`
          : '<p>還沒有開過通知單。</p>'}
      </div>`;
  }
  const companyOf = () => ((S().companyName && S().companyName()) || (st.tpl && st.tpl.company) || '').split('').join(' ');
  function noticePaperHTML(nt) {
    const g = notices().find(x => x.nt === nt);
    if (!g) return '';
    const list = g.list.sort((a, b) => (a.no || '~').localeCompare(b.no || '~'));
    const dues = [...new Set(list.map(r => r.due).filter(Boolean))].sort();
    return `<div class="pp-doc"><div class="pp-content pp-lang-zh df-pp">
      <div class="pp-company">${esc(companyOf())}</div>
      <div class="pp-title">缺失改善通知單</div>
      <table class="pp-table pp-info">
        <colgroup><col style="width:16%"><col style="width:34%"><col style="width:16%"><col style="width:34%"></colgroup>
        <tr><th>工程名稱</th><td colspan="3">${esc(S().projectName())}</td></tr>
        <tr><th>通知單編號</th><td>${esc(nt)}</td><th>通知日期</th><td>${ymd(g.ntd)}</td></tr>
        <tr><th>受通知廠商</th><td>${esc(g.vendor)}</td><th>改善期限</th><td>${dues.length === 1 ? ymd(dues[0]) : dues.length ? '如下表各項' : ''}</td></tr>
      </table>
      <p class="df-pp-text">貴公司施作的下列項目，經本工地自主檢查發現缺失，請於改善期限內完成改善，並拍攝改善前、中、後照片回報，以利辦理複驗。</p>
      <table class="pp-table pp-items df-pp-table">
        <colgroup><col style="width:5%"><col style="width:12%"><col style="width:24%"><col style="width:11%"><col style="width:19%"><col style="width:10%"><col style="width:10%"><col style="width:9%"></colgroup>
        <tr class="pp-head"><th>項次</th><th>缺失編號</th><th>檢查表／缺失項目</th><th>位置</th><th>缺失情形</th><th>改善期限</th><th>改善完成</th><th>複驗</th></tr>
        ${list.map((r, n) => `
        <tr class="pp-item">
          <td class="pp-name">${n + 1}</td>
          <td class="pp-name df-pp-date">${esc(r.no || '')}</td>
          <td>${esc(r.form)}・${r.itemNo}<br>${esc(r.name)}</td>
          <td>${esc(r.location)}</td>
          <td>${esc(r.note)}</td>
          <td class="pp-name df-pp-date">${ymd(r.due)}</td>
          <td class="pp-name df-pp-date">${ymd(r.done)}</td>
          <td class="pp-name df-pp-date">${r.rr ? `${RR[r.rr].slice(2)}${r.rd ? `<br>${ymd(r.rd)}` : ''}` : ''}</td>
        </tr>`).join('')}
      </table>
      <div class="pp-signs df-pp-signs">
        <div>開立人（工地主任）：<span class="pp-sign-blank"></span></div>
        <div>廠商簽收：<span class="pp-sign-blank"></span></div>
        <div>複驗人員：<span class="pp-sign-blank"></span></div>
      </div>
    </div></div>`;
  }
  const fileName = (...parts) => parts.filter(Boolean).join('_').replace(/[\\/:*?"<>|]/g, '-') + '.pdf';

  /* ---------- 列印：缺失改善追蹤一覽表 ---------- */
  function paperHTML() {
    const all = rows();
    const list = filtered(all);
    const company = companyOf();
    const cond = [
      `狀態：${STATUS.find(([k]) => k === st.status)[1]}`,
      `廠商：${st.vendor === '-' ? '未指定' : st.vendor || '全部'}`,
      st.year ? `年份：${st.year}` : '',
      st.q.trim() ? `搜尋：${st.q.trim()}` : '',
    ].filter(Boolean).join('　');
    const open = list.filter(r => !closed(r)).length, late = list.filter(isLate).length;
    return `<div class="pp-doc"><div class="pp-content pp-lang-zh df-pp">
      <div class="pp-company">${esc(company)}</div>
      <div class="pp-title">缺失改善追蹤一覽表</div>
      <table class="pp-table pp-info">
        <colgroup><col style="width:16%"><col style="width:44%"><col style="width:14%"><col style="width:26%"></colgroup>
        <tr><th>工程名稱</th><td>${esc(S().projectName())}</td><th>列印日期</th><td>${ymd(today())}</td></tr>
        <tr><th>篩選條件</th><td colspan="3">${esc(cond)}</td></tr>
        <tr><th>統計</th><td colspan="3">共 ${list.length} 項：未改善 ${open} 項（已逾期 ${late} 項）、已改善 ${list.length - open} 項</td></tr>
      </table>
      <table class="pp-table pp-items df-pp-table">
        <colgroup><col style="width:12%"><col style="width:21%"><col style="width:9%"><col style="width:11%"><col style="width:15%"><col style="width:10%"><col style="width:11%"><col style="width:11%"></colgroup>
        <tr class="pp-head"><th>缺失編號<br>通知單</th><th>檢查表／缺失項目</th><th>位置</th><th>檢查日期</th><th>缺失情形</th><th>負責廠商</th><th>改善期限</th><th>改善完成<br>複驗</th></tr>
        ${list.map(r => `
        <tr class="pp-item">
          <td class="pp-name df-pp-date">${esc(r.no || '')}${r.nt ? `<br>${esc(r.nt)}` : ''}</td>
          <td>${esc(r.form)}・${r.itemNo}<br>${esc(r.name)}</td>
          <td>${esc(r.location)}</td>
          <td class="pp-name df-pp-date">${ymd(r.date)}</td>
          <td>${esc(r.note)}</td>
          <td>${esc(r.vendor || '')}</td>
          <td class="pp-name df-pp-date">${ymd(r.due)}${isLate(r) ? '<br><b>逾期</b>' : ''}</td>
          <td class="pp-name df-pp-date">${ymd(r.done)}${r.rr ? `<br>${RR[r.rr]}${r.rd ? `<br>${ymd(r.rd)}` : ''}` : ''}</td>
        </tr>`).join('') || '<tr><td colspan="8" class="pp-name">沒有符合條件的缺失</td></tr>'}
      </table>
      <div class="pp-signs">
        <div>工地負責人（或工地主任）簽名：<span class="pp-sign-blank"></span></div>
        <div>品管人員簽名：<span class="pp-sign-blank"></span></div>
      </div>
    </div></div>`;
  }

  registerPage('defects', {
    render: () => `
      <div class="self-check df-page">
        <section class="sk-panel"><div id="dfBody">${listHTML()}</div></section>
        <dialog class="sk-dialog df-vdlg" id="dfVendors" aria-label="廠商名單"></dialog>
        <dialog class="sk-dialog df-ndlg" id="dfNotice" aria-label="缺失改善通知單"></dialog>
        <dialog class="sk-preview" id="dfPreview" aria-label="預覽"></dialog>
      </div>`,
    mount(el) {
      const body = el.querySelector('#dfBody');
      const vDlg = el.querySelector('#dfVendors');
      const nDlg = el.querySelector('#dfNotice');
      const pv = el.querySelector('#dfPreview');
      Object.assign(st, { tpl: null, forms: [], error: null });
      const refresh = () => {
        const y = window.scrollY;
        body.innerHTML = listHTML();
        window.scrollTo(0, y);
      };
      const msg = text => {
        const m = body.querySelector('.df-msg');
        if (m) { m.textContent = text; m.hidden = !text; }
      };
      const bulkVendor = async btn => {
        const r = rows().find(x => x.f.id === btn.dataset.id && x.key === btn.dataset.key);
        if (!r || !r.vendor) { msg('請先選負責廠商。'); return; }
        const targets = rows().filter(x => x.f.id === r.f.id && x.key !== r.key && !x.vendor && !closed(x));
        if (!targets.length) { msg('這張表沒有其他未指定廠商的缺失。'); return; }
        if (!btn.dataset.sure) {
          btn.dataset.sure = '1';
          btn.textContent = `確定套用 ${targets.length} 筆？`;
          msg(`再按一次，會把「${r.vendor}」套用到這張表其他 ${targets.length} 筆未指定廠商的缺失。`);
          return;
        }
        btn.disabled = true;
        const label = btn.textContent;
        let done = 0, skipped = 0;
        try {
          for (const x of targets) {
            btn.textContent = `套用中 ${done + skipped + 1}／${targets.length}…`;
            try {
              const saved = await S().updateFix(r.f.id, x.key, { vendor: r.vendor }, { onlyIfUnassigned: true });
              st.forms = st.forms.map(f => (f.id === saved.id ? saved : f));
              done += 1;
            } catch (err) {
              if (err.status !== 409) throw err;
              skipped += 1; // 別的分頁剛指定了廠商或已改善：不覆蓋
            }
          }
          if (skipped) st.forms = await S().listForms();
          refresh();
          msg(`已套用到 ${done} 筆缺失。${skipped ? `另有 ${skipped} 筆已在別處指定廠商或已改善，沒有更動。` : ''}`);
        } catch (err) {
          refresh();
          msg(`已套用 ${done}／${targets.length} 筆；第 ${done + skipped + 1} 筆沒有存到：${err.message}`);
        } finally {
          if (btn.isConnected) { btn.disabled = false; btn.textContent = label; }
        }
      };
      (async () => {
        try {
          const [tpl, list] = await Promise.all([S().templates(), S().listForms()]);
          st.tpl = tpl;
          st.forms = list;
        } catch (e) {
          st.error = `無法載入：${e.message}`;
        }
        refresh();
      })();

      body.addEventListener('click', e => {
        const sb = e.target.closest('[data-status]');
        if (sb) { st.status = sb.dataset.status; pref.set('df-status', st.status); refresh(); return; }
        const a = e.target.closest('[data-act]');
        if (!a) return;
        if (a.dataset.act === 'vendor-all') { bulkVendor(a); return; }
        if (a.dataset.act === 'open') {
          window.SK_OPEN = { id: a.dataset.id, key: a.dataset.key };
          const t = (st.forms.find(f => f.id === a.dataset.id) || {}).template;
          location.hash = (st.tpl.templates[t] || {}).kind === 'inspect' ? '#/inspect' : '#/self-check';
        }
        if (a.dataset.act === 'vendors') {
          vDlg.innerHTML = vendorsDlgHTML();
          vDlg.showModal();
        }
        if (a.dataset.act === 'print') {
          openPreview({ title: '缺失改善追蹤一覽表', sub: '依目前的篩選條件列出', html: paperHTML(),
            name: fileName('缺失改善追蹤一覽表', S().projectName(), today()) });
        }
        if (a.dataset.act === 'notice') {
          Object.assign(nst, { date: today(), due: '' });
          pickVendor(nst.vendor);
          nDlg.innerHTML = noticeDlgHTML();
          nDlg.showModal();
        }
      });
      const showNotice = nt => {
        const g = notices().find(x => x.nt === nt);
        openPreview({ title: `缺失改善通知單 ${nt}`, sub: g ? g.vendor : '', html: noticePaperHTML(nt),
          name: fileName('缺失改善通知單', nt, g && g.vendor) });
      };
      nDlg.addEventListener('click', async e => {
        const a = e.target.closest('[data-act]');
        if (!a) return;
        if (a.dataset.act === 'n-close') nDlg.close();
        if (a.dataset.act === 'n-view') { nDlg.close(); showNotice(a.dataset.nt); }
        if (a.dataset.act === 'n-issue') {
          const sel = openRows().filter(r => r.vendor === nst.vendor && nst.sel.has(rowId(r)));
          if (!sel.length) { nDlg.innerHTML = noticeDlgHTML('請至少勾一項缺失'); return; }
          if (!nst.date) { nDlg.innerHTML = noticeDlgHTML('請填通知日期'); return; }
          const nt = nextNotice(nst.date);
          a.disabled = true;
          a.textContent = '開立中…';
          try {
            for (const r of sel) { // 一筆一筆存（可能分在好幾張檢查表）
              const saved = await S().updateFix(r.f.id, r.key, { nt, ntd: nst.date, ...(nst.due && !r.due ? { due: nst.due } : {}) });
              st.forms = st.forms.map(f => (f.id === saved.id ? saved : f));
            }
          } catch (err) {
            refresh();
            nDlg.innerHTML = noticeDlgHTML(`沒有全部存到：${err.message}（已存的項目已列入 ${nt}）`);
            return;
          }
          nDlg.close();
          refresh();
          showNotice(nt);
        }
      });
      nDlg.addEventListener('change', e => {
        const t = e.target;
        if (t.dataset.nsel) { t.checked ? nst.sel.add(t.dataset.nsel) : nst.sel.delete(t.dataset.nsel); return; }
        if (t.dataset.n === 'vendor') pickVendor(t.value);
        else if (t.dataset.n) nst[t.dataset.n] = t.value;
        else return;
        const y = nDlg.querySelector('.sk-dlg-body').scrollTop;
        nDlg.innerHTML = noticeDlgHTML();
        nDlg.querySelector('.sk-dlg-body').scrollTop = y;
      });
      body.addEventListener('input', e => {
        const t = e.target;
        if (t.dataset.filter === 'q') {
          st.q = t.value;
          const pos = t.selectionStart;
          refresh();
          const q = body.querySelector('[data-filter="q"]');
          q.focus();
          try { q.setSelectionRange(pos, pos); } catch (err) {}
        }
      });
      body.addEventListener('change', async e => {
        const t = e.target;
        if (t.dataset.filter === 'vendor' || t.dataset.filter === 'year') { st[t.dataset.filter] = t.value; refresh(); return; }
        if (!t.dataset.df) return;
        const r = rows().find(x => x.f.id === t.dataset.id && x.key === t.dataset.key) || {};
        const patch = t.dataset.df === 'toggle' ? { done: t.checked ? today() : '' }
          : t.dataset.df === 'rr' ? { rr: t.value, rd: t.value ? r.rd || today() : '' } // 選了複驗結果，複驗日期預設今天
          : { [t.dataset.df]: t.value };
        t.disabled = true;
        try {
          const saved = await S().updateFix(t.dataset.id, t.dataset.key, patch);
          st.forms = st.forms.map(f => (f.id === saved.id ? saved : f));
          refresh();
        } catch (err) {
          t.disabled = false;
          msg(`沒有存到：${err.message}`);
        }
      });

      vDlg.addEventListener('click', async e => {
        const a = e.target.closest('[data-act]');
        if (!a) return;
        if (a.dataset.act === 'vendors-close') vDlg.close();
        if (a.dataset.act === 'vendors-save') {
          const list = vDlg.querySelector('[data-vendors]').value.split('\n').map(s => s.trim()).filter(Boolean);
          a.disabled = true;
          try {
            await S().setVendors(list);
            vDlg.close();
            refresh();
          } catch (err) {
            vDlg.innerHTML = vendorsDlgHTML(err.message);
          }
        }
      });

      // 預覽：A4 紙寬，螢幕較窄時用 transform 等比例縮小（與自主檢查表相同，不用 CSS zoom）
      function fitPaper() {
        const wrap = pv.querySelector('.sk-pv-wrap');
        const paper = pv.querySelector('.sk-paper');
        if (!wrap || !paper) return;
        paper.style.transform = paper.style.transformOrigin = paper.style.marginLeft = paper.style.marginBottom = '';
        const scale = Math.min(1, (wrap.clientWidth - 24) / paper.offsetWidth);
        if (scale >= 1) return;
        paper.style.transformOrigin = 'top left';
        paper.style.transform = `scale(${scale.toFixed(4)})`;
        paper.style.marginLeft = `${(wrap.clientWidth - paper.offsetWidth * scale) / 2 - 12}px`;
        paper.style.marginBottom = `${-paper.offsetHeight * (1 - scale)}px`;
      }
      let pdfName = '';
      function openPreview({ title, sub, html, name }) {
        pdfName = name;
        pv.innerHTML = `
          <div class="sk-pv-bar">
            <button type="button" class="sk-btn" data-pv="back">關閉</button>
            <div class="sk-pv-title"><b>預覽：${esc(title)}</b><span>${esc(sub)}</span></div>
            <button type="button" class="sk-btn" data-pv="print">列印</button>
            <button type="button" class="sk-btn sk-btn-primary" data-pv="pdf">下載 PDF</button>
          </div>
          <div class="sk-pv-msg" hidden></div>
          <div class="sk-pv-wrap"><div class="sk-paper">${html}</div></div>`;
        pv.showModal();
        fitPaper();
      }
      window.addEventListener('resize', () => { if (pv.open) fitPaper(); });
      pv.addEventListener('click', async e => {
        const b = e.target.closest('[data-pv]');
        if (!b) return;
        const m = pv.querySelector('.sk-pv-msg');
        m.hidden = true;
        if (b.dataset.pv === 'back') pv.close();
        if (b.dataset.pv === 'print') window.SelfCheckPrint.print(pv.querySelector('.sk-paper'));
        if (b.dataset.pv === 'pdf') {
          b.disabled = true;
          b.textContent = '產生中…';
          try {
            const r = await window.SelfCheckPrint.downloadPdf(pv.querySelector('.pp-doc'), pdfName);
            if (r === 'hint') {
              m.textContent = '這個瀏覽器不支援直接下載。請點右上角「⋯」→「在瀏覽器開啟」後再試，或改用電腦。';
              m.hidden = false;
            } else if (r === 'share') {
              m.textContent = '已開啟分享面板。';
              m.hidden = false;
            } else if (r === 'aborted') {
              m.hidden = true;
            } else {
              m.textContent = '已下載 PDF。';
              m.hidden = false;
            }
          } catch (err) {
            m.textContent = err.message;
            m.hidden = false;
          }
          b.disabled = false;
          b.textContent = '下載 PDF';
        }
      });
    },
  });
})();
