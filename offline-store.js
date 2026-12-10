/*! © 2026 黃柏偉 版權所有 All rights reserved. 未經書面同意，不得重製、改作或散布。 */
/**
 * 自主檢查表離線版：資料存在裝置本身（瀏覽器 IndexedDB），不需伺服器、不需網路
 * 提供與主網站相同介面的 SK_STORE（見 web-prototype/js/selfcheck-store-server.js），
 * 另加 OFFLINE 物件管理「工地」（工程名稱）與備份匯出／匯入。
 *
 * 資料：
 *   forms 表：每份檢查表 { id, project, template, location, date, contractor, sub, timing, marks,
 *             notes, review, signs, extras, fix, std, version, createdAt, updatedAt }
 *             fix：不合格項目的改善追蹤 {項目序號: {due 改善期限, done 改善完成日期, ph 改善照片}}（其他檢查項目的放在 extras 每列的 due、done、ph）
 *             ph：{b 改善前, m 改善中, a 改善後: [{f 照片 id, d 日期}]}，照片檔放在 files 表（F 開頭，與主網站 selfcheck.py clean_photos 相同）
 *             std：儲存時當下的管理標準修改 {項目序號: 文字}（之後工地再改，已填的表不會跟著變）
 *   kv 表   ：projects（工地清單 [{id, name, stds?}]；stds＝這個工地修改過的管理標準 {範本: {項目序號: 文字}}）、
 *             current（目前工地 id）、
 *             company（公司名稱，印在表頭，可空白）、customTemplates（使用者自己新增的範本 {C01: {...}}）、
 *             lastBackup（上次匯出備份的時間，用來提醒「超過 7 天沒備份」）
 *   平面圖巡查筆記（js/pages/plan-notes.js；與主網站 server/plans.py 格式相同）：
 *     sheets 表：裁掉圖框的平面圖 { id, project, floor, kind, name, w, h, cal（疊圖對位點，可無）, createdAt }
 *     pins 表  ：圖上的標記 { id, project, sheet, no, x, y, cat, status, text, unit, due, found, by, photos, fixPhotos, log, version… }
 *     files 表 ：圖檔與照片 { id, blob }
 *   施工日誌（js/pages/daily-log*.js；邀請碼解鎖後才有畫面，資料格式與主網站 server/dailylog.py 相同）：
 *     dlBoq 表 ：每個工地的標單與工程資料 { project, info, source, items, plan, importedAt, updatedAt, version }
 *     dlLogs 表：每日日誌 { id, project, date, …, sign 簽名, updatedAt, version }
 *   工地每日紀錄（js/pages/site-diary.js；簡易日誌，資料格式與主網站 server/sitediary.py 相同）：
 *     sdLogs 表 ：每天一筆 { id, project, date, weather, labor, equip, work, issues, tomorrow, photos: [{f, t}], by, updatedAt, version }
 *     sdFiles 表：照片 { id（D 開頭）, blob }
 * 新增工地時，自動為每份範本建立一份空白檢查表（與主網站相同）。
 * 自訂範本與內建範本一起使用；沒有越南文，切到越南文時顯示中文。
 */
