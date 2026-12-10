/*! © 2026 黃柏偉 版權所有 All rights reserved. 未經書面同意，不得重製、改作或散布。 */
/**
 * Bokey 營造工具箱：外框邏輯（主網站與離線版共用，原始檔在 web-prototype/js/app-shell.js）
 * 資料來源 window.APP_STORE：離線版 offline-store.js（裝置本身）、主網站 js/server-store.js（伺服器）。
 * APP_STORE.can(功能) 決定按鈕是否顯示：manage（工地、公司名稱）、templates（自訂空白檢查表）、
 * backup（備份）、accounts（帳號管理）；離線版全部可用，主網站只有管理者可用。
 *   - 載入共用的自主檢查表畫面（PAGES['self-check']）；主網站另有帳號管理（PAGES.accounts）
 *   - 公司名稱（印在表頭，可空白）；工地（工程名稱）切換、新增／改名／刪除
 *   - 第一次進入工地工具先填工地名稱（取代暫用的「我的工地」）
 *   - 自訂範本：自己新增、修改、刪除整份檢查表（或複製現有範本再改）
 *   - 備份匯出（下載 .json）／匯入；有資料變更超過 7 天沒備份時提醒
 *   - 離線版：註冊 Service Worker，讓第一次開啟後沒有網路也能使用
 *   - 主網站：右上角顯示登入者（修改自己的密碼、帳號管理、登出）
 */
