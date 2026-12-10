/*! © 2026 黃柏偉 版權所有 All rights reserved. 未經書面同意，不得重製、改作或散布。 */
/**
 * 工地每日紀錄（簡易日誌，2026-12-06；#/site-diary，跟著上方工地選單，所有人都能用、不需要標單）
 * 和公共工程的「施工日誌」（daily-log.js，要匯入標單、限定開放）分開。
 * 資料來源 window.SD_STORE（主網站 js/server-store.js；離線版 offline-store.js）：
 *   list() → 這個工地每天的紀錄、getLog、saveLog、deleteLog、addPhoto(blob) → 照片 id、fileURL(id)、canDelete、userName、projectName、companyName
 * 每天一筆：日期、天氣（上午／下午、停工與原因）、出工（工種＋人數）、機具（名稱＋數量）、今日施作項目、異常與待處理、明日預定、照片（最多 20 張）、填寫人。
 *   工種、機具名稱：記住這個工地用過的（從以前的紀錄整理），下次直接點選。
 *   照片：在手機上先縮成長邊 1600px 的 JPEG（約 0.3～0.6MB）再存；按「儲存」才上傳。
 * 「存到手機相簿」：開啟紀錄時先把照片讀成檔案（p.blob），按下時馬上開分享選單（iPhone 規定不能先等待），在選單點「儲存影像」。
 * 輸出：區間列印／PDF（A4，每天一頁，照片附在當天後面，共用 SelfCheckPrint.print／downloadPdf）、匯出 Excel（SheetJS）。
 * 關閉填寫視窗時有未儲存內容要再確認一次；刪除要按兩次（不用 confirm()，LINE 內建瀏覽器會擋）。
 */
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const nl = s => esc(s).replace(/\n/g, '<br>');
  const icon = name => `<svg class="bk-i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const S = () => window.SD_STORE;
  const WEEK = '日一二三四五六';
  const WEATHER = ['晴', '多雲', '陰', '雨', '大雨', '颱風'];
  const STOPS = [['', '正常施工'], ['am', '上午停工'], ['pm', '下午停工'], ['all', '全天停工']];
  const STOP_LABEL = Object.fromEntries(STOPS);
  const LABOR_HINT = ['模板工', '鋼筋工', '泥作工', '水電工', '粗工', '鐵工', '油漆工', '防水工'];
  const EQUIP_HINT = ['挖土機', '吊車', '混凝土泵浦車', '預拌車', '發電機', '高空作業車'];
  const MAX_PHOTOS = 20;
  // 「存到手機相簿」：網頁不能直接寫入相簿，改用手機的分享選單（iPhone 點「儲存影像」）；不支援分享檔案的瀏覽器不顯示按鈕
  const canShareImg = (() => {
    try { return !!(navigator.canShare && navigator.canShare({ files: [new File([''], 'a.jpg', { type: 'image/jpeg' })] })); } catch (e) { return false; }
  })();
  // 「下載照片」：安卓手機與電腦可以直接下載到「下載」資料夾；iPhone／iPad 下載只會開新分頁，不顯示
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const canDownload = !isIOS;
  const PHOTO_EDGE = 1600;
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const weekday = d => WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()];
  const roc = d => { const [y, m, dd] = d.split('-').map(Number); return `${y - 1911} 年 ${m} 月 ${dd} 日（${weekday(d)}）`; };
  const num = v => { const x = Number(v); return v === '' || v === null || v === undefined || Number.isNaN(x) ? 0 : x; };
  const total = rows => (rows || []).reduce((s, r) => s + num(r.n), 0);
  const fmtN = n => (Math.round(n * 10) / 10).toLocaleString('zh-TW');
  const weatherText = w => {
    w = w || {};
    const t = w.am && w.pm && w.am !== w.pm ? `上午${w.am}／下午${w.pm}` : (w.am || w.pm || '');
    return t;
  };
  const rowsText = (rows, unit) => (rows || []).map(r => `${r.name}${r.n !== null && r.n !== undefined && r.n !== '' ? ` ${fmtN(num(r.n))}${unit}` : ''}`).join('、');

  let root, edDlg, pvDlg, rgDlg;
  let logs = null;   // 這個工地的紀錄（日期由舊到新）
  let listMsg = '';  // 清單頁的頁內訊息（開啟紀錄失敗等；不用 alert，LINE 內建瀏覽器會擋）
  let showAll = false;
  let ed = null;     // 填寫中 {draft, orig, ask, msg, delAsk, busy}
  let rg = null;     // 區間 {from, to}

  async function reload() { logs = await S().list(); }

  // 這個工地用過的工種／機具（用得多的排前面），沒用過時給常見的
  function known(field) {
    const m = new Map();
    for (const l of logs || []) for (const r of l[field] || []) if (r.name) m.set(r.name, (m.get(r.name) || 0) + 1);
    const list = [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    for (const h of field === 'labor' ? LABOR_HINT : EQUIP_HINT) if (!list.includes(h)) list.push(h);
    return list;
  }

  /* ---------- 主畫面 ---------- */
  function draw() {
    if (!logs) { root.innerHTML = '<div class="sk-empty">載入中…</div>'; return; }
    const t = today();
    const desc = [...logs].reverse();
    const shown = showAll ? desc : desc.slice(0, 30);
    root.innerHTML = `
      <div class="sd-head">
        <h2>工地每日紀錄</h2>
        <p class="sd-hint">${esc(S().projectName())}　・每天記天氣、出工、機具、做了什麼、照片，月底一次印出或匯出 Excel。</p>
      </div>
      ${listMsg ? `<div class="sk-pv-msg">${esc(listMsg)}</div>` : ''}
      <div class="sd-new">
        <label>日期 <input type="date" id="sdNewDate" value="${t}" /></label>
        <button type="button" class="sk-btn sk-btn-primary sd-big" data-act="new">${icon('edit')}寫這天的紀錄</button>
        ${logs.length ? `<span class="sd-new-more">
          <button type="button" class="sk-btn" data-act="range">${icon('print')}區間列印／PDF</button>
          <button type="button" class="sk-btn" data-act="excel">${icon('excel')}匯出 Excel</button></span>` : ''}
      </div>
      <div class="sd-list">
        ${shown.length ? shown.map(l => {
          const n = total(l.labor);
          const w = l.weather || {};
          return `<button type="button" class="sd-item" data-open="${esc(l.id)}">
            <span class="sd-item-date"><b>${esc(l.date.slice(5).replace('-', '/'))}</b><small>（${weekday(l.date)}）${esc(l.date.slice(0, 4))}</small></span>
            <span class="sd-item-mid">
              <span>${esc(weatherText(w) || '天氣未填')}${w.stop ? `<em class="sd-stop">${esc(STOP_LABEL[w.stop])}</em>` : ''}</span>
              <small>${esc((l.work || '').replace(/\s+/g, ' ').slice(0, 60)) || '（沒有寫施作項目）'}</small>
            </span>
            <span class="sd-item-end"><b>${n ? `${fmtN(n)} 人` : '—'}</b><small>${(l.photos || []).length ? `${l.photos.length}` : ''}${l.issues ? ` <span role="img" aria-label="有異常待處理">${icon('warn')}</span>` : ''}</small></span>
          </button>`;
        }).join('') : '<div class="sk-empty">還沒有紀錄。選日期後按「寫這天的紀錄」開始。</div>'}
        ${!showAll && desc.length > 30 ? `<button type="button" class="sk-btn sd-more" data-act="all">顯示全部 ${desc.length} 天</button>` : ''}
      </div>`;
  }

  async function onRootClick(e) {
    const b = e.target.closest('[data-act],[data-open]');
    if (!b) return;
    if (b.dataset.open) return openLog(b.dataset.open);
    const act = b.dataset.act;
    if (act === 'all') { showAll = true; return draw(); }
    if (act === 'range') return openRange('print');
    if (act === 'excel') return openRange('excel');
    if (act === 'new') {
      const d = root.querySelector('#sdNewDate').value;
      if (!d) return;
      const ex = logs.find(l => l.date === d);
      return ex ? openLog(ex.id) : openLog(null, d);
    }
  }

  /* ---------- 填寫 ---------- */
  let photoSeq = 0;
  function blankLog(date) {
    return {
      date, weather: { am: '', pm: '', stop: '', reason: '' }, labor: [], equip: [],
      work: '', issues: '', tomorrow: '', photos: [], by: S().userName() || '',
    };
  }
  async function openLog(id, date) {
    let log;
    if (id) {
      try { log = await S().getLog(id); } catch (err) { listMsg = `無法開啟：${err.message}`; draw(); return; }
    } else log = blankLog(date);
    listMsg = '';
    log = JSON.parse(JSON.stringify(log));
    log.weather = { am: '', pm: '', stop: '', reason: '', ...(log.weather || {}) };
    ['labor', 'equip'].forEach(f => { log[f] = (log[f] || []).map(r => ({ name: r.name || '', n: r.n === null || r.n === undefined ? '' : String(r.n) })); });
    log.photos = (log.photos || []).map(p => ({ f: p.f, t: p.t || '', url: '' }));
    ed = { draft: log, orig: '', ask: false, msg: '', delAsk: false, busy: false };
    ed.orig = sig();
    edDlg.innerHTML = edHTML();
    edDlg.setAttribute('aria-label', `工地每日紀錄填寫 ${log.date}`);
    edDlg.showModal();
    edDlg.querySelector('.sd-ed-body').scrollTop = 0;
    loadThumbs();
  }
  // 比對有沒有改過（照片只看 id、說明，不看暫時的網址）
  const sig = () => JSON.stringify({ ...ed.draft, photos: ed.draft.photos.map(p => [p.f || p.key, p.t]) });
  const dirty = () => !!ed && sig() !== ed.orig;

  const chips = (path, value, opts) => opts.map(([v, label]) =>
    `<button type="button" class="sd-chip ${value === v ? 'on' : ''}" data-chip="${path}" data-v="${esc(v)}">${esc(label)}</button>`).join('');
  function rowsHTML(field, unit) {
    const rows = ed.draft[field];
    const have = new Set(rows.map(r => r.name));
    const picks = known(field).filter(k => !have.has(k)).slice(0, 14);
    return `
      <datalist id="sdList-${field}">${known(field).map(k => `<option value="${esc(k)}">`).join('')}</datalist>
      ${rows.map((r, i) => `<div class="sd-row">
        <input class="sd-row-name" data-row="${field}:${i}:name" list="sdList-${field}" maxlength="30" value="${esc(r.name)}" placeholder="${field === 'labor' ? '工種' : '機具名稱'}" aria-label="${field === 'labor' ? '工種名稱' : '機具名稱'}" />
        <input class="sd-row-n" data-row="${field}:${i}:n" inputmode="decimal" maxlength="6" value="${esc(r.n)}" placeholder="0" aria-label="${unit === '人' ? '人數' : '數量'}" />
        <span class="sd-row-u">${unit}</span>
        <button type="button" class="sd-x" data-row-del="${field}:${i}" aria-label="刪除此列">${icon('trash')}</button>
      </div>`).join('')}
      ${picks.length ? `<div class="sd-picks"><small>點一下加入：</small>${picks.map(k => `<button type="button" class="sd-chip sd-pick" data-pick="${field}" data-v="${esc(k)}">${esc(k)}</button>`).join('')}</div>` : ''}
      <button type="button" class="sk-btn sd-add" data-row-add="${field}">${icon('plus')}其他${field === 'labor' ? '工種' : '機具'}</button>`;
  }
  function edHTML() {
    const d = ed.draft;
    const isNew = !d.id;
    const w = d.weather;
    const prev = (logs || []).filter(l => l.date < d.date && ((l.labor || []).length || (l.equip || []).length)).slice(-1)[0];
    return `
      <div class="sk-pv-bar">
        <button type="button" class="sk-btn" data-e="close">${icon('close')}關閉</button>
        <div class="sk-pv-title"><b>工地每日紀錄 <span data-live="date">${esc(d.date)}（${weekday(d.date)}）</span>${isNew ? '<span class="sd-tag">新的</span>' : ''}</b>
          <span data-live="head"></span></div>
        <button type="button" class="sk-btn" data-e="preview">預覽</button>
        <button type="button" class="sk-btn sk-btn-primary" data-e="save">儲存</button>
        <div class="sk-dlg-ask" ${ed.ask ? '' : 'hidden'}><span>還沒儲存，確定不儲存就關閉？</span>
          <div><button type="button" class="sk-btn sk-btn-danger" data-e="discard">不儲存，關閉</button><button type="button" class="sk-btn" data-e="stay">繼續填寫</button></div></div>
      </div>
      <div class="sk-pv-msg" ${ed.msg ? '' : 'hidden'}>${esc(ed.msg)}</div>
      <div class="sd-ed-body">
        <section class="sd-card">
          <label class="sd-field sd-date">日期<input type="date" data-f="date" value="${esc(d.date)}" /></label>
          <div class="sd-dupe" data-live="dupe"></div>
          <h3>天氣</h3>
          <div class="sd-wx"><span class="sd-wx-l">上午</span>${chips('weather.am', w.am, WEATHER.map(x => [x, x]))}</div>
          <div class="sd-wx"><span class="sd-wx-l">下午</span>${chips('weather.pm', w.pm, WEATHER.map(x => [x, x]))}</div>
          <div class="sd-wx sd-wx-stop">${chips('weather.stop', w.stop, STOPS)}</div>
          ${w.stop ? `<label class="sd-field">停工原因<input data-f="weather.reason" maxlength="100" value="${esc(w.reason)}" placeholder="例如：豪雨、颱風假、等待查驗、材料未到" /></label>` : ''}
        </section>

        <section class="sd-card">
          <h3>出工 <small data-live="labor"></small></h3>
          ${rowsHTML('labor', '人')}
          ${prev && !d.labor.length && !d.equip.length ? `<button type="button" class="sk-btn sd-copy" data-e="copy-prev">帶入 ${esc(prev.date.slice(5).replace('-', '/'))} 的出工與機具</button>` : ''}
        </section>

        <section class="sd-card">
          <h3>機具</h3>
          ${rowsHTML('equip', '台')}
        </section>

        <section class="sd-card">
          <label class="sd-ta"><b>今日施作項目</b><textarea data-f="work" rows="4" maxlength="3000" placeholder="例如：3F 柱牆鋼筋綁紮、2F 版模板拆除、B1 水電配管">${esc(d.work)}</textarea></label>
          <label class="sd-ta"><b>異常與待處理</b><textarea data-f="issues" rows="3" maxlength="3000" placeholder="例如：4F 鋼筋材料晚到半天；東側圍籬鬆脫待修">${esc(d.issues)}</textarea></label>
          <label class="sd-ta"><b>明日預定</b><textarea data-f="tomorrow" rows="2" maxlength="2000" placeholder="例如：3F 柱模板組立">${esc(d.tomorrow)}</textarea></label>
        </section>

        <section class="sd-card">
          <h3>照片 <small>${d.photos.length}／${MAX_PHOTOS} 張</small></h3>
          <div class="sd-photos">
            ${d.photos.map((p, i) => `<div class="sd-ph">
              <div class="sd-ph-img">${p.url ? `<img src="${esc(p.url)}" alt="照片 ${i + 1}" />` : '<span>載入中…</span>'}</div>
              <input data-ph-t="${i}" maxlength="60" value="${esc(p.t)}" placeholder="說明（可空白）" aria-label="照片 ${i + 1} 說明" />
              <button type="button" class="sd-x sd-ph-x" data-ph-del="${i}" aria-label="刪除照片">${icon('trash')}</button>
            </div>`).join('')}
          </div>
          ${d.photos.length < MAX_PHOTOS ? `<div class="sd-ph-btns">
            <button type="button" class="sk-btn" data-e="camera">拍照</button>
            <button type="button" class="sk-btn" data-e="album">選相簿照片</button>
          </div>` : '<p class="sd-hint">已經 20 張了，要加新的請先移除幾張。</p>'}
          ${d.photos.length && (canShareImg || canDownload) ? `<div class="sd-ph-btns">
            ${canShareImg ? `<button type="button" class="sk-btn sd-to-album" data-e="to-album">存到手機相簿（${d.photos.length} 張）</button>` : ''}
            ${canDownload ? `<button type="button" class="sk-btn sd-to-album" data-e="download">${icon('download')}下載照片（${d.photos.length} 張）</button>` : ''}
          </div>` : ''}
          <p class="sd-hint">照片會自動縮小（長邊 1600 像素），按「儲存」才會存起來；這裡拍的照片不會自動進手機相簿。
            ${canDownload ? '要留一份在手機：按「下載照片」，照片會存到「下載」資料夾（相簿 App 通常也看得到）；或先用手機相機拍，再按「選相簿照片」。'
              : canShareImg ? '要留一份在相簿：按「存到手機相簿」，在跳出的選單點「儲存影像」；或先用手機相機拍，再按「選相簿照片」。' : '要留原圖在相簿：先用手機相機拍，再按「選相簿照片」。'}
            請避開人臉與招牌。</p>
          <input type="file" accept="image/*" capture="environment" data-file="camera" hidden />
          <input type="file" accept="image/*" multiple data-file="album" hidden />
        </section>

        <section class="sd-card">
          <label class="sd-field">填寫人<input data-f="by" maxlength="40" value="${esc(d.by)}" placeholder="你的名字" /></label>
          ${d.updatedAt ? `<p class="sd-hint">最後修改：${esc(d.updatedBy || '')}（${esc(d.updatedAt.replace('T', ' ').slice(0, 16))}）</p>` : ''}
        </section>
        ${!isNew && S().canDelete() ? `<div class="sk-dlg-danger"><button type="button" class="sk-btn sk-btn-danger" data-e="delete">${ed.delAsk ? '再按一次，刪除這天的紀錄（照片一起刪）' : '刪除這天'}</button></div>` : ''}
      </div>`;
  }
  function edRedraw() {
    const body = edDlg.querySelector('.sd-ed-body');
    const top = body ? body.scrollTop : 0;
    edDlg.innerHTML = edHTML();
    edDlg.querySelector('.sd-ed-body').scrollTop = top;
    live();
  }
  // 已存的照片：拿到網址後補上縮圖
  async function loadThumbs() {
    const d = ed && ed.draft;
    if (!d) return;
    for (const p of d.photos) {
      if (p.url || !p.f) continue;
      try { p.url = await S().fileURL(p.f); } catch (err) { p.url = ''; }
      // 先讀成檔案，按「存到手機相簿」時才能馬上開分享選單
      if (p.url && canShareImg) { try { p.blob = await (await fetch(p.url)).blob(); } catch (err) { /* 讀不到就略過這張 */ } }
      // 只換縮圖那一格，不重畫整個視窗（不會打斷正在輸入的欄位）
      const i = d.photos.indexOf(p);
      const box = ed && ed.draft === d ? edDlg.querySelectorAll('.sd-ph-img')[i] : null;
      if (box) box.innerHTML = p.url ? `<img src="${esc(p.url)}" alt="照片 ${i + 1}" />` : '<span>找不到照片</span>';
    }
  }
  function live() {
    if (!ed) return;
    const d = ed.draft;
    const n = total(d.labor);
    const el = edDlg.querySelector('[data-live="labor"]');
    if (el) el.textContent = n ? `合計 ${fmtN(n)} 人` : '';
    const dupe = (logs || []).find(l => l.date === d.date && l.id !== d.id);
    const du = edDlg.querySelector('[data-live="dupe"]');
    if (du) du.innerHTML = dupe ? `<div class="sd-warn">${esc(d.date)} 已經有紀錄了，請改日期，或關閉後打開那一天修改。</div>` : '';
    const head = edDlg.querySelector('[data-live="head"]');
    if (head && !ed.saved) head.textContent = dirty() ? '尚未儲存' : (d.id ? '已儲存' : '');
  }
  function setVal(path, v) {
    const ks = path.split('.');
    let o = ed.draft;
    for (const k of ks.slice(0, -1)) o = o[k];
    o[ks[ks.length - 1]] = v;
  }
  function onEdInput(e) {
    if (!ed) return;
    const t = e.target;
    ed.saved = false;
    if (t.matches('[data-f]')) {
      setVal(t.dataset.f, t.value);
      if (t.dataset.f === 'date' && t.value) edDlg.querySelector('[data-live="date"]').textContent = `${t.value}（${weekday(t.value)}）`;
    } else if (t.matches('[data-row]')) {
      const [f, i, k] = t.dataset.row.split(':');
      ed.draft[f][Number(i)][k] = t.value;
    } else if (t.matches('[data-ph-t]')) ed.draft.photos[Number(t.dataset.phT)].t = t.value;
    live();
  }
  async function onEdChange(e) {
    const inp = e.target.closest('[data-file]');
    if (!inp || !ed) return;
    const files = [...inp.files];
    inp.value = '';
    if (!files.length) return;
    const room = MAX_PHOTOS - ed.draft.photos.length;
    const head = edDlg.querySelector('[data-live="head"]');
    let fail = 0;
    for (const [i, f] of files.slice(0, room).entries()) {
      if (head) head.textContent = `照片處理中… ${i + 1}／${Math.min(files.length, room)}`;
      try {
        const blob = await shrink(f);
        ed.draft.photos.push({ key: `new${++photoSeq}`, blob, url: URL.createObjectURL(blob), t: '' });
      } catch (err) { fail++; }
    }
    ed.saved = false;
    ed.msg = [files.length > room ? `每天最多 ${MAX_PHOTOS} 張，多的 ${files.length - room} 張沒有加入。` : '',
      fail ? `有 ${fail} 張照片讀不出來（格式不支援），請改用拍照或其他照片。` : ''].filter(Boolean).join('');
    edRedraw();
  }
  // 縮小成長邊 1600px 的 JPEG（手機原圖 3～8MB，存太多會塞爆手機）
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const s = Math.min(1, PHOTO_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(img.naturalWidth * s));
        cv.height = Math.max(1, Math.round(img.naturalHeight * s));
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, cv.width, cv.height);
        ctx.drawImage(img, 0, 0, cv.width, cv.height);
        cv.toBlob(b => (b ? resolve(b) : reject(new Error('無法壓縮照片'))), 'image/jpeg', 0.82);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('無法讀取照片')); };
      img.src = url;
    });
  }
  async function onEdClick(e) {
    if (!ed) return;
    const t = e.target;
    const chip = t.closest('[data-chip]');
    if (chip) {
      const path = chip.dataset.chip;
      const cur = path.split('.').reduce((o, k) => o[k], ed.draft);
      // 天氣再點一次＝取消；停工一定要選一個
      setVal(path, path === 'weather.stop' || cur !== chip.dataset.v ? chip.dataset.v : '');
      if (path === 'weather.stop' && !ed.draft.weather.stop) ed.draft.weather.reason = '';
      ed.saved = false;
      edRedraw();
      if (path === 'weather.stop' && ed.draft.weather.stop) { const r = edDlg.querySelector('[data-f="weather.reason"]'); if (r && !r.value) r.focus(); }
      return;
    }
    const pick = t.closest('[data-pick]');
    if (pick) {
      ed.draft[pick.dataset.pick].push({ name: pick.dataset.v, n: '' });
      ed.saved = false;
      edRedraw();
      const ns = edDlg.querySelectorAll(`[data-row^="${pick.dataset.pick}:"][data-row$=":n"]`);
      if (ns.length) ns[ns.length - 1].focus();
      return;
    }
    const add = t.closest('[data-row-add]');
    if (add) {
      const f = add.dataset.rowAdd;
      ed.draft[f].push({ name: '', n: '' });
      edRedraw();
      const ins = edDlg.querySelectorAll(`[data-row^="${f}:"][data-row$=":name"]`);
      if (ins.length) ins[ins.length - 1].focus();
      return;
    }
    const rdel = t.closest('[data-row-del]');
    if (rdel) {
      const [f, i] = rdel.dataset.rowDel.split(':');
      ed.draft[f].splice(Number(i), 1);
      ed.saved = false;
      return edRedraw();
    }
    const pdel = t.closest('[data-ph-del]');
    if (pdel) {
      ed.draft.photos.splice(Number(pdel.dataset.phDel), 1);
      ed.saved = false;
      return edRedraw();
    }
    const b = t.closest('[data-e]');
    if (!b) return;
    const act = b.dataset.e;
    if (act === 'close') {
      if (dirty()) { ed.ask = true; edDlg.querySelector('.sk-dlg-ask').hidden = false; return; }
      return closeEd();
    }
    if (act === 'discard') return closeEd();
    if (act === 'stay') { ed.ask = false; edDlg.querySelector('.sk-dlg-ask').hidden = true; return; }
    if (act === 'camera' || act === 'album') return edDlg.querySelector(`[data-file="${act}"]`).click();
    if (act === 'to-album') return shareToAlbum();
    if (act === 'download') return downloadPhotos(b);
    if (act === 'copy-prev') {
      const prev = (logs || []).filter(l => l.date < ed.draft.date && ((l.labor || []).length || (l.equip || []).length)).slice(-1)[0];
      if (prev) {
        ['labor', 'equip'].forEach(f => { ed.draft[f] = (prev[f] || []).map(r => ({ name: r.name, n: r.n === null || r.n === undefined ? '' : String(r.n) })); });
        ed.msg = `已帶入 ${prev.date} 的出工與機具，請確認今天的人數。`;
        edRedraw();
      }
      return;
    }
    if (act === 'preview') return openPreview([await viewOf(ed.draft)], `工地每日紀錄 ${ed.draft.date}`, dirty() ? '預覽的是目前畫面上的內容（尚未儲存）' : 'A4 直式');
    if (act === 'save') return saveEd(b);
    if (act === 'delete') {
      if (!ed.delAsk) { ed.delAsk = true; b.textContent = '再按一次，刪除這天的紀錄（照片一起刪）'; return; }
      try { await S().deleteLog(ed.draft.id); } catch (err) { ed.msg = err.message; ed.delAsk = false; return edRedraw(); }
      closeEd();
      await reload();
      draw();
    }
  }
  // 不可在 navigator.share 之前 await（iPhone 會認為不是按下按鈕當下開的，直接拒絕）
  function shareToAlbum() {
    const d = ed.draft;
    const ready = d.photos.filter(p => p.blob);
    const show = text => { const m = edDlg.querySelector('.sk-pv-msg'); ed.msg = text; m.textContent = text; m.hidden = !text; };
    if (ready.length < d.photos.length) { show('照片還在準備中，請過幾秒再按一次。'); return; }
    const files = ready.map((p, i) => new File([p.blob], `工地每日紀錄_${d.date}_${String(i + 1).padStart(2, '0')}.jpg`, { type: p.blob.type || 'image/jpeg' }));
    navigator.share({ files }).then(() => show(''), err => {
      if (err && err.name === 'AbortError') return; // 自己取消
      show(`無法開啟分享選單（${err && err.message ? err.message : err}）。可以改成先用手機相機拍，再按「選相簿照片」。`);
    });
  }
  // 一張一張下載（檔名 工地紀錄_日期_01.jpg）；Chrome 第一次可能會問「允許下載多個檔案」
  async function downloadPhotos(btn) {
    const d = ed.draft;
    const label = btn.textContent;
    btn.disabled = true;
    let ok = 0;
    for (const [i, p] of d.photos.entries()) {
      btn.textContent = `下載中…（${i + 1}／${d.photos.length}）`;
      try {
        const blob = p.blob || await (await fetch(p.url || await S().fileURL(p.f))).blob();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `工地每日紀錄_${d.date}_${String(i + 1).padStart(2, '0')}.jpg`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        ok++;
        await new Promise(r => setTimeout(r, 400)); // 太快連續下載會被瀏覽器擋
      } catch (err) { /* 讀不到就略過這張 */ }
    }
    if (!ed || ed.draft !== d) return;
    btn.disabled = false;
    btn.textContent = label;
    const m = edDlg.querySelector('.sk-pv-msg');
    ed.msg = ok === d.photos.length ? `已下載 ${ok} 張，在手機的「下載」資料夾（或檔案 App）找得到。`
      : `下載了 ${ok}／${d.photos.length} 張，有幾張讀不到，請稍後再試。`;
    m.textContent = ed.msg;
    m.hidden = false;
  }
  function closeEd() {
    if (ed) ed.draft.photos.forEach(p => { if (p.blob && p.url) URL.revokeObjectURL(p.url); });
    ed = null;
    edDlg.close();
  }
  async function saveEd(btn) {
    if (ed.busy) return;
    const d = ed.draft;
    if (!d.date) { ed.msg = '請填日期'; return edRedraw(); }
    if ((logs || []).some(l => l.date === d.date && l.id !== d.id)) { ed.msg = `${d.date} 已經有紀錄了，請改日期`; return edRedraw(); }
    // 名稱空白但數量非空（含 0）的列要擋下：一次列出前 3 個，聚焦第一列名稱欄
    const unnamed = [];
    ['labor', 'equip'].forEach(f => d[f].forEach((r, i) => {
      if (!r.name.trim() && String(r.n ?? '').trim() !== '') unnamed.push({ f, i });
    }));
    if (unnamed.length) {
      if (unnamed.length === 1) {
        const x = unnamed[0];
        ed.msg = `第 ${x.i + 1} 列的${x.f === 'labor' ? '工種' : '機具'}名稱還沒填。請填名稱，或按右邊的刪除鍵刪掉這一列。`;
      } else {
        const label = x => `${x.f === 'labor' ? '出工' : '機具'}第 ${x.i + 1} 列`;
        ed.msg = `${unnamed.slice(0, 3).map(label).join('、')}${unnamed.length > 3 ? `等 ${unnamed.length} 列` : ''}的名稱還沒填。請補名稱，或按刪除鍵刪掉這些列。`;
      }
      edRedraw();
      const first = unnamed[0];
      const inp = edDlg.querySelector(`[data-row="${first.f}:${first.i}:name"]`);
      if (inp) inp.focus();
      return;
    }
    const bad = [...d.labor, ...d.equip].find(r => r.name.trim() && r.n !== '' && !(Number(r.n) >= 0));
    if (bad) { ed.msg = `「${bad.name}」的人數／數量要填數字`; return edRedraw(); }
    ed.busy = true;
    btn.disabled = true;
    const head = edDlg.querySelector('[data-live="head"]');
    try {
      // 新照片先上傳（已上傳的記住 id，儲存失敗再按一次不會重複上傳）
      const fresh = d.photos.filter(p => !p.f);
      for (const [i, p] of fresh.entries()) {
        if (head) head.textContent = `上傳照片 ${i + 1}／${fresh.length}…`;
        p.f = await S().addPhoto(p.blob);
      }
      if (head) head.textContent = '儲存中…';
      const body = {
        ...d,
        labor: d.labor.filter(r => r.name.trim()).map(r => ({ name: r.name.trim(), n: r.n === '' ? null : Number(r.n) })),
        equip: d.equip.filter(r => r.name.trim()).map(r => ({ name: r.name.trim(), n: r.n === '' ? null : Number(r.n) })),
        photos: d.photos.map(p => ({ f: p.f, t: p.t })),
      };
      const saved = await S().saveLog(body);
      await reload();
      // 換成存好的內容（照片網址沿用畫面上已經有的）
      const urlOf = new Map(d.photos.map(p => [p.f, p]));
      const next = JSON.parse(JSON.stringify(saved));
      next.weather = { am: '', pm: '', stop: '', reason: '', ...(next.weather || {}) };
      ['labor', 'equip'].forEach(f => { next[f] = (next[f] || []).map(r => ({ name: r.name, n: r.n === null || r.n === undefined ? '' : String(r.n) })); });
      next.photos = (next.photos || []).map(p => { const o = urlOf.get(p.f) || {}; return { f: p.f, t: p.t || '', url: o.url || '', blob: o.blob }; });
      ed.draft = next;
      ed.orig = sig();
      ed.msg = '';
      ed.ask = false;
      ed.delAsk = false;
      ed.saved = true;
      edRedraw();
      const h = edDlg.querySelector('[data-live="head"]');
      if (h) h.textContent = `已儲存（${String(saved.updatedAt || '').slice(11, 16)}）`;
      draw();
    } catch (err) {
      ed.msg = err.status === 409 ? err.message : `儲存失敗：${err.message}`;
      edRedraw();
    } finally {
      if (ed) ed.busy = false;
      const sb = edDlg.querySelector('[data-e="save"]');
      if (sb) sb.disabled = false;
    }
  }

  /* ---------- 列印／PDF（A4，每天一頁，照片附在當天後面，每頁 6 張） ---------- */
  async function viewOf(log) {
    const photos = [];
    for (const p of log.photos || []) {
      let url = p.url;
      if (!url && p.f) { try { url = await S().fileURL(p.f); } catch (err) { url = ''; } }
      if (url) photos.push({ url, t: p.t || '' });
    }
    return { log, photos };
  }
  // 估算一段文字印出來幾行（表格內容欄一行約 38 個中文字；英數字算半個）
  const lines = (t, min = 1) => Math.max(min, String(t || '').split('\n')
    .reduce((s, x) => s + Math.max(1, Math.ceil([...x].reduce((w, c) => w + (c.charCodeAt(0) < 256 ? 0.5 : 1), 0) / 38)), 0));
  const photoCells = (part, start) => `<table class="sd-pp-ph"><tbody>
    ${part.filter((_, k) => k % 2 === 0).map((_, r) => `<tr>${[part[r * 2], part[r * 2 + 1]].map((p, j) => (p
      ? `<td><div class="sd-pp-img"><img src="${esc(p.url)}" alt="" /></div><div class="sd-pp-cap">${start + r * 2 + j + 1}. ${esc(p.t)}</div></td>`
      : '<td></td>')).join('')}</tr>`).join('')}
  </tbody></table>`;
  function dayHTML(v, brk) {
    const l = v.log;
    const w = l.weather || {};
    const labor = (l.labor || []).filter(r => r.name);
    const equip = (l.equip || []).filter(r => r.name);
    const n = total(labor);
    const company = S().companyName();
    // 格子依內容自動長高；剩下的空間先放照片（一排 2 張約 80mm），放不下的再接下一頁
    const used = 26 + (company ? 6 : 0) + (w.stop ? 8 : 0) + 4 * 8
      + (lines(labor.length ? rowsText(labor, ' 人') : '') + (labor.length ? 1 : 0)) * 6 + lines(equip.length ? rowsText(equip, ' 台') : '') * 6
      + (lines(l.work, 2) + lines(l.issues) + lines(l.tomorrow)) * 5.5;
    const rowsFit = Math.max(0, Math.min(3, Math.floor((272 - used - 12) / 80)));
    const first = v.photos.slice(0, rowsFit * 2);
    const rest = v.photos.slice(first.length);
    const page = `<div class="${brk ? 'pp-page2' : ''}"><div class="pp-content sd-pp">
      ${company ? `<div class="sd-pp-co">${esc(company)}</div>` : ''}
      <div class="pp-title">工地每日紀錄</div>
      <table class="pp-table sd-pp-t">
        <colgroup><col style="width:16%"><col style="width:34%"><col style="width:16%"><col style="width:34%"></colgroup>
        <tr><th>工程名稱</th><td colspan="3">${esc(S().projectName())}</td></tr>
        <tr><th>日期</th><td>${roc(l.date)}</td><th>天氣</th><td>上午：${esc(w.am || '　')}　下午：${esc(w.pm || '　')}</td></tr>
        ${w.stop ? `<tr><th>停工</th><td colspan="3">${esc(STOP_LABEL[w.stop])}${w.reason ? `：${esc(w.reason)}` : ''}</td></tr>` : ''}
        <tr><th>出工</th><td colspan="3">${labor.length ? `${esc(rowsText(labor, ' 人'))}<div class="sd-pp-sum">合計 ${fmtN(n)} 人</div>` : '　'}</td></tr>
        <tr><th>機具</th><td colspan="3">${equip.length ? esc(rowsText(equip, ' 台')) : '　'}</td></tr>
        <tr class="sd-pp-work"><th>今日施作項目</th><td colspan="3">${nl(l.work) || '　'}</td></tr>
        <tr><th>異常與待處理</th><td colspan="3">${nl(l.issues) || '　'}</td></tr>
        <tr><th>明日預定</th><td colspan="3">${nl(l.tomorrow) || '　'}</td></tr>
        <tr><th>照片</th><td colspan="3">${v.photos.length ? `${v.photos.length} 張（${rest.length ? (first.length ? '下方及附後' : '附後') : '如下'}）` : '無'}</td></tr>
        <tr><th>填寫人</th><td colspan="3">${esc(l.by || l.updatedBy || '')}</td></tr>
      </table>
      ${first.length ? `<div class="sd-pp-ptitle sd-pp-in">照片紀錄</div>${photoCells(first, 0)}` : ''}
    </div></div>`;
    const PER = 6;
    const pages = [];
    for (let i = 0; i < rest.length; i += PER) {
      const part = rest.slice(i, i + PER);
      const no = first.length + i;
      pages.push(`<div class="pp-page2"><div class="pp-content sd-pp">
        <div class="pp-title sd-pp-ptitle">照片紀錄　${roc(l.date)}${rest.length > PER ? `　（${i / PER + 1}／${Math.ceil(rest.length / PER)}）` : ''}</div>
        <div class="sd-pp-sub">${esc(S().projectName())}</div>
        ${photoCells(part, no)}
      </div></div>`);
    }
    return page + pages.join('');
  }
  const docHTML = views => `<div class="pp-doc sd-doc">${views.map((v, i) => dayHTML(v, i > 0)).join('')}</div>`;
  function fitPaper() {
    const wrap = pvDlg.querySelector('.sk-pv-wrap');
    const paper = pvDlg.querySelector('.sk-paper');
    if (!wrap || !paper) return;
    paper.style.transform = paper.style.transformOrigin = paper.style.marginLeft = paper.style.marginBottom = '';
    const scale = Math.min(1, (wrap.clientWidth - 24) / paper.offsetWidth);
    if (scale >= 1) return;
    paper.style.transformOrigin = 'top left';
    paper.style.transform = `scale(${scale.toFixed(4)})`;
    paper.style.marginLeft = `${(wrap.clientWidth - paper.offsetWidth * scale) / 2 - 12}px`;
    paper.style.marginBottom = `${-paper.offsetHeight * (1 - scale)}px`;
  }
  let pvName = '';
  function openPreview(views, title, sub) {
    pvName = title;
    pvDlg.innerHTML = `
      <div class="sk-pv-bar">
        <button type="button" class="sk-btn" data-pv="back">${icon('close')}關閉</button>
        <div class="sk-pv-title"><b>${esc(title)}</b><span>${esc(sub)}</span></div>
        <button type="button" class="sk-btn" data-pv="print">${icon('print')}列印</button>
        <button type="button" class="sk-btn sk-btn-primary" data-pv="pdf">${icon('pdf')}下載 PDF</button>
      </div>
      <div class="sk-pv-msg" hidden></div>
      <div class="sk-pv-wrap"><div class="sk-paper sd-paper">${docHTML(views)}</div></div>`;
    pvDlg.setAttribute('aria-label', title);
    pvDlg.showModal();
    fitPaper();
    pvDlg.querySelectorAll('img').forEach(img => img.addEventListener('load', fitPaper, { once: true }));
  }
  // PDF 前等照片都載入（否則會印出空白格）
  const imagesReady = el => Promise.all([...el.querySelectorAll('img')].map(img => (img.complete ? null
    : new Promise(r => { img.onload = img.onerror = r; }))));
  async function onPvClick(e) {
    const b = e.target.closest('[data-pv]');
    if (!b) return;
    const msg = pvDlg.querySelector('.sk-pv-msg');
    msg.hidden = true;
    if (b.dataset.pv === 'back') return pvDlg.close();
    if (b.dataset.pv === 'print') return window.SelfCheckPrint.print(pvDlg.querySelector('.sk-paper'));
    if (b.dataset.pv === 'pdf') {
      b.disabled = true;
      b.textContent = '產生中…';
      try {
        const doc = pvDlg.querySelector('.pp-doc');
        await imagesReady(doc);
        const name = `${pvName}_${S().projectName()}`.replace(/\s+/g, '_').replace(/[\\/:*?"<>|]/g, '-');
        const result = await window.SelfCheckPrint.downloadPdf(doc, `${name}.pdf`);
        // aborted＝使用者取消，不顯示成功；hint＝in-app 無法下載，在開著的視窗顯示引導
        if (result === 'hint') {
          msg.textContent = '若無法儲存檔案，請點右上角「⋯」→「在瀏覽器開啟」，再按「下載 PDF」。';
          msg.hidden = false;
        }
      } catch (err) {
        msg.textContent = err.message;
        msg.hidden = false;
      }
      b.disabled = false;
      b.innerHTML = `${icon('pdf')}下載 PDF`;
    }
  }

  /* ---------- 區間：列印／PDF 或匯出 Excel ---------- */
  const inRange = () => logs.filter(l => l.date >= rg.from && l.date <= rg.to);
  function rangeHTML(msg = '') {
    const list = rg.from <= rg.to ? inRange() : [];
    const ph = list.reduce((s, l) => s + (l.photos || []).length, 0);
    const excel = rg.mode === 'excel';
    return `
      <div class="pj-box sd-range-box">
        <div class="pj-head"><h3>${excel ? '匯出 Excel' : '區間列印／PDF'}</h3><button type="button" class="sk-dlg-x" data-x aria-label="關閉">${icon('close')}</button></div>
        <p class="pj-hint">${excel ? '選起訖日期，每天一列：日期、天氣、施工人員（工種與人數）、總人數、機具、施作項目、異常與待處理、明日預定、照片張數。'
          : '選起訖日期，這段期間的紀錄每天一頁，照片附在當天後面，合成一份列印或一個 PDF。'}</p>
        <div class="sd-range-dates">
          <label>起始日期<input type="date" data-rg="from" value="${esc(rg.from)}" /></label>
          <label>最後日期<input type="date" data-rg="to" value="${esc(rg.to)}" /></label>
        </div>
        <div class="sd-range-quick">
          <button type="button" class="sk-btn" data-rg-q="month">這個月</button>
          <button type="button" class="sk-btn" data-rg-q="last">上個月</button>
          <button type="button" class="sk-btn" data-rg-q="all">全部</button>
        </div>
        <p class="sd-range-n">${rg.from > rg.to ? '起始日期不能晚於最後日期' : `這段期間有 <b>${list.length}</b> 天紀錄${!excel && ph ? `、${ph} 張照片` : ''}${!excel && (list.length > 31 || ph > 120) ? '（內容很多，產生 PDF 會比較久）' : ''}`}</p>
        <div class="pj-msg" ${msg ? '' : 'hidden'}>${esc(msg)}</div>
        <button type="button" class="sk-fill ol-setup-go" data-rg-go ${list.length ? '' : 'disabled'}>${excel ? `${icon('excel')}匯出 Excel` : '預覽'}</button>
      </div>`;
  }
  function openRange(mode) {
    const t = today();
    rg = { from: rg ? rg.from : `${t.slice(0, 7)}-01`, to: rg ? rg.to : t, mode };
    rgDlg.innerHTML = rangeHTML();
    rgDlg.setAttribute('aria-label', mode === 'excel' ? '匯出 Excel' : '區間列印／PDF');
    rgDlg.showModal();
  }
  async function onRangeClick(e) {
    if (e.target.closest('[data-x]')) return rgDlg.close();
    const q = e.target.closest('[data-rg-q]');
    if (q) {
      const t = today();
      if (q.dataset.rgQ === 'month') Object.assign(rg, { from: `${t.slice(0, 7)}-01`, to: t });
      if (q.dataset.rgQ === 'last') {
        const d = new Date(`${t.slice(0, 7)}-01T00:00:00Z`);
        d.setUTCDate(0);
        const end = d.toISOString().slice(0, 10);
        Object.assign(rg, { from: `${end.slice(0, 7)}-01`, to: end });
      }
      if (q.dataset.rgQ === 'all' && logs.length) Object.assign(rg, { from: logs[0].date, to: logs[logs.length - 1].date });
      rgDlg.innerHTML = rangeHTML();
      return;
    }
    const go = e.target.closest('[data-rg-go]');
    if (!go) return;
    const list = inRange();
    go.disabled = true;
    if (rg.mode === 'excel') {
      let result;
      try { result = await exportExcel(list); } catch (err) { rgDlg.innerHTML = rangeHTML(err.message); return; }
      // aborted＝使用者取消分享，不顯示已下載；hint＝in-app 無法下載，在開著的視窗顯示引導
      rgDlg.innerHTML = rangeHTML(result === 'hint' ? '若無法儲存檔案，請點右上角「⋯」→「在瀏覽器開啟」，再按「匯出 Excel」。'
        : result === 'aborted' ? '' : result === 'share' ? `已把 ${list.length} 天的紀錄交給分享面板` : `已下載 ${list.length} 天的紀錄`);
      return;
    }
    const views = [];
    for (const [i, l] of list.entries()) {
      go.textContent = `準備中… ${i + 1}／${list.length}`;
      views.push(await viewOf(l));
    }
    rgDlg.close();
    const ph = views.reduce((s, v) => s + v.photos.length, 0);
    openPreview(views, `工地每日紀錄 ${rg.from}～${rg.to}`, `共 ${views.length} 天${ph ? `、照片 ${ph} 張` : ''}，A4 直式，每天一頁`);
  }
  function onRangeChange(e) {
    const t = e.target.closest('[data-rg]');
    if (!t || !t.value) return;
    rg[t.dataset.rg] = t.value;
    rgDlg.innerHTML = rangeHTML();
  }

  // Excel：需要時才載入 SheetJS（js/vendor/xlsx.full.min.js，施工日誌讀標單也用它）
  let xlsxLoading = null;
  function loadXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    xlsxLoading = xlsxLoading || new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'js/vendor/xlsx.full.min.js';
      s.onload = () => resolve(window.XLSX);
      s.onerror = () => { xlsxLoading = null; reject(new Error('無法載入 Excel 元件，請重新整理後再試')); };
      document.head.appendChild(s);
    });
    return xlsxLoading;
  }
  async function exportExcel(list) {
    // 檔名用按下當時的工地與區間：載入 Excel 元件要等，等的時候使用者可能已切到別的工地
    const name = `工地每日紀錄_${S().projectName()}_${rg.from}～${rg.to}`.replace(/\s+/g, '_').replace(/[\\/:*?"<>|]/g, '-');
    const XLSX = await loadXlsx();
    const head = ['日期', '星期', '天氣', '停工', '施工人員（工種與人數）', '總人數', '機具', '施作項目', '異常與待處理', '明日預定', '照片張數', '填寫人'];
    const rows = list.map(l => {
      const w = l.weather || {};
      return [l.date, weekday(l.date), weatherText(w), w.stop ? `${STOP_LABEL[w.stop]}${w.reason ? `：${w.reason}` : ''}` : '',
        rowsText(l.labor, '人'), total(l.labor) || '', rowsText(l.equip, '台'), l.work || '', l.issues || '', l.tomorrow || '',
        (l.photos || []).length, l.by || l.updatedBy || ''];
    });
    const ws = XLSX.utils.aoa_to_sheet([head, ...rows]);
    ws['!cols'] = [12, 6, 14, 14, 36, 8, 24, 50, 36, 30, 8, 10].map(wch => ({ wch }));
    ws['!autofilter'] = { ref: `A1:L${rows.length + 1}` };
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '每日紀錄');
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    return DLShare.saveBlob(blob, `${name}.xlsx`);
  }

  // 有未儲存的紀錄時，關掉分頁／重新整理前提醒（只註冊一次）
  let unloadHooked = false;

  registerPage('site-diary', {
    render: () => `
      <div class="site-diary" id="sdRoot"><div class="sk-empty">載入中…</div></div>
      <dialog class="sk-preview sd-full" id="sdEd" aria-label="工地每日紀錄填寫"></dialog>
      <dialog class="sk-preview sd-pv" id="sdPv" aria-label="工地每日紀錄列印預覽"></dialog>
      <dialog class="sk-dialog pj-dialog sd-range" id="sdRange" aria-label="區間輸出"></dialog>`,
    async mount(el) {
      root = el.querySelector('#sdRoot');
      edDlg = el.querySelector('#sdEd');
      pvDlg = el.querySelector('#sdPv');
      rgDlg = el.querySelector('#sdRange');
      logs = null;
      ed = null;
      showAll = false;
      root.addEventListener('click', onRootClick);
      edDlg.addEventListener('input', onEdInput);
      edDlg.addEventListener('click', onEdClick);
      edDlg.addEventListener('change', onEdChange);
      // Esc 鍵：有未儲存內容時改成詢問
      edDlg.addEventListener('cancel', e => {
        if (dirty()) { e.preventDefault(); ed.ask = true; edDlg.querySelector('.sk-dlg-ask').hidden = false; } else closeEd();
      });
      pvDlg.addEventListener('click', onPvClick);
      rgDlg.addEventListener('click', onRangeClick);
      rgDlg.addEventListener('change', onRangeChange);
      if (!unloadHooked) {
        unloadHooked = true;
        window.addEventListener('beforeunload', e => { if (dirty() && edDlg && edDlg.isConnected) { e.preventDefault(); e.returnValue = ''; } });
        window.addEventListener('resize', () => { if (pvDlg && pvDlg.open) fitPaper(); });
      }
      draw();
      try {
        await reload();
      } catch (err) {
        root.innerHTML = `<div class="sk-empty">無法載入：${esc(err.message)}</div>`;
        return;
      }
      draw();
    },
  });
})();