(function () {
  const STORE_REV = 'c57a6c38ab77cf19071edfcea24ca4ed74265828fc3ff4c57200daa319188335'; // 資料格式識別碼
  const DB_NAME = 'selfcheck-offline';
  const BACKUP_APP = 'selfcheck-offline';
  const REMIND_DAYS = 7;
  let dbp = null;
  let tplCache = null; // 內建範本（data/templates.json）
  let custom = {};     // 自訂範本
  let company = '';

  /* ---------- IndexedDB 小工具 ---------- */
  function db() {
    dbp = dbp || new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 4);
      req.onupgradeneeded = e => {
        const d = req.result;
        if (e.oldVersion < 1) {
          d.createObjectStore('forms', { keyPath: 'id' }).createIndex('project', 'project');
          d.createObjectStore('kv', { keyPath: 'key' });
        }
        if (e.oldVersion < 2) { // 2026-11-09 平面圖巡查筆記
          d.createObjectStore('sheets', { keyPath: 'id' }).createIndex('project', 'project');
          d.createObjectStore('pins', { keyPath: 'id' }).createIndex('project', 'project');
          d.createObjectStore('files', { keyPath: 'id' });
        }
        if (e.oldVersion < 3) { // 2026-12-02 施工日誌
          d.createObjectStore('dlBoq', { keyPath: 'project' });
          d.createObjectStore('dlLogs', { keyPath: 'id' }).createIndex('project', 'project');
        }
        if (e.oldVersion < 4) { // 2026-12-06 工地每日紀錄
          d.createObjectStore('sdLogs', { keyPath: 'id' }).createIndex('project', 'project');
          d.createObjectStore('sdFiles', { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        // 別的分頁要升級資料庫時先關掉這邊，避免卡住
        req.result.onversionchange = () => { req.result.close(); dbp = null; };
        resolve(req.result);
      };
      req.onerror = () => reject(new Error('無法開啟裝置上的資料庫（可能是瀏覽器的無痕模式或儲存空間不足）'));
    });
    return dbp;
  }
  async function tx(stores, mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(stores, mode);
      let result, failure;
      t.oncomplete = () => resolve(result);
      t.onabort = () => reject(failure || t.error || new Error('資料庫寫入失敗（可能是儲存空間不足）'));
      function abort(err) {
        failure = err;
        try { t.abort(); } catch { reject(err); }
      }
      try { Promise.resolve(fn(t)).then(r => { result = r; }, abort); }
      catch (err) { abort(err); }
    });
  }
  const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const readKey = async (t, key) => (await req(t.objectStore('kv').get(key)))?.value;
  const putKey = (t, key, value) => t.objectStore('kv').put({ key, value });
  const kvGet = key => tx(['kv'], 'readonly', t => readKey(t, key));
  const newId = p => p + Math.random().toString(16).slice(2, 10) + Date.now().toString(16).slice(-4);
  const now = () => Math.floor(Date.now() / 1000);

  async function noteChange(t) {
    const [first, last] = await Promise.all(['firstChange', 'lastChange'].map(k => readKey(t, k)));
    const at = Math.max(Date.now() / 1000, (last || 0) + 0.000001);
    if (first == null) putKey(t, 'firstChange', at);
    putKey(t, 'lastChange', at);
  }
  function writeData(stores, apply, projectId) {
    return tx([...new Set(['kv', ...stores])], 'readwrite', async t => {
      if (projectId !== undefined && !(await readKey(t, 'projects') || []).some(p => p.id === projectId)) {
        throw new Error('這個工地已被刪除，請重新選擇工地。');
      }
      const result = await apply(t);
      await noteChange(t);
      return result;
    });
  }

  /* ---------- 範本（內建＋自訂） ---------- */
  async function templates() {
    if (!tplCache) {
      const res = await fetch('data/templates.json');
      if (!res.ok) throw new Error('無法讀取檢查表範本');
      tplCache = await res.json();
    }
    // 自訂範本用到新的工作類別時，接在內建類別後面
    const categories = [...tplCache.categories];
    Object.keys(custom).sort().forEach(id => { if (!categories.includes(custom[id].category)) categories.push(custom[id].category); });
    return { ...tplCache, categories, templates: { ...tplCache.templates, ...custom } };
  }

  const allForms = () => tx(['forms'], 'readonly', t => req(t.objectStore('forms').getAll()));
  const str = (v, max) => String(v ?? '').trim().slice(0, max);
  function cleanTemplate(t) {
    const title = str(t.title, 60);
    const category = str(t.category, 20);
    if (!title) throw new Error('請填寫檢查表名稱');
    if (!category) throw new Error('請填寫工作類別');
    const items = (Array.isArray(t.items) ? t.items : [])
      .map(it => [str(it && it[0], 200), str(it && it[1], 300)])
      .filter(([name]) => name);
    if (!items.length) throw new Error('至少要有一個檢查項目（空白的項目不會儲存）');
    if (items.length > 80) throw new Error('檢查項目最多 80 項');
    return { category, title, sub: str(t.sub, 60), items, custom: true };
  }
  // 新增（id 空白）或修改自訂範本；修改時舊表單的標記照項目順序保留
  async function saveTemplate(id, t) {
    const tpl = cleanTemplate(t);
    await templates();
    custom = await writeData(['forms'], async tr => {
      const saved = (await readKey(tr, 'customTemplates')) || {};
      const all = { ...tplCache.templates, ...saved };
      if (Object.entries(all).some(([k, x]) => k !== id && x.title === tpl.title)) {
        throw new Error(`已經有「${tpl.title}」這份檢查表，請換一個名稱`);
      }
      if (id && !saved[id]) throw new Error('這份自訂範本不存在或不能修改，請用「複製」另存一份');
      if (!id) {
        const next = Math.max(0, ...Object.keys(saved).map(k => parseInt(k.slice(1), 10) || 0)) + 1;
        id = 'C' + String(next).padStart(2, '0');
      }
      const forms = tr.objectStore('forms'), rows = await req(forms.getAll());
      const have = new Set();
      const n = tpl.items.length;
      for (const f of rows.filter(x => x.template === id)) {
        have.add(f.project);
        if (f.marks.length === n) continue;
        const marks = Array.from({ length: n }, (_, i) => f.marks[i] ?? null);
        const notes = Object.fromEntries(Object.entries(f.notes || {}).filter(([k]) => +k < n));
        forms.put({ ...f, marks, notes });
      }
      for (const p of (await readKey(tr, 'projects')) || []) {
        if (!have.has(p.id)) forms.add(blankForm(p.id, id, n));
      }
      saved[id] = tpl;
      putKey(tr, 'customTemplates', saved);
      return saved;
    });
    return id;
  }
  async function deleteTemplate(id) {
    custom = await writeData(attachmentStores, async t => {
      const saved = (await readKey(t, 'customTemplates')) || {};
      if (!saved[id]) throw new Error('這份自訂範本不存在或不能刪除');
      const gone = (await req(t.objectStore('forms').getAll())).filter(f => f.template === id);
      gone.forEach(f => t.objectStore('forms').delete(f.id));
      await deleteUnreferencedFiles(t, gone.flatMap(formPhotos));
      const list = await readKey(t, 'projects');
      for (const project of list) {
        if (!project.stds?.[id]) continue;
        delete project.stds[id];
        if (!Object.keys(project.stds).length) delete project.stds;
      }
      putKey(t, 'projects', list);
      delete saved[id];
      putKey(t, 'customTemplates', saved);
      return saved;
    });
    await refresh();
  }
  // 這份範本在所有工地已填寫過幾份（修改、刪除前提醒用）
  const templateUsage = async id => (await allForms()).filter(f => f.template === id && f.version > 0).length;

  function blankForm(project, tid, n, location = '') {
    const t = now();
    return {
      id: newId('L'), project, template: tid, location, date: '', contractor: '', sub: '', timing: [],
      marks: Array(n).fill(null), notes: {}, review: { status: null, date: '', title: '' }, signs: {},
      version: 0, userCreated: false, createdAt: t, updatedAt: t,
    };
  }
  /* ---------- 工地（工程名稱） ---------- */
  const DEFAULT_PROJECT = '我的工地'; // 第一次開啟時的暫用名稱，進入檢查表時會請使用者改成實際工地名稱
  let projects = [];
  let current = null;
  let placeholderId;

  let storageState = { persisted: null, usageMB: null, quotaMB: null };
  async function refreshStorageState() {
    try {
      if (navigator.storage && navigator.storage.persist) {
        // 先問是否已經長期保存；還沒才申請。結果要留下來給 UI 顯示（不是丟掉）。
        let persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
        if (!persisted) { try { persisted = await navigator.storage.persist(); } catch (e) { persisted = false; } }
        storageState.persisted = persisted;
      }
      if (navigator.storage && navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (est && est.usage != null) storageState.usageMB = +(est.usage / 1048576).toFixed(1);
        if (est && est.quota != null) storageState.quotaMB = +(est.quota / 1048576).toFixed(0);
      }
    } catch (e) {}
    try { document.documentElement.dataset.storagePersisted = storageState.persisted ? '1' : '0'; } catch (e) {}
  }

  async function refresh() {
    const previous = current;
    const state = await tx(['kv'], 'readwrite', async t => {
      const [list = [], selected, definitions = {}, co = '', placeholder] = await Promise.all(
        ['projects', 'current', 'customTemplates', 'company', 'placeholderId'].map(key => readKey(t, key)));
      const gone = previous != null && !list.some(p => p.id === previous);
      // 別頁切換工地時，正在編輯的分頁仍隸屬原工地。
      const active = list.some(p => p.id === previous) ? previous :
        (!gone && list.some(p => p.id === selected) ? selected : list[0]?.id);
      if (active && (gone || !list.some(p => p.id === selected))) putKey(t, 'current', active);
      return { list, definitions, co, active, placeholder, gone };
    });
    projects = state.list;
    current = state.active;
    custom = state.definitions;
    company = state.co;
    placeholderId = state.placeholder;
    return { currentGone: state.gone };
  }

  function isPlaceholder(id) {
    return projects.some(p => p.id === id && p.name === DEFAULT_PROJECT) &&
      (placeholderId === undefined || placeholderId === id);
  }

  async function init() {
    refreshStorageState();
    await templates();
    await tx(['forms', 'kv'], 'readwrite', async t => {
      let list = (await readKey(t, 'projects')) || [];
      if (!list.length) {
        const id = newId('P');
        list = [{ id, name: DEFAULT_PROJECT }];
        putKey(t, 'projects', list);
        putKey(t, 'placeholderId', id);
        putKey(t, 'current', id);
      } else if (await readKey(t, 'placeholderId') === undefined) {
        // 舊裝置僅在升級時用舊名稱辨認一次，之後以工地 ID 追蹤。
        putKey(t, 'placeholderId', list.find(p => p.name === DEFAULT_PROJECT)?.id || null);
      }
      await reconcileForms(t, tplCache, (await readKey(t, 'customTemplates')) || {}, list);
    });
    await refresh();
  }
  /* 範本的管理標準升級（templates.json stdLegacy）：之前就填好的表保留當時的標準（存進 f.std）
     這台裝置第一次載入新範本時，把所有填過的表都補上舊標準（記在 kv stdLegacyDone，只做一次）；
     匯入的備份檔則看表單時間（升級前存的才補）。只補還沒有的項目 */
  function applyLegacy(f, e) {
    const old = e.templates[f.template];
    if (!old || !(f.version > 0)) return false;
    const std = f.std || {};
    const add = Object.fromEntries(Object.entries(old)
      .filter(([k]) => !(k in std) && +k < (f.marks || []).length).map(([k, v]) => [k, v[0]]));
    if (!Object.keys(add).length) return false;
    f.std = { ...add, ...std };
    return true;
  }
  async function reconcileForms(t, builtins, customSet, list) {
    const store = t.objectStore('forms');
    const rows = await req(store.getAll());
    const done = (await readKey(t, 'stdLegacyDone')) || [];
    const legacy = (builtins.stdLegacy || []).filter(entry => !done.includes(entry.id));
    const catalog = { ...builtins.templates, ...customSet };
    const present = new Map(list.map(p => [p.id, new Set()]));
    const changed = new Set();
    for (const f of rows) {
      present.get(f.project)?.add(f.template);
      for (const m of builtins.migrations || []) {
        if (f.template !== m.template || f.marks.length !== m.fromItems || !catalog[f.template]) continue;
        const marks = Array(catalog[f.template].items.length).fill(null), notes = {};
        m.map.forEach((to, from) => {
          marks[to] = f.marks[from];
          if (f.notes?.[from] != null) notes[to] = f.notes[from];
        });
        Object.assign(f, { marks, notes });
        changed.add(f);
      }
      for (const entry of legacy) if (applyLegacy(f, entry)) changed.add(f);
    }
    for (const f of numberDefects(rows)) changed.add(f);
    for (const f of changed) store.put(f);
    for (const [pid, have] of present) {
      for (const [tid, tpl] of Object.entries(catalog)) {
        if (!have.has(tid)) store.add(blankForm(pid, tid, tpl.items.length));
      }
    }
    if (legacy.length) putKey(t, 'stdLegacyDone', [...done, ...legacy.map(e => e.id)]);
  }
  const formsOf = project => tx(['forms'], 'readonly', t =>
    req(t.objectStore('forms').index('project').getAll(project)));

  function cleanName(name, exceptId, list) {
    name = String(name || '').trim();
    if (!name || name.length > 50) throw new Error('工地名稱需為 1～50 個字');
    if (list.some(p => p.name === name && p.id !== exceptId)) throw new Error(`工地「${name}」已存在`);
    return name;
  }
  async function addProject(name) {
    await templates();
    const p = { id: newId('P'), name };
    projects = await writeData(['forms'], async t => {
      const list = (await readKey(t, 'projects')) || [];
      p.name = cleanName(name, null, list);
      const catalog = { ...tplCache.templates, ...(await readKey(t, 'customTemplates')) };
      for (const id of Object.keys(catalog).sort()) t.objectStore('forms').add(blankForm(p.id, id, catalog[id].items.length));
      list.push(p);
      putKey(t, 'projects', list);
      return list;
    });
    return p;
  }
  async function changeProject(id, edit) {
    const result = await writeData([], async t => {
      const list = (await readKey(t, 'projects')) || [];
      const p = list.find(item => item.id === id);
      if (!p) throw new Error('這個工地已被刪除，請重新選擇工地。');
      const value = await edit(p, list, t);
      putKey(t, 'projects', list);
      return { list, value };
    });
    projects = result.list;
    return result.value;
  }
  async function renameProject(id, name) {
    await changeProject(id, async (p, list, t) => {
      p.name = cleanName(name, id, list);
      if (p.name !== DEFAULT_PROJECT && (await readKey(t, 'placeholderId')) === id) putKey(t, 'placeholderId', null);
    });
    placeholderId = await kvGet('placeholderId');
  }
  const projectStores = ['kv', 'forms', 'sheets', 'pins', 'files', 'dlBoq', 'dlLogs', 'sdLogs', 'sdFiles'];
  async function inspectProject(t, id) {
    const list = (await readKey(t, 'projects')) || [];
    const project = list.find(p => p.id === id);
    const [forms, sheets, pins, dlLogs, sdLogs] = await Promise.all(
      ['forms', 'sheets', 'pins', 'dlLogs', 'sdLogs'].map(s => req(t.objectStore(s).index('project').getAll(id))));
    const boq = await req(t.objectStore('dlBoq').getKey(id));
    const allOverlayRows = (await readKey(t, 'overlays')) || [];
    const overlays = allOverlayRows.filter(o => o.project === id);
    const usage = {
      forms: forms.filter(f => f.version > 0).length,
      located: forms.filter(f => f.version === 0 && (f.location || f.date)).length,
      sdLogs: sdLogs.length, sdPhotos: new Set(sdLogs.flatMap(sdPhotos)).size,
      dlLogs: dlLogs.length, boq: boq !== undefined, sheets: sheets.length, pins: pins.length,
      overlays: overlays.length, stds: !!Object.keys(project?.stds || {}).length,
      vendors: (project?.vendors || []).length,
    };
    // 自動刪除前要能辨認每份種子表。舊表未記來源，與手動另開的空白表無法區分。
    const expected = Object.keys({ ...tplCache?.templates, ...await readKey(t, 'customTemplates') });
    const actual = new Set(forms.map(f => f.template));
    const pristineForms = !!tplCache && expected.length === forms.length && expected.every(tid => actual.has(tid)) && forms.every(f =>
      f.userCreated === false && f.version === 0 && !f.location && !f.date && !f.contractor && !f.sub && !(f.timing || []).length &&
      Array.isArray(f.marks) && f.marks.every(m => m == null) && !Object.values(f.review || {}).some(Boolean) &&
      ['notes', 'signs', 'fix', 'extras', 'iph', 'meas', 'std'].every(k => !Object.keys(f[k] || {}).length));
    usage.pristine = !!project && !Object.values(usage).some(Boolean) && pristineForms;
    return { list, forms, sheets, pins, sdLogs, dlLogs, overlays, allOverlayRows, usage };
  }
  const projectUsage = id => tx(projectStores, 'readonly', async t => (await inspectProject(t, id)).usage);
  async function deleteProject(id, { onlyIfPristine = false } = {}) {
    const expectedPlaceholder = isPlaceholder(id);
    const changed = await tx(projectStores, 'readwrite', async t => {
      const state = await inspectProject(t, id);
      const project = state.list.find(p => p.id === id);
      if (!project) return false;
      if (onlyIfPristine && (!state.usage.pristine ||
        (expectedPlaceholder && (project.name !== DEFAULT_PROJECT || (await readKey(t, 'placeholderId')) !== id)))) return false;
      if (state.list.length === 1) {
        if (onlyIfPristine) return false;
        throw new Error('至少要保留一個工地');
      }
      const files = new Set([...state.forms.flatMap(formPhotos), ...state.sheets.map(s => s.id),
        ...state.pins.flatMap(pinFiles), ...state.overlays.flatMap(overlayFiles)]);
      const photos = new Set(state.sdLogs.flatMap(sdPhotos));

      for (const store of ['forms', 'sheets', 'pins', 'sdLogs', 'dlLogs']) {
        for (const row of state[store]) t.objectStore(store).delete(row.id);
      }
      t.objectStore('dlBoq').delete(id);
      putKey(t, 'overlays', state.allOverlayRows.filter(o => o.project !== id));
      await deleteUnreferencedFiles(t, files);
      await deleteUnreferencedFiles(t, photos, 'sdFiles');
      const remaining = state.list.filter(p => p.id !== id);
      putKey(t, 'projects', remaining);
      if ((await readKey(t, 'current')) === id) putKey(t, 'current', remaining[0].id);
      if ((await readKey(t, 'placeholderId')) === id) putKey(t, 'placeholderId', null);
      if (!onlyIfPristine) await noteChange(t);
      return true;
    });
    if (changed) await refresh();
    return changed;
  }
  async function setCurrent(id) {
    await tx(['kv'], 'readwrite', async t => {
      if (!((await readKey(t, 'projects')) || []).some(p => p.id === id)) throw new Error('這個工地已被刪除');
      putKey(t, 'current', id);
    });
    current = id;
  }
  // 修改目前工地的一項管理標準；空白或與範本相同＝恢復原本。回傳這份範本修改過的標準
  const MAX_STD = 300;
  const siteStds = () => (projects.find(p => p.id === current) || {}).stds || {};
  async function setSiteStd(template, index, text) {
    const id = current;
    await templates();
    text = String(text ?? '').trim();
    if (text.length > MAX_STD) throw new Error(`管理標準最多 ${MAX_STD} 個字`);
    return changeProject(id, async (project, list, t) => {
      const userTemplates = (await readKey(t, 'customTemplates')) || {};
      const item = (userTemplates[template] || tplCache.templates[template])?.items[index];
      if (!item) throw new Error('找不到這個檢查項目');
      const stds = project.stds || {}, group = stds[template] || {};
      if (!text || text === item[1]) delete group[index]; else group[index] = text;
      if (Object.keys(group).length) stds[template] = group; else delete stds[template];
      if (Object.keys(stds).length) project.stds = stds; else delete project.stds;
      return group;
    });
  }
  // 匯入備份用：只留文字欄位、限長
  function cleanStds(stds) {
    if (!stds || typeof stds !== 'object') return null;
    const out = {};
    Object.entries(stds).forEach(([tid, m]) => {
      if (!m || typeof m !== 'object') return;
      const t = {};
      Object.entries(m).forEach(([k, v]) => { if (/^\d+$/.test(k) && typeof v === 'string' && v.trim()) t[k] = v.trim().slice(0, MAX_STD); });
      if (Object.keys(t).length) out[tid] = t;
    });
    return Object.keys(out).length ? out : null;
  }
  const savedCount = async id => (await formsOf(id)).filter(f => f.version > 0).length;

  /* ---------- 備份 ---------- */
  const backupChanges = new WeakMap();
  let latestBackupSecond;
  // opts.sdPhotos：工地每日紀錄照片 all 全部／month 最近 1 個月／none 不放（備份檔太大時用）
  async function exportBackup(opts = {}) {
    const selected = current;
    const started = now();
    const snapshot = await tx(projectStores, 'readonly', async t => {
      const all = s => req(t.objectStore(s).getAll());
      const [list, settings, savedCompany, ov, forms, sheets, pins, files, boqs, logs, days] = await Promise.all([
        readKey(t, 'projects'), readKey(t, 'customTemplates'), readKey(t, 'company'), readKey(t, 'overlays'),
        ...['forms', 'sheets', 'pins', 'files', 'dlBoq', 'dlLogs', 'sdLogs'].map(all),
      ]);
      const ago = new Date(Date.now() - 31 * 864e5);
      const since = opts.sdPhotos === 'none' ? '9999' : opts.sdPhotos === 'month'
        ? new Date(ago - ago.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : '';
      const ids = new Set(days.filter(l => l.date >= since).flatMap(sdPhotos));
      const photos = await Promise.all([...ids].map(id => req(t.objectStore('sdFiles').get(id))));
      const data = {
        app: BACKUP_APP, format: 1, exportedAt: new Date().toISOString(),
        projects: list || [], current: list?.some(p => p.id === selected) ? selected : list?.[0]?.id,
        company: savedCompany || '', customTemplates: settings || {}, forms,
        plans: { sheets, pins, overlays: ov || [], files: {} },
      };
      if (boqs.length || logs.length) data.dailylog = { boqs: Object.fromEntries(boqs.map(({ project, ...b }) => [project, b])), logs };
      if (days.length) data.sitediary = { logs: days.map(publicSiteLog), files: {} };
      return { data, files, photos, through: (await readKey(t, 'lastChange')) || 0 };
    });
    // Blob 隨唯讀交易取得；較慢的編碼在交易完成後做，避免阻塞現場存檔。
    for (const f of snapshot.files) snapshot.data.plans.files[f.id] = await toDataURL(f.blob);
    for (const f of snapshot.photos) if (f) snapshot.data.sitediary.files[f.id] = await toDataURL(f.blob);
    backupChanges.set(snapshot.data, snapshot.through);
    // 舊呼叫端只傳整秒；同一秒有兩份檔案時，以較早的一份為準，避免漏掉待備份的修改。
    if (!latestBackupSecond || started >= latestBackupSecond.at) {
      const through = latestBackupSecond?.at === started ? Math.min(latestBackupSecond.through, snapshot.through) : snapshot.through;
      latestBackupSecond = { at: started, through };
    }
    return snapshot.data;
  }
  async function markBackedUp(at, data) {
    const useNow = at === undefined;
    if (useNow) at = Date.now() / 1000;
    if (!Number.isFinite(at) || at <= 0) throw Error('備份時間不正確');
    await tx(['kv'], 'readwrite', async t => {
      const last = (await readKey(t, 'lastBackup')) || 0;
      if (at < last) return;
      const through = useNow ? (await readKey(t, 'lastChange')) || 0
        : backupChanges.get(data) ?? (latestBackupSecond?.at === at ? latestBackupSecond.through : at);
      const prior = (await readKey(t, 'lastBackupChange')) || 0;
      putKey(t, 'lastBackupChange', Math.max(prior, through));
      putKey(t, 'lastBackup', at);
    });
  }
  async function backupDue() {
    return tx(['kv', 'forms', 'sdLogs'], 'readonly', async t => {
      const [saved, change, first, covered] = await Promise.all(
        ['lastBackup', 'lastChange', 'firstChange', 'lastBackupChange'].map(k => readKey(t, k)));
      const last = saved || 0;
      let since = last || first;
      if (change != null) {
        if (change <= (covered ?? last)) return null;
        since = since || change;
      } else {
        // 升級前已存在的資料沒有 lastChange，沿用舊版的提醒範圍。
        const rows = await req(t.objectStore('forms').getAll());
        const logs = await req(t.objectStore('sdLogs').getAll());
        const pending = rows.filter(f => f.version > 0).map(f => f.updatedAt)
          .concat(logs.map(l => Date.parse(l.updatedAt) / 1000)).filter(at => at > last);
        if (!pending.length) return null;
        since = last || pending.reduce((a, b) => Math.min(a, b));
      }
      const days = Math.floor((Date.now() / 1000 - since) / 86400);
      return days >= REMIND_DAYS ? { days, never: !last } : null;
    });
  }
  function backupObject(value, label) {
    if (value === undefined) return {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(label + ' 格式錯誤，應為物件');
    return value;
  }
  function backupRows(value, label) {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw Error(label + ' 格式錯誤，應為清單');
    return value;
  }
  function backupId(id, label) {
    if (typeof id !== 'string' || !id.trim() || Object.hasOwn(Object.prototype, id)) throw Error(label + ' 缺少有效識別碼');
    return id;
  }
  async function decodePhoto(url, label) {
    if (typeof url !== 'string' || !/^data:image\/(jpeg|png);base64,/.test(url)) throw Error(label + ' 圖檔格式不正確');
    try {
      const blob = await (await fetch(url)).blob();
      if (!blob.size) throw Error();
      const preview = new Image();
      const objectUrl = URL.createObjectURL(blob);
      try {
        preview.src = objectUrl;
        await preview.decode();
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
      return blob;
    } catch {
      throw Error(label + ' 圖檔無法解碼');
    }
  }
  async function backupFiles(value, label, validId) {
    const files = new Map();
    for (const [id, url] of Object.entries(backupObject(value, label))) {
      if (!validId(id)) throw Error(label + ' 圖檔識別碼不正確');
      files.set(id, await decodePhoto(url, label + ' ' + id));
    }
    return files;
  }
  async function prepareBackupForm(f) {
    backupId(f?.id, '檢查表'); backupId(f.project, '檢查表工地'); backupId(f.template, '檢查表範本');
    if (!Array.isArray(f.marks)) throw Error('檢查表缺少檢查結果清單');
    if (f.date != null && typeof f.date !== 'string') throw Error('檢查表日期格式不正確');
    const timing = backupRows(f.timing ?? [], '檢查時機');
    const extras = backupRows(f.extras ?? [], '自填項目');
    for (const key of ['notes', 'fix', 'iph', 'meas', 'std', 'signs', 'review']) backupObject(f[key] ?? {}, '檢查表 ' + key);
    const photoList = list => {
      for (const p of backupRows(list, '檢查照片')) if (!okFile(p?.f)) throw Error('檢查照片識別碼不正確');
    };
    for (const row of [...Object.values(f.fix || {}), ...extras]) {
      backupObject(row, '檢查項目');
      for (const list of Object.values(backupObject(row.ph ?? {}, '改善照片'))) photoList(list);
    }
    for (const list of Object.values(f.iph || {})) photoList(list);
    for (const pair of Object.values(f.meas || {})) backupRows(pair, '設計值與實測值');
    for (const url of Object.values(f.signs || {})) if (url) await decodePhoto(url, '檢查表簽名');
    return { ...f, timing, ...(f.std ? { std: { ...f.std } } : {}) };
  }
  async function prepareBackup(data) {
    if (!data || data.app !== BACKUP_APP || !Array.isArray(data.projects) || !Array.isArray(data.forms)) {
      throw Error('這不是 Bokey 工具箱（離線版）的備份檔');
    }
    const incomingProjects = data.projects.map(p => {
      backupId(p?.id, '工地');
      if (typeof p.name !== 'string' || !p.name.trim()) throw Error('工地名稱空白');
      const stds = backupObject(p.stds ?? {}, '工地標準');
      for (const [id, items] of Object.entries(stds)) { backupId(id, '工地標準'); backupObject(items, '工地標準'); }
      return { id: p.id, name: str(p.name, 50), stds: cleanStds(stds), vendors: cleanVendors(backupRows(p.vendors ?? [], '廠商')) };
    });
    const incomingTemplates = new Map();
    for (const [id, def] of Object.entries(backupObject(data.customTemplates, '自訂範本'))) {
      if (!/^C\d+$/.test(id)) throw Error('自訂範本號碼不正確');
      if (!Array.isArray(def?.items) || def.items.some(item => !Array.isArray(item) || typeof item[0] !== 'string' || !item[0].trim())) {
        throw Error(id + ' 自訂範本的檢查項目格式不正確');
      }
      incomingTemplates.set(id, cleanTemplate(def));
    }
    const forms = [];
    for (const f of data.forms) forms.push(await prepareBackupForm(f));
    return { projects: incomingProjects, custom: incomingTemplates, forms, company: str(data.company, 40),
      plans: await preparePlans(backupObject(data.plans, '平面圖')),
      daily: await prepareDailyLog(backupObject(data.dailylog, '施工日誌')),
      diary: await prepareSiteDiary(backupObject(data.sitediary, '工地每日紀錄')) };
  }
  function backupCatalog(incoming, existingProjects, existingCustom) {
    const byProject = new Map(existingProjects.map(p => [p.id, p]));
    const nextCustom = { ...existingCustom };
    const conflicts = new Map();
    for (const [id, def] of incoming.custom) {
      if (existingCustom[id] && JSON.stringify(cleanTemplate(existingCustom[id])) !== JSON.stringify(def)) {
        conflicts.set(id, { id, local: existingCustom[id].title, backup: def.title, forms: 0 });
      } else nextCustom[id] = def;
    }
    for (const p of incoming.projects) {
      const prior = byProject.get(p.id);
      const stds = { ...p.stds };
      for (const id of conflicts.keys()) {
        if (prior?.stds?.[id]) stds[id] = prior.stds[id]; else delete stds[id];
      }
      const vendors = cleanVendors([...(prior?.vendors || []), ...p.vendors]);
      byProject.set(p.id, { id: p.id, name: p.name, ...(Object.keys(stds).length ? { stds } : {}), ...(vendors.length ? { vendors } : {}) });
    }
    const forms = [];
    const skippedFiles = new Set();
    for (const f of incoming.forms) {
      const conflict = conflicts.get(f.template);
      if (conflict) {
        conflict.forms++;
        for (const id of formPhotos(f)) skippedFiles.add(id);
      } else forms.push(f);
    }
    return { byProject, nextCustom, forms, skippedFiles, skipped: [...conflicts.values()] };
  }

  // 附件先解碼；進入寫入交易後以當下版本判定衝突，九張表一起提交或回復。
  async function importBackup(data) {
    let result;
    try {
      const incoming = await prepareBackup(data);
      await templates();
      result = await writeData(['kv', 'forms', 'sheets', 'pins', 'files', 'dlBoq', 'dlLogs', 'sdLogs', 'sdFiles'], async t => {
        const [localProjects, localCustom, localCompany, boqKeys] = await Promise.all([
          readKey(t, 'projects'), readKey(t, 'customTemplates'), readKey(t, 'company'),
          incoming.daily.logs.length ? req(t.objectStore('dlBoq').getAllKeys()) : [],
        ]);
        const catalog = backupCatalog(incoming, localProjects || [], localCustom || {});
        const { byProject, nextCustom, forms, skippedFiles, skipped } = catalog;
        const mergedProjects = [...byProject.values()];
        const mergedCompany = localCompany || incoming.company;
        for (const row of [...forms, ...incoming.plans.sheets, ...incoming.plans.overlays, ...incoming.daily.boqs, ...incoming.daily.logs, ...incoming.diary.logs]) {
          if (!byProject.has(row.project)) throw Error('資料引用不存在的工地：' + row.project);
        }
        const boqProjects = new Set([...boqKeys, ...incoming.daily.boqs.map(b => b.project)]);
        if (incoming.daily.logs.some(l => !boqProjects.has(l.project))) throw Error('施工日誌缺少所屬標單');
        for (const f of forms) {
          for (const e of tplCache.stdLegacy || []) if ((f.updatedAt || 0) < e.before) applyLegacy(f, e);
        }
        await importPlans(t, incoming.plans, forms, skippedFiles);
        const dailylog = await importDailyLog(t, incoming.daily);
        const sitediary = await importSiteDiary(t, incoming.diary);
        for (const f of forms) t.objectStore('forms').put(f);
        putKey(t, 'projects', mergedProjects);
        putKey(t, 'customTemplates', nextCustom);
        putKey(t, 'company', mergedCompany);
        await reconcileForms(t, tplCache, nextCustom, mergedProjects);
        return { mergedProjects, nextCustom, mergedCompany,
          report: { projects: incoming.projects.length, forms: forms.length, templates: incoming.custom.size - skipped.length,
            pins: incoming.plans.pins.length, dailylog, sitediary, skipped } };
      });
    } catch (err) {
      const message = err?.name === 'QuotaExceededError' ? '儲存空間不足' : (err?.message || '資料庫寫入失敗');
      throw Error('無法還原：' + message + '。原有資料不受影響。');
    }
    projects = result.mergedProjects;
    custom = result.nextCustom;
    company = result.mergedCompany;
    return result.report;
  }
  async function setCompany(name) {
    const value = str(name, 40);
    await writeData([], t => { putKey(t, 'company', value); });
    company = value;
  }

  /* ---------- 平面圖巡查筆記（與主網站 js/server-store.js 的 PLAN_STORE 相同介面） ---------- */
  const CATS = ['土建', '機電', '消防', '職安', '其他']; // 2026-11-23 水電併入機電、加消防
  const STATUSES = ['open', 'doing', 'done', 'info'];
  const pinFiles = p => [...(p.photos || []), ...(p.fixPhotos || [])];
  const getOne = (store, id) => tx([store], 'readonly', t => req(t.objectStore(store).get(id)));
  // 兩個查詢先一起送出再等結果（Safari 舊版在 await 之後交易可能已結束）
  const plansOf = project => tx(['sheets', 'pins', 'kv'], 'readonly', t => Promise.all([
    req(t.objectStore('sheets').index('project').getAll(project)),
    req(t.objectStore('pins').index('project').getAll(project)),
    req(t.objectStore('kv').get('overlays')),
  ]).then(([sheets, pins, ov]) => ({ sheets, pins, overlays: ((ov && ov.value) || []).filter(o => o.project === project) })));
  /* 疊圖比對（2026-11-27）：kv「overlays」存所有工地的疊圖組（與主網站 plans.py clean_overlay 相同格式），圖檔在 files 表 */
  const OV_COLORS = ['red', 'blue', 'green', 'purple', 'orange'];
  const overlayFiles = o => [o.base.file, ...o.layers.map(l => l.file)];
  const attachmentStores = ['files', 'sheets', 'pins', 'forms'];
  // 合併備份後，不同紀錄可能共用同一個圖檔。先寫回／移除紀錄，再檢查還有哪些紀錄需要它。
  async function deleteUnreferencedFiles(t, ids, fileStore = 'files') {
    const unused = new Set(ids);
    if (!unused.size) return;
    const sources = fileStore === 'sdFiles' ? [['sdLogs', sdPhotos]] :
      [['sheets', sheet => [sheet.id]], ['pins', pinFiles], ['forms', formPhotos]];
    for (const [store, references] of sources) {
      const rows = await req(t.objectStore(store).getAll());
      for (const row of rows) for (const id of references(row)) unused.delete(id);
      if (!unused.size) return;
    }
    if (fileStore === 'files') {
      for (const overlay of (await readKey(t, 'overlays')) || []) {
        for (const id of overlayFiles(overlay)) unused.delete(id);
      }
    }
    for (const id of unused) t.objectStore(fileStore).delete(id);
  }
  function cleanLayerView(x, old) {
    const num = (v, lo, hi, d) => (Number.isFinite(+v) && v !== '' && v != null ? Math.min(hi, Math.max(lo, +v)) : d);
    return {
      color: OV_COLORS.includes(x.color) ? x.color : (old.color || 'red'),
      alpha: num(x.alpha, 0.1, 1, old.alpha ?? 0.85),
      dx: num(x.dx, -5000, 5000, old.dx ?? 0), dy: num(x.dy, -5000, 5000, old.dy ?? 0),
      bold: 'bold' in x ? !!x.bold : !!old.bold, // 2026-12-04 彩色線加粗
    };
  }
  function cleanOverlay(o, old) {
    const floor = str(o.floor, 20);
    if (!floor) throw new Error('請填寫樓層，例如 B2F');
    const out = { name: str(o.name, 80), floor };
    if (old) { // 2026-11-28 起可加圖層、移除圖層（依圖檔對照；沒帶 file 時照順序對）
      const ls = (Array.isArray(o.layers) ? o.layers : []).filter(x => x && typeof x === 'object');
      if (!ls.length || !ls.every(x => x.file)) {
        out.layers = old.layers.map((l, i) => ({ ...l, ...cleanLayerView(ls[i] || {}, l) }));
        return out;
      }
      const seen = new Set();
      out.layers = [];
      for (const x of ls.slice(0, 4)) {
        if (seen.has(x.file)) continue;
        seen.add(x.file);
        const l = old.layers.find(y => y.file === x.file);
        if (l) out.layers.push({ ...l, ...cleanLayerView(x, l) });
        else if (okFile(x.file) && x.file !== old.base.file) out.layers.push({ file: x.file, label: str(x.label, 80), ...cleanLayerView(x, {}) });
        else throw new Error('圖檔不完整，請重新加入這張圖');
      }
      if (!out.layers.length) throw new Error('至少要留一張疊上來的圖');
      return out;
    }
    const w = Math.round(+o.w || 0), h = Math.round(+o.h || 0);
    if (!(w > 0 && w <= 20000 && h > 0 && h <= 20000)) throw new Error('圖片尺寸不正確');
    const layers = (Array.isArray(o.layers) ? o.layers : []).filter(x => x && okFile(x.file)).slice(0, 4);
    if (!o.base || !okFile(o.base.file) || !layers.length) throw new Error('圖檔不完整，請重新裁切');
    const ref = cleanRef(o.ref);
    return { ...out, w, h, base: { file: o.base.file, label: str(o.base.label, 80) },
      layers: layers.map(x => ({ file: x.file, label: str(x.label, 80), ...cleanLayerView(x, {}) })), ...(ref ? { ref } : {}) };
  }
  // 裁切位置（之後加圖層自動粗對位用，同主網站 plans.py clean_ref）
  function cleanRef(r) {
    if (!r || typeof r !== 'object') return null;
    const out = {};
    for (const k of ['bw', 'bh', 'x0', 'y0', 'f']) { if (!Number.isFinite(+r[k]) || r[k] === null || r[k] === '') return null; out[k] = +r[k]; }
    for (const k of ['fx', 'fy']) { if (r[k] == null) out[k] = null; else if (Number.isFinite(+r[k])) out[k] = +r[k]; else return null; }
    if (!(out.bw > 0 && out.bw <= 20000 && out.bh > 0 && out.bh <= 20000 && out.f > 0 && out.f <= 20)) return null;
    return out;
  }
  async function saveOverlay(o) {
    const project = current;
    return writeData(attachmentStores, async t => {
      const list = (await readKey(t, 'overlays')) || [];
      let saved, removed = [];
      if (o.id) {
        const i = list.findIndex(x => x.id === o.id && x.project === project);
        if (i < 0) throw new Error('找不到這組疊圖，可能已被刪除');
        const before = overlayFiles(list[i]);
        saved = list[i] = { ...list[i], ...cleanOverlay(o, list[i]), updatedAt: now() };
        const keep = new Set(overlayFiles(saved));
        removed = before.filter(f => !keep.has(f));
      } else {
        saved = { id: newId('O'), project, ...cleanOverlay(o), createdAt: now(), updatedAt: now() };
        list.push(saved);
      }
      putKey(t, 'overlays', list);
      await deleteUnreferencedFiles(t, removed);
      return saved;
    }, project);
  }
  async function deleteOverlay(id) {
    const project = current;
    await writeData(attachmentStores, async t => {
      const list = (await readKey(t, 'overlays')) || [];
      const overlay = list.find(x => x.id === id && x.project === project);
      if (!overlay) return;
      putKey(t, 'overlays', list.filter(x => x !== overlay));
      await deleteUnreferencedFiles(t, overlayFiles(overlay));
    }, project);
  }
  const urls = new Map(); // 圖檔 id → 物件網址（同一張圖只建立一次）
  async function fileURL(id) {
    if (!urls.has(id)) {
      const rec = await getOne('files', id);
      if (!rec) throw new Error('找不到圖檔');
      urls.set(id, URL.createObjectURL(rec.blob));
    }
    return urls.get(id);
  }
  const fileId = prefix => prefix + Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
  async function putFile(prefix, blob) {
    const id = fileId(prefix);
    await writeData(['files'], t => { t.objectStore('files').add({ id, blob }); }, current);
    return id;
  }
  function cleanSheet(s) {
    const floor = str(s.floor, 20);
    if (!floor) throw new Error('請填寫樓層，例如 B2F');
    return { floor, kind: str(s.kind, 20) || '其他', name: str(s.name, 80) };
  }
  // 疊圖對位點 {p1: {x, y, label}, p2: {...}}（與主網站 plans.clean_cal 相同）；null＝清除
  function cleanCal(cal) {
    if (cal == null) return null;
    const pt = p => {
      const x = +(p && p.x), y = +(p && p.y);
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw new Error('對位點要在圖面範圍內');
      return { x, y, label: str(p.label, 12) };
    };
    const out = { p1: pt(cal.p1), p2: pt(cal.p2) };
    if (Math.abs(out.p1.x - out.p2.x) + Math.abs(out.p1.y - out.p2.y) < 0.02) throw new Error('兩個對位點太近，請選相距遠一點的軸線交點');
    return out;
  }
  const okFile = f => typeof f === 'string' && /^[SF][0-9a-f]{16}$/.test(f);
  function cleanPin(p) {
    const text = str(p.text, 1000);
    if (!text) throw new Error('請寫下狀況說明');
    const clamp = v => Math.min(1, Math.max(0, +v || 0));
    const due = str(p.due, 10), found = str(p.found, 16);
    return {
      x: clamp(p.x), y: clamp(p.y), cat: p.cat === '水電' ? '機電' : CATS.includes(p.cat) ? p.cat : '其他',
      status: STATUSES.includes(p.status) ? p.status : 'open', text, unit: str(p.unit, 40),
      due: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : '', found: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(found) ? found : '',
      by: str(p.by, 40), photos: (p.photos || []).filter(okFile).slice(0, 6), fixPhotos: (p.fixPhotos || []).filter(okFile).slice(0, 6),
    };
  }
  async function savePin(input) {
    const project = current;
    const pin = cleanPin(input);
    const saved = await writeData(attachmentStores, async t => {
      const pins = t.objectStore('pins');
      const stamp = now();
      if (!input.id) {
        const sheet = await req(t.objectStore('sheets').get(input.sheet));
        if (!sheet || sheet.project !== project) throw new Error('找不到這張平面圖，可能已被刪除');
        const existing = await req(pins.index('project').getAll(project));
        const no = existing.reduce((max, row) => Math.max(max, row.no), 0) + 1;
        const created = { id: newId('N'), project, sheet: sheet.id, no, ...pin,
          log: [{ at: stamp, status: pin.status, by: pin.by }], createdAt: stamp, updatedAt: stamp, version: 1 };
        pins.add(created);
        return created;
      }
      const old = await req(pins.get(input.id));
      if (!old || old.project !== project) throw new Error('找不到這個標記，可能已被刪除');
      const log = pin.status !== old.status ? [...(old.log || []), { at: stamp, status: pin.status, by: pin.by }] : old.log;
      const updated = { ...old, ...pin, log, updatedAt: stamp, version: old.version + 1 };
      const keep = new Set(pinFiles(updated));
      pins.put(updated);
      await deleteUnreferencedFiles(t, pinFiles(old).filter(f => !keep.has(f)));
      return updated;
    }, project);
    if (pin.by) { try { localStorage.setItem('plan-by', pin.by); } catch (e) {} }
    return saved;
  }
  async function deleteSheet(id) {
    const project = current;
    await writeData(attachmentStores, async t => {
      const sheets = t.objectStore('sheets');
      const sheet = await req(sheets.get(id));
      if (!sheet || sheet.project !== project) return;
      const pins = await req(t.objectStore('pins').index('project').getAll(project));
      sheets.delete(id);
      const removed = [id];
      for (const p of pins) {
        if (p.sheet !== id) continue;
        t.objectStore('pins').delete(p.id);
        removed.push(...pinFiles(p));
      }
      await deleteUnreferencedFiles(t, removed);
    }, project);
  }
  // 備份：圖檔轉成 data URL 放進 JSON（與主網站相同格式）
  const toDataURL = blob => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('無法讀取圖檔'));
    r.readAsDataURL(blob);
  });

  async function preparePlans(input) {
    const sheets = backupRows(input.sheets, '平面圖清單').map(s => {
      if (!okFile(s?.id)) throw Error('平面圖識別碼不正確');
      backupId(s.project, '平面圖工地');
      const { cal, ...rest } = s;
      return { ...rest, ...cleanSheet(s), ...(cal ? { cal: cleanCal(cal) } : {}) };
    });
    const bySheet = new Map(sheets.map(s => [s.id, s]));
    const pins = backupRows(input.pins, '平面圖標記').map(p => {
      backupId(p?.id, '平面圖標記');
      const sheet = bySheet.get(p.sheet);
      if (!sheet) throw Error('平面圖標記缺少所屬圖面');
      for (const key of ['photos', 'fixPhotos']) {
        if (backupRows(p[key] ?? [], '標記照片').some(id => !okFile(id))) throw Error('標記照片識別碼不正確');
      }
      backupRows(p.log ?? [], '標記歷程');
      return { ...p, ...cleanPin(p), project: sheet.project };
    });
    const overlays = backupRows(input.overlays, '疊圖清單').map(o => {
      backupId(o?.id, '疊圖'); backupId(o.project, '疊圖工地');
      return { ...o, ...cleanOverlay(o) };
    });
    return { sheets, pins, overlays, files: await backupFiles(input.files, '圖面與檢查照片', okFile) };
  }
  async function importPlans(t, plans, forms, skippedFiles) {
    const used = new Set(plans.sheets.map(s => s.id));
    for (const p of plans.pins) for (const id of pinFiles(p)) used.add(id);
    for (const o of plans.overlays) for (const id of overlayFiles(o)) used.add(id);
    for (const f of forms) for (const id of formPhotos(f)) used.add(id);
    const files = t.objectStore('files');
    const localFiles = new Set(await req(files.getAllKeys()));
    for (const id of used) {
      if (!localFiles.has(id) && !plans.files.has(id)) throw Error('缺少使用中的圖檔：' + id);
    }
    for (const [id, blob] of plans.files) {
      // 略過的表單可能與這台舊表共用同一照片 ID；保留這台的原圖。
      if (skippedFiles.has(id) && (!used.has(id) || localFiles.has(id))) continue;
      files.put({ id, blob });
    }
    for (const s of plans.sheets) t.objectStore('sheets').put(s);
    for (const p of plans.pins) t.objectStore('pins').put(p);
    if (plans.overlays.length) {
      const overlays = new Map((await readKey(t, 'overlays') || []).map(o => [o.id, o]));
      for (const o of plans.overlays) overlays.set(o.id, o);
      putKey(t, 'overlays', [...overlays.values()]);
    }
  }

  window.PLAN_STORE = {
    load: () => plansOf(current),
    fileURL,
    async addSheet({ blob, w, h, ...s }) {
      const project = current;
      const sheet = { ...cleanSheet(s), id: fileId('S'), project, w, h, createdAt: now() };
      await writeData(['sheets', 'files'], t => {
        t.objectStore('files').add({ id: sheet.id, blob });
        t.objectStore('sheets').add(sheet);
      }, project);
      return sheet;
    },
    async updateSheet(id, s) {
      const project = current;
      return writeData(['sheets'], async t => {
        const sheets = t.objectStore('sheets');
        const old = await req(sheets.get(id));
        if (!old || old.project !== project) throw new Error('找不到這張平面圖，可能已被刪除');
        const sheet = { ...old, ...cleanSheet(s) };
        if ('cal' in s) {
          const cal = cleanCal(s.cal);
          if (cal) sheet.cal = cal; else delete sheet.cal;
        }
        sheets.put(sheet);
        return sheet;
      }, project);
    },
    deleteSheet,
    addPhoto: blob => putFile('F', blob),
    savePin,
    async deletePin(id) {
      const project = current;
      await writeData(attachmentStores, async t => {
        const pins = t.objectStore('pins');
        const p = await req(pins.get(id));
        if (!p || p.project !== project) return;
        pins.delete(id);
        await deleteUnreferencedFiles(t, pinFiles(p));
      }, project);
    },
    canDeleteSheet: () => true,
    canDeletePin: () => true,
    saveOverlay, deleteOverlay,
    canDeleteOverlay: () => true,
    userName: () => { try { return localStorage.getItem('plan-by') || ''; } catch (e) { return ''; } },
  };

  /* ---------- 施工日誌（與主網站 js/server-store.js 的 DL_STORE 相同介面；檢查規則同 server/dailylog.py） ---------- */
  const DL_DATE = /^\d{4}-\d{2}-\d{2}$/;
  const TECH_ITEMS = ['鋼構工程', '基礎工程', '施工塔架吊裝及模板工程', '庭園、景觀工程', '防水工程', '預拌混凝土工程'];
  const YES_NO = ['', '有', '無'];
  const NEW_WORKER = ['', '有', '無', '無新進勞工'];
  const dlNow = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19); };
  function dlDate(v, name, required) {
    const s = str(v, 10);
    if (!s) { if (required) throw new Error(`請填寫${name}`); return ''; }
    if (!DL_DATE.test(s)) throw new Error(`${name}格式不正確`);
    return s;
  }
  function dlNum(v) {
    if (v == null || v === '') return null;
    const x = +v;
    if (!Number.isFinite(x) || Math.abs(x) > 1e13) throw new Error('數字格式不正確');
    return x;
  }
  function dlInt(v, name) {
    if (v == null || v === '') return 0;
    const x = Math.trunc(+v);
    if (!Number.isFinite(x)) throw new Error(`${name}要填數字`);
    if (x < 0 || x > 99999) throw new Error(`${name}超出範圍`);
    return x;
  }
  const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  function dlInfo(d) {
    d = obj(d);
    const off = [...new Set((Array.isArray(d.offDays) ? d.offDays : []).slice(0, 2000).map(x => dlDate(x, '不計工期日期', true)))].sort();
    const notes = {};
    Object.entries(obj(d.offNotes)).forEach(([k, v]) => { if (off.includes(k) && str(v, 40)) notes[k] = str(v, 40); });
    return {
      title: str(d.title, 120), no: str(d.no, 60), location: str(d.location, 120),
      owner: str(d.owner, 80), contractor: str(d.contractor, 80), supervisor: str(d.supervisor, 80),
      permit: str(d.permit, 60), permit2: str(d.permit2, 60),
      start: dlDate(d.start, '開工日期'), days: dlInt(d.days, '核定工期'),
      dayType: d.dayType === 'work' ? 'work' : 'calendar', ext: dlInt(d.ext, '展延天數'),
      offDays: off, offNotes: notes,
    };
  }
  function dlItems(items) {
    if (!Array.isArray(items) || !items.length) throw new Error('標單沒有任何項目');
    if (items.length > 8000) throw new Error('標單項目太多（超過 8000 項）');
    const keys = new Set();
    return items.map(it => {
      it = obj(it);
      const key = str(it.key, 120);
      if (!key || keys.has(key)) throw new Error('標單項次重複或空白');
      keys.add(key);
      const x = {
        key, no: str(it.no, 40), path: str(it.path, 120), parent: str(it.parent, 120), desc: str(it.desc, 600), unit: str(it.unit, 20),
        qty: dlNum(it.qty), price: dlNum(it.price), amount: dlNum(it.amount), code: str(it.code, 200), count: !!it.count,
      };
      if (it.xmlKey) x.xmlKey = str(it.xmlKey, 20);
      return x;
    });
  }
  function dlPlan(plan, items) {
    const keys = new Set(items.map(i => i.key));
    const out = {};
    Object.entries(obj(plan)).slice(0, 8000).forEach(([k, v]) => {
      if (!keys.has(k) || !Array.isArray(v) || v.length !== 2) return;
      const s = dlDate(v[0], '預定開始日期', true), e = dlDate(v[1], '預定完成日期', true);
      if (e < s) throw new Error('預定完成日期不能早於開始日期');
      out[k] = [s, e];
    });
    return out;
  }
  const dlRows = (v, fields) => (Array.isArray(v) ? v : []).slice(0, 100).filter(r => r && typeof r === 'object').map(r => {
    const x = {};
    Object.entries(fields).forEach(([f, n]) => { x[f] = n === 'num' ? dlNum(r[f]) : str(r[f], n); });
    return x;
  }).filter(x => x.name);
  function dlLog(d, restoring = false) {
    const qty = {};
    Object.entries(obj(d.items)).forEach(([k, v]) => { const n = dlNum(v); if (n != null && n !== 0) qty[str(k, 120)] = n; });
    const notes = {};
    Object.entries(obj(d.itemNotes)).forEach(([k, v]) => { if (str(v, 100) && qty[str(k, 120)] != null) notes[str(k, 120)] = str(v, 100); });
    const w = obj(d.weather), s = obj(d.safety);
    const pick = (v, ok) => (ok.includes(v) ? v : '');
    const sign = d.sign || '';
    if (sign && (sign.length > 400000 || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(sign))) throw new Error('簽名圖檔格式不正確');
    const techItems = d.tech === '有' && Array.isArray(d.techItems) ? d.techItems.filter(x => TECH_ITEMS.includes(x)) : [];
    const plan = str(d.planPct, 10);
    if (plan && !(+plan >= 0 && +plan <= 100)) throw new Error('預定進度要填 0～100 的數字');
    return {
      weather: { am: str(w.am, 10), pm: str(w.pm, 10) }, planPct: plan, items: qty, itemNotes: notes,
      materials: dlRows(d.materials, { name: 60, unit: 10, contract: 'num', today: 'num', note: 60 }),
      labor: dlRows(d.labor, { name: 40, today: 'num' }), equip: dlRows(d.equip, { name: 40, today: 'num' }),
      tech: pick(d.tech, YES_NO),
      techItems: restoring ? techItems : techItems.slice(0, 2),
      safety: { brief: pick(s.brief, YES_NO), newWorker: pick(s.newWorker, NEW_WORKER), ppe: pick(s.ppe, YES_NO) },
      safetyOther: str(d.safetyOther, 3000), tests: str(d.tests, 3000), notify: str(d.notify, 3000), notes: str(d.notes, 5000), sign,
    };
  }
  const dlSummary = ({ sign, ...x }) => ({ ...x, hasSign: !!sign });
  const dlUser = () => { try { return localStorage.getItem('plan-by') || ''; } catch (e) { return ''; } };
  async function changeDailyLog(t, project, expectedVersion, id, patch) {
    const logs = t.objectStore('dlLogs');
    const latest = await req(logs.get(id));
    if (!latest || latest.project !== project || (expectedVersion != null && latest.version !== expectedVersion)) {
      throw new Error('日誌版本已變更或已被刪除，請重新確認。');
    }
    if (!patch) {
      logs.delete(id);
      return;
    }
    if ('date' in patch && patch.date !== latest.date) {
      const date = dlDate(patch.date, '日期', true);
      const existing = await req(logs.index('project').getAll(project));
      if (existing.some(log => log.id !== id && log.date === date)) throw new Error(date + ' 已有日誌');
      patch = { ...patch, date };
    }
    // 未變動欄位保留原值，既有日誌可能有超過兩項的技術士配置。
    const updated = { ...latest, ...patch, id, project, version: latest.version + 1, updatedAt: dlNow(), updatedBy: dlUser() };
    logs.put(updated);
    return updated;
  }
  window.DL_STORE = {
    async load() {
      const project = current;
      const [b, rows] = await tx(['dlBoq', 'dlLogs'], 'readonly', t => Promise.all([
        req(t.objectStore('dlBoq').get(project)), req(t.objectStore('dlLogs').index('project').getAll(project)),
      ]));
      const logs = rows.map(dlSummary).sort((a, b) => a.date.localeCompare(b.date));
      if (!b) return { boq: null, logs };
      const { project: _, ...boq } = b;
      return { boq, logs };
    },
    async saveBoq(data) {
      const project = data.project ?? current;
      const src = obj(data.source);
      const items = dlItems(data.items);
      const info = dlInfo(data.info);
      const source = { name: str(src.name, 200), type: str(src.type, 10), sheet: str(src.sheet, 60), docType: str(src.docType, 20) };
      return writeData(['dlBoq'], async t => {
        const store = t.objectStore('dlBoq');
        const old = await req(store.get(project));
        const stamp = dlNow();
        const boq = { info, source, items, plan: dlPlan(old && old.plan, items), importedAt: stamp, importedBy: '',
          updatedAt: stamp, version: ((old && old.version) || 0) + 1 };
        store.put({ project, ...boq });
        return boq;
      }, project);
    },
    async updateBoq(data) {
      const project = data.project ?? current;
      return writeData(['dlBoq'], async t => {
        const store = t.objectStore('dlBoq');
        const b = await req(store.get(project));
        if (!b) throw new Error('這個工地還沒有匯入標單');
        if ('info' in data) b.info = dlInfo(data.info);
        if (data.count) b.items.forEach(it => { if (Object.hasOwn(data.count, it.key)) it.count = !!data.count[it.key]; });
        if ('plan' in data) b.plan = dlPlan(data.plan, b.items);
        if (data.planChanges) {
          const items = new Map(b.items.map(it => [it.key, it]));
          const plan = { ...b.plan };
          for (const [key, change] of Object.entries(data.planChanges)) {
            const item = items.get(key);
            if (!item) throw new Error('標單項次已變更，請重新開啟排程。');
            if ('count' in change) item.count = !!change.count;
            if ('dates' in change) {
              if (change.dates === null) delete plan[key];
              else {
                if (!Array.isArray(change.dates) || change.dates.length !== 2) throw new Error('預定起訖日期不完整');
                plan[key] = change.dates;
              }
            }
          }
          b.plan = dlPlan(plan, b.items);
        }
        b.updatedAt = dlNow();
        b.version += 1;
        store.put(b);
        const { project: _, ...boq } = b;
        return boq;
      }, project);
    },
    async getLog(id) {
      const x = await getOne('dlLogs', id);
      if (!x) throw new Error('找不到這天的日誌，可能已被刪除');
      return x;
    },
    async saveLog(data) {
      const project = data.project ?? current;
      const date = dlDate(data.date, '日期', true);
      const body = dlLog(data);
      if (data.id) return writeData(['dlLogs'], t => changeDailyLog(t, project, data.version, data.id, { ...body, date }), project);
      return writeData(['dlBoq', 'dlLogs'], async t => {
        const logs = t.objectStore('dlLogs');
        const [boq, existing] = await Promise.all([
          req(t.objectStore('dlBoq').getKey(project)), req(logs.index('project').getAll(project)),
        ]);
        if (!boq) throw new Error('這個工地還沒有匯入標單');
        if (existing.some(x => x.date === date)) {
          throw new Error(date + ' 已經有施工日誌（一天一筆）。請回清單開啟那一天，把兩邊的數量合併在同一筆；你剛填的內容會保留為草稿。');
        }
        const by = dlUser(), stamp = dlNow();
        const log = { id: newId('L'), project, date, ...body, createdBy: by, createdAt: stamp, updatedBy: by, updatedAt: stamp, version: 1 };
        logs.add(log);
        return log;
      }, project);
    },
    async changeExisting(project, expectedVersion, id, patch) {
      if (expectedVersion == null) throw new Error('日誌版本已變更或已被刪除，請重新確認。');
      return writeData(['dlLogs'], t => changeDailyLog(t, project, expectedVersion, id, patch), project);
    },
    deleteLog(id) {
      const project = current;
      return writeData(['dlLogs'], async t => {
        const logs = t.objectStore('dlLogs');
        const old = await req(logs.get(id));
        if (old && old.project === project) logs.delete(id);
      }, project);
    },
    canManage: () => true,
    canDelete: () => true,
    userName: dlUser,
    projectName: () => (projects.find(p => p.id === current) || {}).name || '',
    companyName: () => company,
  };

  function backupLog(x, body) {
    return { ...body, project: backupId(x.project, '日誌工地'), date: dlDate(x.date, '日期', true),
      createdBy: str(x.createdBy, 40), createdAt: str(x.createdAt, 20), updatedBy: str(x.updatedBy, 40),
      updatedAt: str(x.updatedAt, 20) || dlNow() };
  }
  async function prepareDailyLog(input) {
    const boqs = Object.entries(backupObject(input.boqs, '標單')).map(([project, b]) => {
      backupId(project, '標單工地');
      const items = dlItems(b?.items);
      for (const key of ['info', 'source', 'plan']) backupObject(b[key] ?? {}, '標單 ' + key);
      backupRows(b.info?.offDays ?? [], '不計工期日期');
      backupObject(b.info?.offNotes ?? {}, '不計工期說明');
      if (Object.values(b.plan || {}).some(v => !Array.isArray(v) || v.length !== 2)) throw Error('標單排程起訖日期不完整');
      return { project, info: dlInfo(b.info), source: obj(b.source), items, plan: dlPlan(b.plan, items),
        importedAt: str(b.importedAt, 20), importedBy: str(b.importedBy, 40), updatedAt: str(b.updatedAt, 20) || dlNow() };
    });
    const logs = [];
    for (const x of backupRows(input.logs, '施工日誌清單')) {
      backupObject(x, '施工日誌');
      for (const key of ['items', 'itemNotes', 'weather', 'safety']) backupObject(x[key] ?? {}, '施工日誌 ' + key);
      for (const key of ['materials', 'labor', 'equip', 'techItems']) backupRows(x[key] ?? [], '施工日誌 ' + key);
      if (x.sign) await decodePhoto(x.sign, '施工日誌簽名');
      logs.push(backupLog(x, dlLog(x, true)));
    }
    return { boqs, logs };
  }
  // 兩種日誌都以工地與日期定位，保留這台既有的主鍵。
  const projectDate = log => JSON.stringify([log.project, log.date]);
  async function importDailyLog(t, incoming) {
    if (!incoming.boqs.length && !incoming.logs.length) return 0;
    const boqStore = t.objectStore('dlBoq'), logStore = t.objectStore('dlLogs');
    const [existingBoqs, existingLogs] = await Promise.all([req(boqStore.getAll()), req(logStore.getAll())]);
    const boqs = new Map(existingBoqs.map(b => [b.project, b]));
    const logs = new Map(existingLogs.map(l => [projectDate(l), l]));
    for (const b of incoming.boqs) {
      const old = boqs.get(b.project);
      if (old && (old.updatedAt || '') >= b.updatedAt) continue;
      const next = { ...b, version: (old?.version || 0) + 1 };
      boqs.set(b.project, next);
      boqStore.put(next);
    }
    let count = 0;
    for (const x of incoming.logs) {
      const key = projectDate(x), old = logs.get(key);
      if (old && (old.updatedAt || '') >= x.updatedAt) continue;
      const next = { ...x, id: old ? old.id : newId('L'), version: (old?.version || 0) + 1 };
      logs.set(key, next);
      logStore.put(next);
      count++;
    }
    return count;
  }

  /* ---------- 工地每日紀錄（與主網站 js/server-store.js 的 SD_STORE 相同介面；檢查規則同 server/sitediary.py） ---------- */
  const SD_MAX_PHOTOS = 20;
  const SD_FILE = /^D[0-9a-f]{16}$/;
  const SD_STOPS = ['', 'am', 'pm', 'all'];
  const sdLogsOf = project => tx(['sdLogs'], 'readonly', t => req(t.objectStore('sdLogs').index('project').getAll(project)));
  const sdPhotos = x => (x.photos || []).map(p => p && p.f).filter(Boolean);
  const sdUser = () => { try { return localStorage.getItem('plan-by') || ''; } catch (e) { return ''; } };
  function sdCount(v, name) {
    if (v == null || v === '') return null;
    const x = +v;
    if (!Number.isFinite(x) || x < 0 || x > 9999) throw new Error(`${name}要填 0～9999`);
    return Number.isInteger(x) ? x : Math.round(x * 10) / 10;
  }
  const sdRows = (v, label) => (Array.isArray(v) ? v : []).slice(0, 60).filter(r => r && typeof r === 'object' && str(r.name, 30))
    .map(r => ({ name: str(r.name, 30), n: sdCount(r.n, `「${str(r.name, 30)}」的${label}`) }));
  function sdLog(d) {
    const w = obj(d.weather);
    const stop = SD_STOPS.includes(w.stop) ? w.stop : '';
    const photos = [];
    (Array.isArray(d.photos) ? d.photos : []).forEach(p => {
      if (p && SD_FILE.test(String(p.f || '')) && !photos.some(x => x.f === p.f)) photos.push({ f: p.f, t: str(p.t, 60) });
    });
    if (photos.length > SD_MAX_PHOTOS) throw new Error(`每天最多 ${SD_MAX_PHOTOS} 張照片`);
    return {
      weather: { am: str(w.am, 10), pm: str(w.pm, 10), stop, reason: stop ? str(w.reason, 100) : '' },
      labor: sdRows(d.labor, '人數'), equip: sdRows(d.equip, '數量'),
      work: str(d.work, 3000), issues: str(d.issues, 3000), tomorrow: str(d.tomorrow, 2000), photos, by: str(d.by, 40),
    };
  }
  const sdUrls = new Map();
  window.SD_STORE = {
    list: async () => (await sdLogsOf(current)).sort((a, b) => (a.date < b.date ? -1 : 1)),
    async getLog(id) {
      const x = await getOne('sdLogs', id);
      if (!x) throw new Error('找不到這天的紀錄，可能已被刪除');
      return x;
    },
    async saveLog(data) {
      const project = data.project ?? current;
      const date = dlDate(data.date, '日期', true);
      const body = sdLog(data);
      const by = body.by || sdUser();
      const log = await writeData(['sdLogs', 'sdFiles'], async t => {
        const logs = t.objectStore('sdLogs');
        const old = data.id ? await req(logs.get(data.id)) : null;
        if (data.id && (!old || old.project !== project)) throw new Error('找不到這天的紀錄，可能已被刪除');
        if (old && data.version !== old.version) {
          const error = new Error('這天的紀錄已在別的分頁修改過，請關閉後重新開啟');
          error.status = 409;
          throw error;
        }
        if (!old || date !== old.date) {
          const existing = await req(logs.index('project').getAll(project));
          if (existing.some(x => x.date === date)) throw new Error(date + ' 已經有紀錄了，請直接打開那一天修改');
        }
        const stamp = dlNow();
        const identity = old || { id: newId('W'), project, createdBy: by, createdAt: stamp, version: 0 };
        const saved = { ...identity, ...body, date, updatedBy: by, updatedAt: stamp, version: identity.version + 1 };
        delete saved._restorePhotos;
        logs.put(saved);
        if (old) {
          const keep = new Set(sdPhotos(saved));
          await deleteUnreferencedFiles(t, sdPhotos(old).filter(f => !keep.has(f)), 'sdFiles');
        }
        return saved;
      }, project);
      if (body.by) { try { localStorage.setItem('plan-by', body.by); } catch (e) {} }
      return log;
    },
    async deleteLog(id) {
      const project = current;
      await writeData(['sdLogs', 'sdFiles'], async t => {
        const logs = t.objectStore('sdLogs');
        const x = await req(logs.get(id));
        if (!x || x.project !== project) return;
        logs.delete(id);
        await deleteUnreferencedFiles(t, sdPhotos(x), 'sdFiles');
      }, project);
    },
    async addPhoto(blob) {
      const id = fileId('D');
      await writeData(['sdFiles'], t => { t.objectStore('sdFiles').add({ id, blob }); }, current);
      return id;
    },
    async fileURL(id) {
      if (!sdUrls.has(id)) {
        const rec = await getOne('sdFiles', id);
        if (!rec) throw new Error('找不到照片');
        sdUrls.set(id, URL.createObjectURL(rec.blob));
      }
      return sdUrls.get(id);
    },
    canDelete: () => true,
    userName: sdUser,
    projectName: () => (projects.find(p => p.id === current) || {}).name || '',
    companyName: () => company,
  };

  function publicSiteLog(log) {
    const { _restorePhotos, ...result } = log;
    return result;
  }
  async function prepareSiteDiary(input) {
    const logs = backupRows(input.logs, '工地每日紀錄清單').map(x => {
      backupObject(x, '工地每日紀錄');
      backupObject(x.weather ?? {}, '天氣');
      for (const key of ['labor', 'equip']) backupRows(x[key] ?? [], '工地每日紀錄 ' + key);
      const rawPhotos = backupRows(x.photos ?? [], '工地每日紀錄照片');
      if (rawPhotos.some(p => !SD_FILE.test(p?.f))) throw Error('工地每日紀錄的照片識別碼不正確');
      return { ...backupLog(x, sdLog(x)), sourceId: x.id || '', sourceVersion: x.version ?? null };
    });
    return { logs, files: await backupFiles(input.files, '工地每日紀錄照片', id => SD_FILE.test(id)) };
  }
  async function importSiteDiary(t, incoming) {
    if (!incoming.logs.length) return 0;
    const records = t.objectStore('sdLogs'), files = t.objectStore('sdFiles');
    const [existing, keys] = await Promise.all([req(records.getAll()), req(files.getAllKeys())]);
    const fileIds = new Set(keys);
    const byDate = new Map(existing.map(l => [projectDate(l), l]));
    const byId = new Map(existing.map(l => [l.id, l]));
    const removed = new Set();
    let count = 0;
    for (const { sourceId, sourceVersion, ...x } of incoming.logs) {
      const key = projectDate(x), old = byDate.get(key);
      const repair = old && old.updatedAt === x.updatedAt;
      if (old && old.updatedAt > x.updatedAt) continue;
      if (repair) {
        const pending = old._restorePhotos;
        if (!pending || old.version !== pending.localVersion || sourceId !== pending.sourceId) continue;
        if (sourceVersion !== pending.sourceVersion) {
          // 同一來源已更新的同秒舊照，不再列為可回補的缺件。
          if (sourceId && Number.isInteger(pending.sourceVersion) && Number.isInteger(sourceVersion) && sourceVersion > pending.sourceVersion) {
            const currentLog = publicSiteLog(old);
            records.put(currentLog);
            byDate.set(key, currentLog);
            byId.set(currentLog.id, currentLog);
          }
          continue;
        }
        // 同秒也可能是另一份修改，須與當初略過照片的那一版內容及順序完全一致。
        if (['createdAt', 'createdBy', 'updatedBy'].some(field => old[field] !== x[field])) continue;
        if (JSON.stringify(sdLog({ ...old, photos: pending.photos })) !== JSON.stringify(sdLog(x))) continue;
      }
      const photos = [];
      for (const p of x.photos) {
        if (!fileIds.has(p.f) && incoming.files.has(p.f)) {
          files.put({ id: p.f, blob: incoming.files.get(p.f) });
          fileIds.add(p.f);
        }
        if (fileIds.has(p.f)) photos.push(p);
      }
      if (repair && photos.length <= old.photos.length) continue;
      const log = { ...x, id: old ? old.id : newId('W'), photos, version: (old?.version || 0) + 1 };
      if (photos.length < x.photos.length) {
        log._restorePhotos = { localVersion: log.version, sourceId, sourceVersion, photos: x.photos };
      }
      if (old) for (const id of sdPhotos(old)) removed.add(id);
      records.put(log);
      byDate.set(key, log);
      byId.set(log.id, log);
      count++;
    }
    if (removed.size) {
      for (const log of byId.values()) for (const id of sdPhotos(log)) removed.delete(id);
      for (const id of removed) files.delete(id);
    }
    return count;
  }

  /* ---------- 缺失改善照片（改善前、中、後） ---------- */
  const PHOTO_STAGES = ['b', 'm', 'a'];
  const formPhotos = f => [...Object.values(f.fix || {}), ...(f.extras || [])]
    .flatMap(r => PHOTO_STAGES.flatMap(k => ((r && r.ph) || {})[k] || []).map(x => x.f))
    .concat(Object.values(f.iph || {}).flat().map(x => x && x.f).filter(Boolean));
  // 檢查照片（合格項目也可拍照佐證）{項目序號: [{f, d}]}，每項最多 3 張；標「／」的項目不留（與主網站 clean_item_photos 相同）
  function cleanItemPhotos(iph, marks) {
    const out = {};
    Object.entries(iph || {}).forEach(([k, v]) => {
      if (!/^\d+$/.test(k) || +k >= marks.length || marks[k] === '/' || !Array.isArray(v)) return;
      const rows = v.filter(x => x && /^F[0-9a-f]{16}$/.test(x.f)).slice(0, 3)
        .map(x => ({ f: x.f, d: /^\d{4}-\d{2}-\d{2}$/.test(x.d) ? x.d : '' }));
      if (rows.length) out[k] = rows;
    });
    return out;
  }
  function cleanPhotos(ph) {
    if (!ph || typeof ph !== 'object') return null;
    const out = {};
    PHOTO_STAGES.forEach(k => {
      const rows = (Array.isArray(ph[k]) ? ph[k] : []).filter(x => x && /^F[0-9a-f]{16}$/.test(x.f)).slice(0, 2)
        .map(x => ({ f: x.f, d: /^\d{4}-\d{2}-\d{2}$/.test(x.d) ? x.d : '' }));
      if (rows.length) out[k] = rows;
    });
    return Object.keys(out).length ? out : null;
  }
  // 缺失編號、負責廠商（與主網站 selfcheck.py clean_defect_meta 相同）
  const DEFECT_NO = /^(\d{4})-缺-(\d{3,5})$/;
  const NOTICE_NO = /^\d{4}-通-\d{3,5}$/; // 缺失改善通知單編號（同一張通知單的缺失共用）
  const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
  const defectMeta = x => ({
    ...(DEFECT_NO.test(x.no || '') ? { no: x.no } : {}),
    ...(str(x.vendor, 40) ? { vendor: str(x.vendor, 40) } : {}),
    ...(NOTICE_NO.test(x.nt || '') ? { nt: x.nt } : {}),
    ...(isDate(x.ntd) ? { ntd: x.ntd } : {}),
    ...(isDate(x.rd) ? { rd: x.rd } : {}),
    ...(['ok', 'ng'].includes(x.rr) ? { rr: x.rr } : {}),
  });
  // 儲存前整理：照片、編號、廠商只留在不合格的項目上
  function cleanFixPhotos(body) {
    const fix = {};
    Object.entries(body.fix || {}).forEach(([i, x]) => {
      if (body.marks[i] !== 'x') return;
      const ph = cleanPhotos(x.ph);
      const row = { ...(x.due ? { due: x.due } : {}), ...(x.done ? { done: x.done } : {}), ...(ph ? { ph } : {}), ...defectMeta(x) };
      if (Object.keys(row).length) fix[i] = row;
    });
    const extras = (body.extras || []).map(x => {
      const { ph, no, vendor, nt, ntd, rd, rr, ...rest } = x;
      if (x.mark !== 'x') return rest;
      const c = cleanPhotos(ph);
      return { ...rest, ...(c ? { ph: c } : {}), ...defectMeta(x) };
    });
    return { fix, extras };
  }
  // 查驗紀錄表：各項目的設計值、實測值 {序號: [設計值, 實測值]}（與主網站 clean_update 相同，每格 60 字）
  function cleanMeas(m, n) {
    const out = {};
    Object.entries(m || {}).forEach(([k, v]) => {
      if (!/^\d+$/.test(k) || +k >= n || !Array.isArray(v)) return;
      const pair = [0, 1].map(j => str(v[j], 60));
      if (pair.some(Boolean)) out[k] = pair;
    });
    return out;
  }
  /* ---------- 缺失改善追蹤（與主網站 selfcheck.py number_defects 相同）----------
     每個不合格項目有缺失編號「2026-缺-012」（依檢查日期的年份、每個工地分開編），已有的編號不會變 */
  function defectRows(f) {
    f.fix = f.fix || {};
    const rows = [];
    (f.marks || []).forEach((m, i) => { if (m === 'x') rows.push([String(i), (f.fix[i] = f.fix[i] || {})]); });
    (f.extras || []).forEach((x, j) => { if (x.mark === 'x') rows.push(['x' + j, x]); });
    return rows;
  }
  // 替沒有編號（或編號重複）的缺失排號；回傳有變更的表單
  function numberDefects(forms) {
    const changed = new Set();
    const groups = {};
    forms.forEach(f => { (groups[f.project] = groups[f.project] || []).push(f); });
    Object.values(groups).forEach(group => {
      group.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
      const used = new Set(), last = {}, todo = [];
      group.forEach(f => defectRows(f).forEach(([, row]) => {
        const m = DEFECT_NO.exec(row.no || '');
        if (m && !used.has(row.no)) { used.add(row.no); last[m[1]] = Math.max(last[m[1]] || 0, +m[2]); }
        else todo.push([f, row]);
      }));
      todo.forEach(([f, row]) => {
        const y = /^\d{4}/.test(f.date || '') ? f.date.slice(0, 4) : String(new Date().getFullYear());
        last[y] = (last[y] || 0) + 1;
        row.no = `${y}-缺-${String(last[y]).padStart(3, '0')}`;
        changed.add(f);
      });
    });
    return [...changed];
  }

  // 缺失改善追蹤頁直接修改一筆的負責廠商、改善期限、改善完成日期
  // 缺失全部改善（且複驗沒有不合格）→「缺失複查結果」自動勾「已完成改善」；又有未改善的 → 改回「未完成改善」（與主網站 sync_review 相同）
  function syncReview(f) {
    const rows = defectRows(f).map(([, r]) => r);
    if (!rows.length) return;
    f.review = f.review || { status: null, date: '', title: '' };
    if (rows.every(r => r.done && r.rr !== 'ng')) {
      if (f.review.status !== 'done') {
        f.review.status = 'done';
        f.review.date = f.review.date || rows.map(r => r.rd || r.done).sort().pop();
      }
    } else if (f.review.status === 'done') {
      f.review.status = 'pending';
    }
  }
  async function updateFix(id, key, patch, opts = {}) {
    const project = current;
    return writeData(['forms'], async t => {
      const forms = t.objectStore('forms');
      const f = await req(forms.get(id));
      if (!f || f.project !== project) throw new Error('找不到此檢查表，可能已被刪除');
      const row = (defectRows(f).find(([k]) => k === String(key)) || [])[1];
      if (!row) throw new Error('找不到這筆缺失，可能已改成合格');
      // 批次套用廠商：這筆若已在別的分頁指定廠商或已結案，就不覆蓋（呼叫端以 status 409 判斷略過）
      if (opts.onlyIfUnassigned && (row.vendor || (row.done && row.rr !== 'ng'))) {
        throw Object.assign(new Error('這筆缺失已指定廠商或已改善'), { status: 409 });
      }
      if ('vendor' in patch) row.vendor = str(patch.vendor, 40);
      ['due', 'done', 'ntd', 'rd'].forEach(k => {
        if (!(k in patch)) return;
        const v = String(patch[k] || '');
        if (v && !isDate(v)) throw new Error('日期格式不正確');
        row[k] = v;
      });
      if ('nt' in patch) {
        if (patch.nt && !NOTICE_NO.test(patch.nt)) throw new Error('通知單編號格式不正確');
        row.nt = patch.nt || '';
      }
      if ('rr' in patch) {
        if (patch.rr && !['ok', 'ng'].includes(patch.rr)) throw new Error('複驗結果格式不正確');
        row.rr = patch.rr || '';
      }
      ['vendor', 'due', 'done', 'nt', 'ntd', 'rd', 'rr'].forEach(k => { if (k in row && !row[k]) delete row[k]; });
      syncReview(f);
      f.version += 1;
      f.updatedAt = now();
      forms.put(f);
      const { signs, ...rest } = f;
      return { ...rest, signed: Object.keys(signs || {}) };
    }, project);
  }
  // 工地的協力廠商名單（選「負責廠商」用）
  const cleanVendors = list => [...new Set((Array.isArray(list) ? list : []).map(v => str(v, 40)).filter(Boolean))].slice(0, 60);
  const siteVendors = () => (projects.find(p => p.id === current) || {}).vendors || [];
  async function setVendors(list) {
    const v = cleanVendors(list);
    return changeProject(current, p => {
      if (v.length) p.vendors = v; else delete p.vendors;
      return v;
    });
  }

  /* ---------- 與主網站相同介面的 SK_STORE ---------- */
  window.SK_STORE = {
    templates,
    async listForms() {
      const tpl = (await templates()).templates;
      return (await formsOf(current))
        .filter(f => tpl[f.template]) // 已移除的範本（例如併入其他表）不顯示
        .map(({ signs, ...f }) => ({ ...f, signed: Object.keys(signs || {}) }));
    },
    async getForm(id) {
      const f = await tx(['forms'], 'readonly', t => req(t.objectStore('forms').get(id)));
      if (!f) throw new Error('找不到此檢查表，可能已被刪除');
      return f;
    },
    async saveForm(id, body) {
      const project = current;
      return writeData(attachmentStores, async t => {
        const forms = t.objectStore('forms');
        const f = await req(forms.get(id));
        if (!f || f.project !== project) throw new Error('找不到此檢查表，可能已被刪除');
        if (body.version != null && Number(body.version) !== f.version) {
          const error = new Error('這份檢查表已在另一個分頁更新。請先記下這次的修改，關閉後重新開啟，再填一次。');
          error.status = 409;
          throw error;
        }
        if (!body.date) throw new Error('請填寫檢查日期');
        const before = formPhotos(f);
        const fields = ['location', 'date', 'contractor', 'sub', 'timing', 'marks', 'notes', 'review', 'signs'];
        fields.forEach(k => { f[k] = body[k]; });
        Object.assign(f, cleanFixPhotos(body));
        if (body.std) f.std = body.std;
        if (body.meas) f.meas = cleanMeas(body.meas, f.marks.length);
        if (body.iph) f.iph = cleanItemPhotos(body.iph, f.marks);
        f.version += 1;
        f.updatedAt = now();
        const keep = new Set(formPhotos(f));
        const others = (await req(forms.index('project').getAll(project))).filter(x => x.id !== id);
        for (const changed of numberDefects([f, ...others])) {
          if (changed.id === id) continue;
          changed.version += 1;
          changed.updatedAt = now();
          forms.put(changed);
        }
        forms.put(f);
        await deleteUnreferencedFiles(t, before.filter(x => !keep.has(x)));
        return f;
      }, project);
    },
    async createForm({ template, location }) {
      const project = current;
      await templates();
      return writeData(['forms'], async t => {
        const definitions = await readKey(t, 'customTemplates');
        const tpl = definitions?.[template] || tplCache.templates[template];
        if (!tpl) throw new Error('請選擇檢查表種類');
        const f = blankForm(project, template, tpl.items.length, String(location || '').trim().slice(0, 100));
        f.userCreated = true;
        t.objectStore('forms').add(f);
        return f;
      }, project);
    },
    async deleteForm(id) {
      const project = current;
      await writeData(attachmentStores, async t => {
        const forms = t.objectStore('forms');
        const f = await req(forms.get(id));
        if (!f || f.project !== project) return;
        forms.delete(id);
        await deleteUnreferencedFiles(t, formPhotos(f));
      }, project);
    },
    addPhoto: blob => putFile('F', blob), // 缺失改善照片
    fileURL,
    updateFix, siteVendors, setVendors,
    canEditVendors: () => true,
    canDelete: () => true,
    projectName: () => (projects.find(p => p.id === current) || {}).name || '',
    companyName: () => company,
    siteStds, setSiteStd,
    canEditStd: () => true,
  };

  // 外框（js/app-shell.js）用的資料介面；主網站的同一介面在 web-prototype/js/server-store.js
  window.APP_STORE = window.OFFLINE = {
    offline: true,
    can: () => true, // 離線版沒有登入，所有功能都可用
    init, refresh, projectUsage, isPlaceholder,
    projects: () => projects,
    DEFAULT_PROJECT,
    current: () => current,
    setCurrent, addProject, renameProject, deleteProject, savedCount,
    exportBackup, importBackup, markBackedUp, backupDue,
    company: () => company, setCompany,
    templates, customTemplates: () => custom, saveTemplate, deleteTemplate, templateUsage,
    // 離線資料韌性：UI 可讀取「是否長期保存／已用多少空間」，必要時再申請一次
    storageState: () => ({ ...storageState }),
    ensurePersisted: async () => { await refreshStorageState(); return storageState.persisted; },
  };
})();