(function () {
  const UI_REV = 'c57a6c38ab77cf19071edfcea24ca4ed74265828fc3ff4c57200daa319188335'; // 介面版本識別碼
  document.documentElement.dataset.uiRev = UI_REV;
  const content = document.getElementById('content');
  const sel = document.getElementById('olProject');
  const dlg = document.getElementById('olDialog');
  const fileInput = document.getElementById('olImportFile');
  const statusEl = document.getElementById('olStatus');
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const O = window.APP_STORE;
  const can = key => !O.can || O.can(key);
  // 跟著上方「工地」選單的工具（所有人都可用）；其他工具（帳號管理）依權限
  const PROJECT_TOOLS = ['self-check', 'inspect', 'defects', 'plan-notes', 'overlay', 'daily-log', 'schedule', 'site-diary'];
  // 不需要工地、所有人都可用的工具（鋼筋快查）
  const OPEN_TOOLS = ['rebar'];
  // 需要另外開通的工具（主網站：帳號管理勾選）。離線版 can() 恆為 true，這段沒有作用；與主網站共用所以保留
  const NEED = { 'daily-log': 'dailylog', schedule: 'dailylog' };
  const allowed = id => !NEED[id] || can(NEED[id]);
  document.querySelectorAll('[data-need]').forEach(a => { a.hidden = !can(a.dataset.need); });
  const PAGE_TITLE = { 'self-check': '自主檢查表', inspect: '查驗紀錄表', defects: '缺失改善追蹤', 'plan-notes': '平面圖巡查筆記', overlay: '疊圖比對', rebar: '鋼筋快查', 'daily-log': '施工日誌', schedule: '施工進度表', 'site-diary': '工地每日紀錄', accounts: '帳號管理' };
  let shown = null;  // 目前顯示的工具
  let ready = false; // 資料載入完成前，只能顯示封面

  // 重畫目前的工具（切換工地、改工地名稱後）；還沒進入工具時畫自主檢查表
  function showPage(tool = shown || 'self-check') {
    const page = window.PAGES[tool];
    content.innerHTML = page.render();
    page.mount(content);
    document.title = PROJECT_TOOLS.includes(tool)
      ? `${PAGE_TITLE[tool]}｜${window.SK_STORE.projectName()}｜Bokey 營造工具箱`
      : `${PAGE_TITLE[tool]}｜Bokey 營造工具箱`;
  }
  function renderSelect() {
    sel.innerHTML = O.projects().map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    sel.value = O.current();
  }

  sel.addEventListener('change', async () => {
    await O.setCurrent(sel.value);
    showPage();
  });

  /* ---------- 工地管理 ---------- */
  function manageHTML(msg = '') {
    const list = O.projects();
    return `
      <div class="pj-box">
        <div class="pj-head">
          <h3 id="olDlgT">公司與工地</h3>
          <button class="sk-dlg-x" type="button" data-x aria-label="關閉"><svg class="bk-i" aria-hidden="true"><use href="#i-close"/></svg></button>
        </div>
        <form class="pj-company" data-company>
          <label for="olCompany">公司名稱（印在表單最上方，可空白）</label>
          <div class="pj-row">
            <input id="olCompany" name="company" value="${esc(O.company())}" placeholder="例如：○○營造有限公司" maxlength="40" />
            <button class="ac-save" type="submit">儲存</button>
          </div>
        </form>
        <h4 class="pj-sub">工地（工程名稱）</h4>
        <p class="pj-hint">工地名稱會印在各種表單的「工程名稱」。每個工地的檢查表、日誌、每日紀錄與圖面各自分開。</p>
        <ul class="pj-list">
          ${list.map(p => `
            <li data-id="${esc(p.id)}">
              <input class="pj-input" value="${esc(p.name)}" maxlength="50" aria-label="工地名稱" />
              <button class="ac-save" type="button" data-rename hidden>儲存</button>
              <button class="ac-del" type="button" data-delete ${list.length === 1 ? 'disabled title="至少要保留一個工地"' : ''}>刪除</button>
            </li>`).join('')}
        </ul>
        <form class="pj-add" data-add>
          <input name="name" placeholder="新工地名稱，例如：○○大樓新建工程" maxlength="50" required />
          <button class="sk-fill" type="submit">新增工地</button>
        </form>
        <div class="pj-msg" role="status" ${msg ? '' : 'hidden'}>${esc(msg)}</div>
      </div>`;
  }
  async function run(fn, okMsg) {
    let msg = okMsg;
    try { await fn(); } catch (e) { msg = e.message; }
    renderSelect();
    showPage();
    dlg.innerHTML = manageHTML(msg);
  }
  document.getElementById('olManage').addEventListener('click', () => {
    dlg.innerHTML = manageHTML();
    dlg.showModal();
  });

  /* ---------- 開始使用：先填自己的工地（取代暫用的「我的工地」，避免印出來工程名稱寫錯） ---------- */
  // 暫用工地：這台自動建立、還叫「我的工地」的那一個。首次設定只看「目前工地」，
  // 清單裡另外留著一個同名工地時，不會每次進工具都被要求設定。
  const isPh = p => O.isPlaceholder ? O.isPlaceholder(p.id) : p.name === O.DEFAULT_PROJECT;
  const placeholder = () => { const p = O.projects().find(x => x.id === O.current()); return p && isPh(p) ? p : null; };
  function setupHTML(msg = '') {
    const others = O.projects().length > 1;
    return `
      <form class="pj-box ol-setup" data-setup>
        <div class="pj-head">
          <h3 id="olDlgT">開始使用：先填寫工地</h3>
          <button class="sk-dlg-x" type="button" data-x aria-label="關閉"><svg class="bk-i" aria-hidden="true"><use href="#i-close"/></svg></button>
        </div>
        <p class="pj-hint">工地名稱會印在檢查表、施工日誌與每日紀錄的「工程名稱」，請先填好再開始。之後可以在右上角「工地」按鈕修改或新增其他工地。</p>
        <label class="pj-company">工地名稱（必填）
          <input name="name" placeholder="例如：○○大樓新建工程" maxlength="50" required autocomplete="off" />
        </label>
        <label class="pj-company">公司名稱（印在表單最上方，可空白）
          <input name="company" value="${esc(O.company())}" placeholder="例如：○○營造有限公司" maxlength="40" autocomplete="off" />
        </label>
        <div class="pj-msg" role="status" ${msg ? '' : 'hidden'}>${esc(msg)}</div>
        <button class="sk-fill ol-setup-go" type="submit">開始使用</button>
        ${can('backup') ? `<div class="ol-setup-restore">
          <span>換手機、重新加入主畫面，或已經有備份檔？</span>
          <button class="ol-btn" type="button" data-import>用備份檔還原（不用填工地）</button>
        </div>` : ''}
        ${others ? `<button class="ol-setup-skip" type="button" data-setup-del>不需要「${esc(O.DEFAULT_PROJECT)}」，直接刪除它</button>` : ''}
      </form>`;
  }
  function openSetup() {
    dlg.innerHTML = setupHTML();
    dlg.dataset.mode = 'setup';
    if (!dlg.open) dlg.showModal();
    dlg.querySelector('[name="name"]').focus();
  }
  // 還原備份後：剛開 App 自動建立、完全沒動過的「我的工地」用不到了，刪掉避免多一個空工地。
  // 是否原始空白由資料層在刪除的同一筆交易內判定；有任何資料就保留。
  async function dropEmptyPlaceholder() {
    const p = O.projects().find(isPh);
    if (p && O.projects().length > 1) await O.deleteProject(p.id, { onlyIfPristine: true });
  }
  async function finishSetup(fn) {
    try { await fn(); } catch (e) { dlg.innerHTML = setupHTML(e.message); return; }
    delete dlg.dataset.mode;
    dlg.close();
    renderSelect();
    showPage();
  }
  // 沒填工地就關掉：回封面，下次進工地工具會再問
  dlg.addEventListener('close', () => {
    const mode = dlg.dataset.mode;
    delete dlg.dataset.mode;
    if (mode === 'gone') showPage(); // 原工地已被刪：按了才換成現在這個工地的畫面
    if (mode === 'setup' && placeholder()) location.hash = '#/';
  });

  /* ---------- 備份 ---------- */
  function backupHTML(msg = '') {
    return `
      <div class="pj-box ol-backup">
        <div class="pj-head">
          <h3 id="olDlgT">備份</h3>
          <button class="sk-dlg-x" type="button" data-x aria-label="關閉"><svg class="bk-i" aria-hidden="true"><use href="#i-close"/></svg></button>
        </div>
        <p>檢查表、施工日誌、每日紀錄與圖面都只存在這台裝置。換手機、清除瀏覽器資料或裝置故障前，請先匯出備份檔，存到電腦或雲端硬碟。</p>
        <label class="ol-sdph">工地每日紀錄的照片：
          <select data-sdph>${SD_PH.map(([v, t]) => `<option value="${v}" ${v === sdPh ? 'selected' : ''}>${t}</option>`).join('')}</select>
        </label>
        <div class="ol-tip">照片很多時備份檔會很大，手機可能匯出失敗。可以先用「區間列印／PDF」把每個月的紀錄連同照片存成 PDF，備份時選「只放最近 1 個月」或「不放照片」。</div>
        ${usageText ? `<div class="ol-tip" data-usage>${esc(usageText)}</div>` : ''}
        <div class="ol-backup-actions">
          ${canShareFile ? '<button class="ol-btn ol-btn-cloud" type="button" data-share>備份到雲端（iCloud、Google 雲端硬碟、LINE）</button>' : ''}
          <button class="ol-btn" type="button" data-export><svg class="bk-i" aria-hidden="true"><use href="#i-download"/></svg>匯出備份檔（所有工地與全部資料）</button>
          <button class="ol-btn" type="button" data-import><svg class="bk-i" aria-hidden="true"><use href="#i-upload"/></svg>匯入備份檔</button>
        </div>
        <div class="ol-tip">匯入會「合併」資料：相同的工地與紀錄以備份檔內容為準，其他資料保留。</div>
        <div class="pj-msg" role="status" ${msg ? '' : 'hidden'}>${esc(msg)}</div>
      </div>`;
  }
  // 「備份到雲端」：用手機／電腦的分享選單把備份檔存到 iCloud、Google 雲端硬碟或傳 LINE
  // iPhone 規定按下按鈕後要「馬上」打開分享選單，所以打開備份視窗時就先把備份檔準備好
  const canShareFile = (() => {
    try { return !!(navigator.canShare && navigator.canShare({ files: [new File(['{}'], 'test.json', { type: 'application/json' })] })); } catch (e) { return false; }
  })();
  let prepared = null; // { file, data, at } 打開備份視窗時準備好的備份檔
  // 工地每日紀錄的照片要不要放進備份檔（照片多時檔案太大，iPhone 會匯出失敗）；記在這台裝置
  const SD_PH = [['all', '全部放進備份檔'], ['month', '只放最近 1 個月'], ['none', '不放照片（只備份文字）']];
  let sdPh = 'all';
  try { sdPh = SD_PH.some(([v]) => v === localStorage.getItem('ol-sd-photos')) ? localStorage.getItem('ol-sd-photos') : 'all'; } catch (e) {}
  // 離線版：這台裝置的網頁資料用了多少空間
  let usageText = '';
  async function loadUsage() {
    if (!O.offline || !(navigator.storage && navigator.storage.estimate)) return;
    try {
      const { usage } = await navigator.storage.estimate();
      const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      usageText = `這台裝置的工具箱資料約 ${usage >= 1e9 ? `${(usage / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(usage / 1e6))} MB`}${persisted ? '（已設定長期保存，空間不足時不會被自動清除）' : ''}`;
      const el = dlg.querySelector('[data-usage]');
      if (el) el.textContent = usageText;
      else if (dlg.querySelector('.ol-backup') && usageText) dlg.querySelector('.ol-backup [data-sdph]').closest('label').nextElementSibling.insertAdjacentHTML('afterend', `<div class="ol-tip" data-usage>${esc(usageText)}</div>`);
    } catch (e) {}
  }
  async function buildBackup() {
    const at = Math.floor(Date.now() / 1000); // 製檔時間：之後才寫入的資料不算已備份
    const data = await O.exportBackup({ sdPhotos: sdPh });
    const d = new Date();
    const p2 = n => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}`;
    const file = new File([JSON.stringify(data)], `Bokey工具箱備份_${stamp}.json`, { type: 'application/json' });
    return { file, data, at };
  }
  let prepSeq = 0;
  function prepareShare() {
    prepared = null;
    if (!canShareFile) return;
    // 連續改照片選項會同時有兩份在製檔，只收最後一次要求的那份；opt 記下這份檔案實際的照片範圍
    const seq = ++prepSeq, opt = sdPh;
    buildBackup().then(r => { if (seq === prepSeq) prepared = { ...r, opt }; }, () => {});
  }
  const doneText = (data, opt = sdPh) => {
    const pins = data.plans ? data.plans.pins.length : 0;
    const logs = data.dailylog && Array.isArray(data.dailylog.logs) ? data.dailylog.logs.length : 0; // 施工日誌
    const days = data.sitediary && Array.isArray(data.sitediary.logs) ? data.sitediary.logs.length : 0; // 工地每日紀錄
    const ph = days && opt !== 'all' ? (opt === 'month' ? '，照片只含最近 1 個月' : '，不含照片') : '';
    return `${data.forms.filter(f => f.version > 0).length} 份已填寫的檢查表${pins ? `、${pins} 個平面圖標記` : ''}${logs ? `、${logs} 天施工日誌` : ''}${days ? `、${days} 天工地每日紀錄${ph}` : ''}（共 ${data.projects.length} 個工地）`;
  };
  document.getElementById('olBackup').addEventListener('click', () => {
    dlg.innerHTML = backupHTML();
    dlg.showModal();
    prepareShare();
    loadUsage();
  });
  dlg.addEventListener('change', e => {
    const s = e.target.closest('[data-sdph]');
    if (!s) return;
    sdPh = s.value;
    try { localStorage.setItem('ol-sd-photos', sdPh); } catch (err) {}
    prepareShare(); // 選項變了，雲端備份要用新的檔案
  });
  async function exportBackup() {
    const { file, data, at } = await buildBackup();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    await O.markBackedUp(at, data);
    checkRemind();
    return `已匯出 ${doneText(data)}`;
  }
  // 不可在這之前 await（會失去「剛按下按鈕」的狀態，iPhone 就不讓開分享選單）
  function shareBackup() {
    if (!prepared) return Promise.resolve('備份檔準備中，請再按一次');
    const { file, data, at, opt } = prepared;
    return navigator.share({ files: [file], title: file.name }).then(async () => {
      await O.markBackedUp(at, data);
      checkRemind();
      prepareShare(); // 下次再按用新的檔案
      return `已送出備份：${doneText(data, opt)}。請確認雲端硬碟裡有這個檔案。`;
    }, err => {
      prepareShare();
      if (err && err.name === 'AbortError') return ''; // 使用者自己取消
      return `無法開啟分享（${err && err.message ? err.message : err}），請改用「匯出備份檔」。`;
    });
  }
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    let msg;
    try {
      const r = await O.importBackup(JSON.parse(await file.text()));
      msg = `已匯入 ${r.projects} 個工地、${r.forms} 份檢查表${r.templates ? `、${r.templates} 份自訂範本` : ''}${r.pins ? `、${r.pins} 個平面圖標記` : ''}${r.dailylog ? `、${r.dailylog} 天施工日誌` : ''}${r.sitediary ? `、${r.sitediary} 天工地每日紀錄` : ''}`;
      // 這台已有同編號但內容不同的自訂範本：那份範本和用它填的表沒有匯入（避免舊紀錄對到別的項目）
      if (r.skipped && r.skipped.length) {
        msg += `。有 ${r.skipped.length} 份自訂範本和這台裝置的同編號範本內容不同，沒有匯入：`
          + r.skipped.map(k => `「${k.backup}」${k.forms ? `（連同 ${k.forms} 份用它填的檢查表）` : ''}`).join('、')
          + '。這台裝置上同編號的範本和用它填的表維持原樣；備份檔裡的其他資料已照常合併。';
      }
      await dropEmptyPlaceholder();
      delete dlg.dataset.mode; // 從「開始使用」或封面還原：不用再填工地
      renderSelect();
      if (shown) showPage();
    } catch (e) {
      msg = e instanceof SyntaxError ? '檔案格式不正確，無法讀取。這台裝置的資料沒有變動。'
        : e.partial ? `還原中斷：${e.message}。部分資料可能已經匯入，請再匯入一次同一個備份檔。`
        : e.message;
      if (e.partial) { try { await O.refresh(); } catch (err) {} renderSelect(); if (shown) showPage(); }
    }
    dlg.innerHTML = backupHTML(msg);
    if (!dlg.open) dlg.showModal();
    prepareShare(); // 匯入後資料變了，重新準備
  });

  // 工地裡有哪些資料（刪除前列給使用者看；數量 0 的不列）
  function usageList(u) {
    return [
      [u.forms, '份已填寫的檢查表'], [u.located, '份已填位置或日期的檢查表'],
      [u.sdLogs, '天工地每日紀錄'], [u.sdPhotos, '張照片'], [u.dlLogs, '天施工日誌'], [u.boq, '標單與排程'],
      [u.sheets, '張圖面'], [u.pins, '個平面圖標記'], [u.overlays, '組疊圖'], [u.stds, '工地標準'], [u.vendors, '家廠商'],
    ].filter(([n]) => n).map(([n, t]) => n === true ? t : `${n} ${t}`).join('、');
  }

  /* ---------- 視窗事件（工地管理與備份共用） ---------- */
  dlg.addEventListener('click', async e => {
    if (e.target === dlg || e.target.closest('[data-x]')) { dlg.close(); return; }
    if (e.target.closest('[data-share]')) { dlg.innerHTML = backupHTML(await shareBackup()); return; }
    if (e.target.closest('[data-export]')) { dlg.innerHTML = backupHTML(await exportBackup()); return; }
    if (e.target.closest('[data-import]')) { fileInput.click(); return; }
    if (e.target.closest('[data-setup-del]')) {
      const p = placeholder();
      finishSetup(async () => {
        if (p && !(await O.deleteProject(p.id, { onlyIfPristine: true }))) {
          throw new Error(`「${p.name}」已經有資料，沒有刪除。請改填工地名稱，或到「工地」按鈕裡刪除。`);
        }
      });
      return;
    }
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    const p = O.projects().find(x => x.id === li.dataset.id);
    if (e.target.closest('[data-rename]')) {
      const name = li.querySelector('.pj-input').value.trim();
      run(() => O.renameProject(p.id, name), `已改名為「${name}」`);
    }
    // 刪除要按兩次（第一次變成「確定刪除」）。不用瀏覽器的 confirm()：LINE 等 App 內建瀏覽器會擋掉，按了沒反應
    const delBtn = e.target.closest('[data-delete]');
    if (delBtn) {
      // 第二次按下時再點一次資料：和第一次看到的不一樣（別的分頁剛存了東西）就更新明細、要求再確認
      const has = usageList(await O.projectUsage(p.id));
      if (delBtn.dataset.sure !== `1${has}`) {
        dlg.querySelectorAll('[data-delete][data-sure]').forEach(b => { delete b.dataset.sure; b.textContent = '刪除'; });
        delBtn.dataset.sure = `1${has}`;
        delBtn.textContent = '確定刪除';
        const msg = dlg.querySelector('.pj-msg');
        msg.textContent = `再按一次「確定刪除」就會刪除工地「${p.name}」。`
          + (has ? `這個工地有 ${has}，會一起刪除且無法復原，建議先匯出備份。` : '');
        msg.hidden = false;
        return;
      }
      run(() => O.deleteProject(p.id), `已刪除「${p.name}」`);
    }
  });
  dlg.addEventListener('input', e => {
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    const p = O.projects().find(x => x.id === li.dataset.id);
    li.querySelector('[data-rename]').hidden = e.target.value.trim() === p.name;
  });
  dlg.addEventListener('keydown', e => {
    const li = e.target.closest('li[data-id]');
    if (li && e.key === 'Enter') { e.preventDefault(); li.querySelector('[data-rename]').click(); }
  });
  dlg.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.matches('[data-pw-form]')) return; // 修改密碼另外處理（登入者選單）
    if (e.target.matches('[data-setup]')) {
      const name = e.target.name.value.trim();
      const co = e.target.company.value.trim();
      finishSetup(async () => {
        const p = placeholder();
        await O.setCurrent(p ? (await O.renameProject(p.id, name), p.id) : (await O.addProject(name)).id);
        if (co !== O.company()) await O.setCompany(co);
      });
      return;
    }
    if (e.target.matches('[data-company]')) {
      const name = e.target.company.value.trim();
      run(() => O.setCompany(name), name ? `公司名稱已改為「${name}」` : '公司名稱已清空，表頭會留白');
      return;
    }
    const name = e.target.name.value.trim();
    run(async () => { const p = await O.addProject(name); await O.setCurrent(p.id); }, `已新增「${name}」`);
  });

  /* ---------- 超過 7 天沒備份提醒 ---------- */
  const remindEl = document.getElementById('olRemind');
  const backupBtn = document.getElementById('olBackup');
  // 按「今天不再提醒」：當天不再跳出提醒列（備份按鈕仍顯示紅點），隔天才再提醒
  const SNOOZE_KEY = 'ol-remind-snooze';
  const today = () => new Date().toLocaleDateString('sv');
  let snoozed = '';
  try { snoozed = localStorage.getItem(SNOOZE_KEY) || ''; } catch (e) {}
  async function checkRemind() {
    let due = null;
    try { if (ready && can('backup')) due = await O.backupDue(); } catch (e) {}
    backupBtn.classList.toggle('ol-btn-alert', !!due);
    remindEl.hidden = !due || snoozed === today() || !PROJECT_TOOLS.includes(shown);
    if (due) {
      document.getElementById('olRemindText').textContent = due.never
        ? `這台裝置的資料已經 ${due.days} 天沒有備份過。手機遺失或換手機會找不回來，建議匯出備份檔。`
        : `已經 ${due.days} 天沒備份了，建議匯出備份檔，存到電腦或雲端硬碟。`;
    }
  }
  remindEl.addEventListener('click', e => {
    const b = e.target.closest('[data-remind]');
    if (!b) return;
    if (b.dataset.remind === 'backup') backupBtn.click();
    else {
      snoozed = today();
      try { localStorage.setItem(SNOOZE_KEY, snoozed); } catch (err) {}
      remindEl.hidden = true;
    }
  });
  // 填表視窗關閉（可能剛儲存）時重新檢查；dialog 的 close 事件不會往上傳，要用捕獲階段
  content.addEventListener('close', () => checkRemind(), true);

  /* ---------- 自訂範本：自己新增整份檢查表 ---------- */
  const tpDlg = document.getElementById('olTpl');
  let ed = null;   // 編輯中的範本 { id（新增時空白）, category, title, sub, items: [[檢查項目, 管理標準]] }
  let edSnap = '';
  let cats = [];   // 工作類別（給輸入框的建議清單）
  const edDirty = () => !!ed && JSON.stringify(ed) !== edSnap;

  async function showList(msg = '') {
    ed = null;
    const all = await O.templates();
    const mine = O.customTemplates();
    const ids = Object.keys(mine).sort();
    const every = Object.keys(all.templates).sort();
    tpDlg.innerHTML = `
      <div class="tp-box">
        <div class="pj-head">
          <h3 id="olTplT">自訂空白檢查表</h3>
          <button class="sk-dlg-x" type="button" data-tp="close" aria-label="關閉"><svg class="bk-i" aria-hidden="true"><use href="#i-close"/></svg></button>
        </div>
        <p class="pj-hint">自己新增的範本會出現在每個工地的檢查表清單。內建範本不能改，可以「複製」一份再修改。</p>
        <h4 class="pj-sub">我的範本（${ids.length}）</h4>
        ${ids.length ? `<ul class="tp-list">${ids.map(id => `
          <li>
            <div><b>${esc(mine[id].title)}</b><small>${esc(mine[id].category)}・${mine[id].items.length} 項</small></div>
            <button type="button" class="ac-save" data-tp="edit" data-id="${id}">修改</button>
            <button type="button" class="ac-del" data-tp="delete" data-id="${id}">刪除</button>
          </li>`).join('')}</ul>` : '<div class="tp-empty">還沒有自訂範本</div>'}
        <button class="sk-fill tp-new" type="button" data-tp="new">新增空白範本</button>
        <div class="tp-copy">
          <label for="tpCopyFrom">或從現有範本複製一份再修改：</label>
          <div class="pj-row">
            <select id="tpCopyFrom">
              ${all.categories.map(c => `
                <optgroup label="${esc(c)}">
                  ${every.filter(id => all.templates[id].category === c)
                    .map(id => `<option value="${id}">${esc(all.templates[id].title)}</option>`).join('')}
                </optgroup>`).join('')}
            </select>
            <button type="button" class="ac-save" data-tp="copy">複製</button>
          </div>
        </div>
        <div class="pj-msg" role="status" ${msg ? '' : 'hidden'}>${esc(msg)}</div>
      </div>`;
  }

  function renderEditor(msg = '') {
    const box = tpDlg.querySelector('.tp-box');
    const top = box ? box.scrollTop : 0;
    tpDlg.innerHTML = `
      <div class="tp-box tp-edit">
        <div class="pj-head">
          <h3 id="olTplT">${ed.id ? '修改範本' : '新增範本'}</h3>
          <button class="sk-dlg-x" type="button" data-tp="back" aria-label="返回範本清單"><svg class="bk-i" aria-hidden="true"><use href="#i-close"/></svg></button>
        </div>
        <div class="tp-fields">
          <label>工作類別
            <input data-ed="category" value="${esc(ed.category)}" list="tpCats" maxlength="20" placeholder="選現有的類別，或自己取新的" />
          </label>
          <datalist id="tpCats">${cats.map(c => `<option value="${esc(c)}"></option>`).join('')}</datalist>
          <label>檢查表名稱
            <input data-ed="title" value="${esc(ed.title)}" maxlength="60" placeholder="例如：屋頂防水施工自主檢查表" />
          </label>
          <label>分項工程名稱（印在表上，可空白）
            <input data-ed="sub" value="${esc(ed.sub)}" maxlength="60" placeholder="例如：防水工程" />
          </label>
        </div>
        <h4 class="pj-sub">檢查項目（${ed.items.length}）</h4>
        <p class="pj-hint">空白的項目不會儲存。同一個檢查項目有好幾條標準時，檢查項目填一樣的字，列印時會合併成一格。</p>
        <ol class="tp-items">
          ${ed.items.map(([name, std], i) => `
            <li>
              <span class="tp-no">${i + 1}.</span>
              <div class="tp-item-fields">
                <textarea data-it="0" data-i="${i}" rows="1" maxlength="200" placeholder="檢查項目">${esc(name)}</textarea>
                <textarea data-it="1" data-i="${i}" rows="2" maxlength="300" placeholder="管理標準（例如：誤差 5mm 以內）">${esc(std)}</textarea>
              </div>
              <div class="tp-item-btns">
                <button type="button" data-tp="up" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="往上移">↑</button>
                <button type="button" data-tp="down" data-i="${i}" ${i === ed.items.length - 1 ? 'disabled' : ''} aria-label="往下移">↓</button>
                <button type="button" data-tp="del-item" data-i="${i}" aria-label="刪除此項"><svg class="bk-i" aria-hidden="true"><use href="#i-close"/></svg></button>
              </div>
            </li>`).join('')}
        </ol>
        <button class="sk-btn" type="button" data-tp="add-item">新增一項</button>
        <div class="pj-msg" role="status" ${msg ? '' : 'hidden'}>${esc(msg)}</div>
        <div class="tp-actions">
          <button type="button" class="sk-btn" data-tp="back">取消</button>
          <button type="button" class="sk-btn sk-btn-primary" data-tp="save">儲存範本</button>
        </div>
      </div>`;
    tpDlg.querySelector('.tp-box').scrollTop = top;
  }
  async function startEdit(id, src) {
    cats = (await O.templates()).categories;
    ed = { id, category: src.category, title: src.title, sub: src.sub || '', items: src.items.map(([n, s]) => [n, s || '']) };
    edSnap = JSON.stringify(ed);
    renderEditor();
    tpDlg.querySelector('.tp-box').scrollTop = 0;
    if (!ed.title) tpDlg.querySelector('[data-ed="category"]').focus();
  }
  /* 確認列：顯示在範本視窗最上方，選了按鈕才動作。
     不用瀏覽器的 confirm()：LINE、Claude 預覽等內建瀏覽器會擋掉，按了沒反應 */
  let tpAskDone = null;
  function tpAsk(text, choices) {
    tpDlg.querySelector('.tp-ask')?.remove();
    const el = document.createElement('div');
    el.className = 'sk-dlg-ask tp-ask';
    el.innerHTML = `<span>${esc(text)}</span><div>${choices.map(([key, label, cls]) =>
      `<button type="button" class="sk-btn ${cls || ''}" data-tpask="${key}">${esc(label)}</button>`).join('')}</div>`;
    tpDlg.querySelector('.pj-head').after(el);
    tpDlg.querySelector('.tp-box').scrollTop = 0;
    el.querySelector('[data-tpask]').focus();
    return new Promise(resolve => { tpAskDone = resolve; });
  }
  async function leaveEditor() {
    if (edDirty()) {
      const a = await tpAsk('範本還沒儲存，要怎麼處理？', [
        ['save', '儲存範本', 'sk-btn-primary'], ['discard', '不儲存，關閉', 'sk-btn-danger'], ['keep', '繼續編輯']]);
      if (a === 'save') saveEditor(tpDlg.querySelector('[data-tp="save"]'));
      if (a !== 'discard') return;
    }
    showList();
  }
  async function saveEditor(btn) {
    const changed = JSON.stringify(ed.items) !== JSON.stringify(JSON.parse(edSnap).items);
    if (ed.id && changed) {
      const n = await O.templateUsage(ed.id);
      if (n && await tpAsk(`已有 ${n} 份填寫過的「${JSON.parse(edSnap).title}」。舊紀錄的標記會照項目順序保留：刪掉或調換順序的話，舊的標記可能對到別的項目。建議先匯出備份。`,
        [['ok', '確定儲存', 'sk-btn-primary'], ['keep', '取消']]) !== 'ok') return;
    }
    btn.disabled = true;
    try {
      await O.saveTemplate(ed.id, ed);
      const title = ed.title.trim();
      const isNew = !ed.id;
      showPage();
      await showList(isNew ? `已新增「${title}」，每個工地的檢查表清單都加上了這份` : `已儲存「${title}」`);
    } catch (e) {
      btn.disabled = false;
      renderEditor(e.message);
    }
  }

  // 按鈕放在檢查表清單上方「增加既有檢查表」旁邊（由共用畫面透過 SK_STORE.toolbarHTML 顯示）
  window.SK_STORE.toolbarHTML = () => !can('templates') ? '' :
    '<button class="sk-btn sk-tpl-btn" type="button" data-ol="templates" title="自己新增、修改檢查表範本（每個工地都會多一份）">自訂空白檢查表</button>';
  content.addEventListener('click', async e => {
    if (!e.target.closest('[data-ol="templates"]')) return;
    await showList();
    tpDlg.showModal();
  });
  // Esc：編輯中先詢問；點視窗外面不關閉（避免誤觸遺失內容）
  tpDlg.addEventListener('cancel', e => {
    e.preventDefault();
    if (ed) leaveEditor(); else tpDlg.close();
  });
  tpDlg.addEventListener('click', async e => {
    const ak = e.target.closest('[data-tpask]');
    if (ak) {
      ak.closest('.tp-ask').remove();
      if (tpAskDone) tpAskDone(ak.dataset.tpask);
      tpAskDone = null;
      return;
    }
    const b = e.target.closest('[data-tp]');
    if (!b) return;
    const a = b.dataset.tp;
    const i = +b.dataset.i;
    const all = await O.templates();
    if (a === 'close') tpDlg.close();
    if (a === 'back') leaveEditor();
    if (a === 'new') startEdit('', { category: '', title: '', sub: '', items: [['', ''], ['', ''], ['', '']] });
    if (a === 'copy') {
      const t = all.templates[tpDlg.querySelector('#tpCopyFrom').value];
      startEdit('', { ...t, title: `${t.title}（自訂）` });
    }
    if (a === 'edit') startEdit(b.dataset.id, O.customTemplates()[b.dataset.id]);
    if (a === 'delete') {
      const t = O.customTemplates()[b.dataset.id];
      const n = await O.templateUsage(b.dataset.id);
      const warn = n
        ? `已有 ${n} 份填寫過的「${t.title}」，會一起刪除且無法復原。建議先匯出備份。`
        : '各工地裡這份還沒填寫的空白表也會一起移除。';
      if (await tpAsk(`確定刪除範本「${t.title}」？${warn}`, [['ok', '確定刪除', 'sk-btn-danger'], ['keep', '取消']]) !== 'ok') return;
      await O.deleteTemplate(b.dataset.id);
      showPage();
      showList(`已刪除「${t.title}」`);
    }
    if (a === 'save') saveEditor(b);
    if (a === 'add-item') {
      ed.items.push(['', '']);
      renderEditor();
      const boxes = tpDlg.querySelectorAll('[data-it="0"]');
      boxes[boxes.length - 1].focus();
    }
    if (a === 'del-item') {
      ed.items.splice(i, 1);
      if (!ed.items.length) ed.items.push(['', '']); // 至少留一項
      renderEditor();
    }
    if (a === 'up' || a === 'down') {
      const j = a === 'up' ? i - 1 : i + 1;
      [ed.items[i], ed.items[j]] = [ed.items[j], ed.items[i]];
      renderEditor();
    }
  });
  tpDlg.addEventListener('input', e => {
    const t = e.target;
    if (!ed) return;
    if (t.dataset.ed) ed[t.dataset.ed] = t.value;
    if (t.dataset.it) ed.items[+t.dataset.i][+t.dataset.it] = t.value;
  });

  /* ---------- 離線快取 ---------- */
  // state：ready 已就緒／update 有新版本／fail 未就緒（手機只顯示小徽章，靠形狀與顏色分辨，見 bokey.css）
  function setStatus(text, state) {
    statusEl.textContent = text;
    statusEl.dataset.state = state;
    statusEl.hidden = !text;
  }
  // 離線就緒狀態與版本更新（規格：docs/OFFLINE-ARCHITECTURE.md）
  //   ・首次安裝：所有檔案下載完才啟用 → 顯示「已就緒」
  //   ・改版：新 worker 停在 waiting，這裡顯示「有新版本」，由使用者按「套用更新」才換版；
  //     不自動重整，避免使用者填到一半被換掉。
  let applyingUpdate = false;
  function showUpdateBar(reg) {
    setStatus('有新版本', 'update');
    let bar = document.getElementById('olUpdate');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'olUpdate';
      bar.className = 'ol-remind';
      bar.innerHTML = '<span>有新版本可用（資料不受影響，存檔後再套用）。</span>' +
        '<button class="ol-btn" type="button" data-up="1">套用更新</button>' +
        '<button class="ol-remind-later" type="button" data-up="0">稍後</button>';
      const anchor = document.getElementById('olRemind');
      if (anchor && anchor.parentNode) anchor.after(bar); else document.body.prepend(bar);
      bar.addEventListener('click', ev => {
        const b = ev.target.closest('[data-up]');
        if (!b) return;
        bar.hidden = true;
        if (b.dataset.up !== '1') return;
        // 按下時才取「現在」等待中的版本：提示出現後又來了更新的版本時，舊的那個已經失效。
        // 沒有等待中的版本（別的分頁已經套用）就只收起提示，不重新整理，避免沖掉填到一半的內容。
        const w = reg.waiting;
        if (!w) { setStatus('已就緒', 'ready'); return; }
        applyingUpdate = true;
        try { w.postMessage({ type: 'SKIP_WAITING' }); } catch (e) { applyingUpdate = false; }
      });
    }
    bar.hidden = false;
  }

  if (O.offline && 'serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (applyingUpdate) location.reload();   // 只在使用者按了「套用更新」後重整一次
    });
    navigator.serviceWorker.register('sw.js').then(reg => {
      const ready = () => { if (!reg.waiting) setStatus('已就緒', 'ready'); };
      if (reg.active) ready();
      navigator.serviceWorker.ready.then(ready);
      if (reg.waiting && navigator.serviceWorker.controller) showUpdateBar(reg);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (!w) return;
        w.addEventListener('statechange', () => {
          if (w.state === 'installed') {
            if (navigator.serviceWorker.controller) showUpdateBar(reg);
            else ready();   // 首次安裝：直接就是可用狀態
          }
        });
      });
    }).catch(() => setStatus('未就緒', 'fail'));
  }

  /* ---------- 封面與工具切換（#/ 封面、#/self-check 自主檢查表、#/accounts 帳號管理；手機返回鍵可回封面） ---------- */
  const cover = document.getElementById('cover');
  const bar = document.getElementById('olBar');
  const titleEl = bar.querySelector('.ol-title');
  function route() {
    const id = location.hash.replace(/^#\/?/, '');
    const tool = ready && window.PAGES[id] && allowed(id) && (PROJECT_TOOLS.includes(id) || OPEN_TOOLS.includes(id) || can(id)) ? id : null;
    cover.hidden = !!tool;
    bar.hidden = !tool;
    content.hidden = !tool;
    bar.classList.toggle('ol-bar-page', !!tool && !PROJECT_TOOLS.includes(tool)); // 帳號管理不需要工地選單
    if (tool && tool !== shown) {
      titleEl.textContent = PAGE_TITLE[tool] || '';
      showPage(tool);
    }
    shown = tool;
    checkRemind();
    if (PROJECT_TOOLS.includes(tool) && placeholder() && !dlg.open) openSetup();
    // 回到封面時，把「開始使用：先填寫工地」一起收掉；否則使用者按上一頁回到封面，
    // 畫面卻還被設定視窗蓋住（R4 驗收 D1）。
    if (!tool && dlg.open && dlg.dataset.mode === 'setup') dlg.close();
    if (!tool) document.title = 'Bokey 營造工具箱';
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !ready || !O.refresh) return;
    let r;
    try { r = await O.refresh(); } catch (e) { return; }
    renderSelect();
    if (!r || !r.currentGone || !PROJECT_TOOLS.includes(shown)) return;
    // 目前工地已在別的分頁被刪，資料層已改選另一個工地。這時畫面上還是舊工地的內容，
    // 讓使用者直接按儲存會寫進另一個工地，所以用視窗擋住操作，關掉視窗才重畫成新工地。
    dlg.innerHTML = `
      <div class="pj-box">
        <div class="pj-head"><h3 id="olDlgT">這個工地已被刪除</h3></div>
        <p>這個工地剛剛在另一個分頁被刪除，畫面上還沒儲存的內容無法保留。</p>
        <button class="sk-fill ol-setup-go" type="button" data-x>改看「${esc(window.SK_STORE.projectName())}」</button>
      </div>`;
    dlg.dataset.mode = 'gone';
    if (!dlg.open) dlg.showModal(); // 已經開著（工地管理、備份）就直接換內容；它本來就在最上層
  });

  /* ---------- 登入者（主網站）：帳號管理、登出 ---------- */
  const userBtn = document.getElementById('olUser');
  if (userBtn && O.user) {
    const u = O.user();
    userBtn.hidden = false;
    userBtn.textContent = `${u.name}`;
    userBtn.title = `${u.name}（${u.roleLabel}）`;
    const userHTML = (msg = '') => `
        <div class="pj-box ol-user">
          <div class="pj-head">
            <h3 id="olDlgT">${esc(u.name)}</h3>
            <button class="sk-dlg-x" type="button" data-x aria-label="關閉"><svg class="bk-i" aria-hidden="true"><use href="#i-close"/></svg></button>
          </div>
          <p class="pj-hint">帳號：${esc(u.username)}　${esc(u.roleLabel)}${u.title ? `・${esc(u.title)}` : ''}</p>
          <div class="pj-msg" role="status" ${msg ? '' : 'hidden'}>${esc(msg)}</div>
          <button class="ol-btn" type="button" data-pw>修改密碼</button>
          ${can('accounts') ? '<a class="ol-btn" href="#/accounts" data-x>帳號管理</a>' : ''}
          <button class="ol-btn" type="button" data-logout>登出</button>
        </div>`;
    // 修改自己的密碼：要先輸入目前的密碼（忘記的話請管理者在帳號管理「重設密碼」）
    const pwHTML = (msg = '') => `
        <form class="pj-box ol-user ol-pw" data-pw-form autocomplete="off">
          <div class="pj-head">
            <h3 id="olDlgT">修改密碼</h3>
            <button class="sk-dlg-x" type="button" data-x aria-label="關閉"><svg class="bk-i" aria-hidden="true"><use href="#i-close"/></svg></button>
          </div>
          <label class="pj-company">目前的密碼
            <input name="current" type="password" required autocomplete="current-password" />
          </label>
          <label class="pj-company">新密碼（至少 8 個字元）
            <input name="password" type="password" minlength="8" maxlength="100" required autocomplete="new-password" />
          </label>
          <label class="pj-company">再輸入一次新密碼
            <input name="again" type="password" minlength="8" maxlength="100" required autocomplete="new-password" />
          </label>
          <div class="pj-msg" role="status" ${msg ? '' : 'hidden'}>${esc(msg)}</div>
          <button class="sk-fill ol-setup-go" type="submit">儲存新密碼</button>
          <p class="pj-hint">忘記目前的密碼：請管理者在「帳號管理」幫你重設。</p>
        </form>`;
    userBtn.addEventListener('click', () => {
      dlg.innerHTML = userHTML();
      dlg.showModal();
    });
    dlg.addEventListener('click', async e => {
      if (e.target.closest('[data-pw]')) {
        dlg.innerHTML = pwHTML();
        dlg.querySelector('[name="current"]').focus();
        return;
      }
      if (!e.target.closest('[data-logout]')) return;
      await O.logout();
      location.hash = '';
      location.reload();
    });
    dlg.addEventListener('submit', async e => {
      const f = e.target.closest('[data-pw-form]');
      if (!f) return;
      e.preventDefault();
      if (f.password.value !== f.again.value) { dlg.innerHTML = pwHTML('兩次輸入的新密碼不一樣，請重新輸入'); return; }
      const btn = f.querySelector('[type="submit"]');
      btn.disabled = true;
      try {
        await O.changePassword(f.current.value, f.password.value);
      } catch (err) {
        dlg.innerHTML = pwHTML(err.message);
        return;
      }
      dlg.innerHTML = userHTML('密碼已更新，下次登入請用新密碼');
    });
  }
  // 沒有權限的按鈕不顯示（主網站一般使用者只能填表）
  document.getElementById('olManage').hidden = !can('manage');
  document.getElementById('olBackup').hidden = !can('backup');
  // 封面（離線版）：換手機、重新加入主畫面時，直接用備份檔還原，不必先建立新工地
  if (O.offline && can('backup')) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cv-restore';
    b.textContent = '換手機或重新加入主畫面？用備份檔還原資料';
    b.addEventListener('click', () => fileInput.click());
    document.getElementById('cvNews').before(b);
  }

  /* ---------- 封面「最新更新」（data/updates.json 由 更新紀錄.md 產生） ---------- */
  const SEEN_KEY = 'ol-seen-update';
  async function renderNews() {
    let list;
    try { list = await (await fetch('data/updates.json')).json(); } catch (e) { return; }
    if (!Array.isArray(list) || !list.length) return;
    let seen = null;
    try { seen = localStorage.getItem(SEEN_KEY); } catch (e) {}
    const block = u => `
      <div class="cv-news-day">
        <div class="cv-news-date">${esc(u.date)}${seen && u.date > seen ? '<span class="cv-new">NEW</span>' : ''}</div>
        <ul>${u.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>
      </div>`;
    const listEl = document.getElementById('cvNewsList');
    const more = document.getElementById('cvNewsMore');
    listEl.innerHTML = list.slice(0, 1).map(block).join('');
    more.hidden = list.length <= 1;
    more.onclick = () => { listEl.innerHTML = list.map(block).join(''); more.hidden = true; };
    document.getElementById('cvNews').hidden = false;
    try { localStorage.setItem(SEEN_KEY, list[0].date); } catch (e) {} // 下次開啟只標示更新的日期
  }

  /* ---------- 啟動 ---------- */
  // 封面不需要資料庫，先顯示；資料庫載入完成後才可進入工具（或直接回到原本開著的工具）
  route();
  renderNews();
  (async () => {
    try {
      await O.init();
      renderSelect();
      ready = true;
      route();
    } catch (e) {
      cover.hidden = true;
      content.hidden = false;
      content.innerHTML = `<div class="sk-empty">無法啟動：${esc(e.message)}</div>`;
    }
  })();
})();
