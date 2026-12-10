/*! © 2026 黃柏偉 版權所有 All rights reserved. 未經書面同意，不得重製、改作或散布。 */
/**
 * 自主檢查表：列印／PDF 用的 A4 版面（依公司 Word 範本的表格格式）
 *   SelfCheckPrint.paperHTML(form, tpl, ctx)  回傳 A4 頁面 HTML
 *     form：填寫內容（可用草稿，含未儲存的修改）
 *     tpl ：範本 { title, sub, items, vi: { title, sub, items } }
 *     ctx ：{ company, project, lang }   lang：'zh' 中文／'vi' 越南文／'bi' 中越對照／'en' 英文／'ben' 中英對照
 *     有不合格項目時，第 2 頁附「缺失改善追蹤表」（.pp-page2；整份外框 .pp-doc，列印、PDF 都用 .pp-doc）
 *     有改善照片時，再附「缺失改善照片紀錄表」（每頁 3 項：改善前／中／後），照片網址由 ctx.photoURL(照片) 提供
 *     查驗紀錄表（tpl.kind === 'inspect'）：另一種版面（設計值／實測值、初驗／複驗、抽查意見），只有中文
 *   SelfCheckPrint.fitOnePage(scope)          稍微超出一頁（15% 內）時等比例縮小成一頁，回傳比例
 *   SelfCheckPrint.print(paperEl, page)       只列印這張紙（page 例如 'A3 landscape'，不給＝A4）
 *   SelfCheckPrint.downloadPdf(contentEl, filename, opts)  產生 PDF 檔（html2pdf.js，內建於 js/vendor；opts {format, orientation}）
 *     經 DLShare.saveBlob 交付（分享面板／下載／in-app 提示），回傳結果字串：
 *     'share'＝已透過系統分享面板送出；'download'＝已觸發瀏覽器下載；
 *     'hint'＝in-app 瀏覽器無法下載、已顯示引導提示（呼叫端要在開著的視窗再顯示一次）；
 *     'aborted'＝使用者取消分享（呼叫端不可顯示「已下載」等成功訊息）
 *
 * 公司名稱為專有名詞，各語言都顯示中文；使用者手填的內容（廠商、位置、實際檢查情形、
 * 其他檢查項目 form.extras）照原樣顯示，接在範本檢查項目之後。
 */
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const SYMBOL = { o: '○', x: '╳', '/': '／' };
  const box = on => (on ? '☑' : '□');
  const nl = s => esc(s).replace(/\n/g, '<br>');

  // 表單固定文字 [中文, 越南文]
  const L = {
    no: ['編號：', 'Số: '],
    project: ['工程名稱', 'Tên công trình'],
    sub: ['分項工程名稱', 'Tên hạng mục'],
    contractor: ['承攬廠商', 'Nhà thầu thi công'],
    subc: ['協力廠商', 'Nhà thầu phụ'],
    location: ['檢查位置', 'Vị trí kiểm tra'],
    date: ['檢查日期', 'Ngày kiểm tra'],
    timing: ['檢查時機', 'Thời điểm kiểm tra'],
    before: ['施工前', 'Trước thi công'],
    during: ['施工中', 'Trong thi công'],
    after: ['施工完成', 'Sau khi hoàn thành'],
    result: ['檢查結果', 'Kết quả kiểm tra'],
    ok: ['檢查合格', 'Kiểm tra đạt'],
    ng: ['有缺失需改正', 'Có lỗi cần khắc phục'],
    na: ['無此檢查項目', 'Không có hạng mục này'],
    colItem: ['檢查項目', 'Nội dung kiểm tra'],
    colStd: ['管理標準', 'Tiêu chuẩn quản lý'],
    colActual: ['實際檢查結果<br>(量化檢查數據)', 'Kết quả kiểm tra thực tế<br>(số liệu định lượng)'],
    colResult: ['檢查結果', 'Kết quả'],
    review: ['缺失複查結果：', 'Kết quả kiểm tra lại lỗi:'],
    reviewDone: ['已完成改善（檢附改善前中後照片）', 'Đã khắc phục xong (kèm ảnh trước, trong và sau khi khắc phục)'],
    reviewPending: ['未完成改善，填具「缺失改善追蹤表」進行追蹤改善', 'Chưa khắc phục xong, lập "Phiếu theo dõi khắc phục lỗi" để theo dõi khắc phục'],
    reviewDate: ['複查日期：', 'Ngày kiểm tra lại: '],
    reviewTitle: ['複查人員職稱：', 'Chức danh người kiểm tra lại: '],
    sign: ['簽名：', 'Chữ ký: '],
    remarks: ['備註：', 'Ghi chú:'],
    r1: ['1.檢查結果合格者註明「○」，不合格者註明「╳」，如無需檢查之項目則打「/」。',
         '1. Kết quả kiểm tra đạt ghi "○", không đạt ghi "╳", hạng mục không cần kiểm tra ghi "/".'],
    r2: ['2.檢查標準及實際檢查情形應依設計圖說、規範及實際檢查情形，具體敘述量化之數值及單位。',
         '2. Tiêu chuẩn kiểm tra và tình trạng kiểm tra thực tế phải căn cứ theo bản vẽ thiết kế, quy chuẩn và tình hình thực tế, ghi rõ trị số định lượng và đơn vị.'],
    r3: ['3.本表由工地現場施工人員實地檢查後覈實記載簽認。',
         '3. Phiếu này do nhân viên thi công tại hiện trường kiểm tra thực tế, ghi chép đúng sự thật và ký xác nhận.'],
    signManager: ['工地負責人(或工地主任)簽名：', 'Chữ ký người phụ trách công trường (hoặc chỉ huy trưởng): '],
    signWorker: ['現場施工人員（檢查人員）簽名：', 'Chữ ký nhân viên thi công hiện trường (người kiểm tra): '],
    ptHold: ['檢驗停留點', 'Điểm dừng kiểm tra'],
    ptSafe: ['勞安檢查點', 'Điểm kiểm tra ATLĐ'],
    fixTitle: ['缺失改善追蹤表', 'Phiếu theo dõi khắc phục lỗi'],
    fixForm: ['檢查表', 'Phiếu kiểm tra'],
    fixNo: ['項次', 'STT'],
    fixItem: ['缺失項目', 'Hạng mục lỗi'],
    fixNote: ['缺失情形', 'Tình trạng lỗi'],
    fixDue: ['改善期限', 'Hạn khắc phục'],
    fixDone: ['改善完成日期', 'Ngày khắc phục xong'],
    fixResult: ['複查結果', 'Kết quả kiểm tra lại'],
    fixHint: ['複查結果：已完成改善註明「○」。', 'Kết quả kiểm tra lại: đã khắc phục xong ghi "○".'],
    phTitle: ['缺失改善照片紀錄表', 'Bảng ảnh khắc phục lỗi'],
    phB: ['改善前', 'Trước khắc phục'],
    phM: ['改善中', 'Đang khắc phục'],
    phA: ['改善後', 'Sau khắc phục'],
    phNone: ['（未拍照）', '(chưa có ảnh)'],
    phPage: ['頁次', 'Trang'],
    iphTitle: ['施工自主檢查照片紀錄表', 'Bảng ảnh tự kiểm tra thi công'],
    iphNo: ['照片編號', 'Số ảnh'],
    iphItem: ['檢查項目', 'Hạng mục kiểm tra'],
    iphStd: ['管理標準', 'Tiêu chuẩn'],
    iphResult: ['檢查結果', 'Kết quả'],
    iphMeas: ['設計值／實測值', 'Trị số thiết kế / thực đo'],
    iphNote: ['說明', 'Ghi chú'],
    iphDate: ['拍照日期', 'Ngày chụp'],
  };
  const IPH_PER_PAGE = 3; // 檢查照片每頁 3 張
  // 英文（2026-12-07）：用語依美國 ACI／ASTM／OSHA 及一般 QA/QC 檢查表寫法；沒有列在這裡的用越南文那一欄
  const EN = {
    no: 'No.: ', project: 'Project Name', sub: 'Work Item', contractor: 'Contractor', subc: 'Subcontractor',
    location: 'Inspection Location', date: 'Inspection Date', timing: 'Inspection Stage',
    before: 'Before Work', during: 'During Work', after: 'After Completion',
    result: 'Inspection Result', ok: 'Pass', ng: 'Defect – correction required', na: 'Not applicable',
    colItem: 'Inspection Item', colStd: 'Acceptance Criteria', colActual: 'Actual Inspection Result<br>(measured values)', colResult: 'Result',
    review: 'Defect Re-inspection Result: ', reviewDone: 'Corrected (photos before, during and after correction attached)',
    reviewPending: 'Not yet corrected; tracked on the "Defect Correction Tracking Form"',
    reviewDate: 'Re-inspection date: ', reviewTitle: 'Re-inspector job title: ', sign: 'Signature: ', remarks: 'Notes:',
    r1: '1. Mark "○" for pass, "╳" for fail, and "/" for items not requiring inspection.',
    r2: '2. Acceptance criteria and actual results shall follow the design drawings, specifications and actual site conditions, stating quantified values and units.',
    r3: '3. This checklist shall be completed and signed by site personnel after actual on-site inspection.',
    signManager: 'Signature of Site Manager (or Site Superintendent): ', signWorker: 'Signature of Site Personnel (Inspector): ',
    ptHold: 'Hold Point', ptSafe: 'Safety Checkpoint',
    fixTitle: 'Defect Correction Tracking Form', fixForm: 'Checklist', fixNo: 'No.', fixItem: 'Defect Item', fixNote: 'Defect Description',
    fixDue: 'Correction Due Date', fixDone: 'Date Corrected', fixResult: 'Re-inspection Result',
    fixHint: 'Re-inspection result: mark "○" when corrected.',
    phTitle: 'Defect Correction Photo Record', phB: 'Before Correction', phM: 'During Correction', phA: 'After Correction',
    phNone: '(no photo)', phPage: 'Page',
    iphTitle: 'Self-Inspection Photo Record', iphNo: 'Photo No.', iphItem: 'Inspection Item', iphStd: 'Acceptance Criteria',
    iphResult: 'Result', iphMeas: 'Design / Measured Value', iphNote: 'Remarks', iphDate: 'Date Taken',
    reviewer: 'Re-inspector ',
  };
  L.reviewer = ['複查人員', 'Người kiểm tra lại '];
  const PH_PER_PAGE = 3; // 每頁 3 項缺失

  function paperHTML(form, tpl, ctx) {
    const inspect = tpl.kind === 'inspect';
    const lang = inspect ? 'zh' : ctx.lang || 'zh'; // 查驗紀錄表沒有越南文、英文
    const FL = lang === 'en' || lang === 'ben' ? 'en' : 'vi'; // 外文是哪一種
    const only = lang === 'vi' || lang === 'en';                // 只印外文（否則中文或中外對照）
    const cls = { en: 'vi', ben: 'bi' }[lang] || lang;         // 版面沿用越南文的樣式（字型、行距）
    const vi = tpl[FL] || tpl; // 外文範本內容（自訂空白表沒有外文，用中文）
    // 依列印語言輸出文字；中越對照時越南文放在中文下方（小字）
    const pick = (zh, v, html = false) => {
      const z = html ? zh : esc(zh);
      const w = html ? v : esc(v);
      if (lang === 'zh') return z;
      if (only) return w;
      if (w === z) return z; // 工地自己改的管理標準沒有越南文，只印一次
      return `${z}<span class="pp-vi">${w}</span>`;
    };
    const lb = (key, html = false) => pick(L[key][0], FL === 'en' && key in EN ? EN[key] : L[key][1], html);
    const multi = (zh, v) => pick(nl(zh), nl(v), true); // 多行文字（檢查項目、標準）

    function dateText(s) {
      if (!s) return lang === 'vi' ? 'ngày ____ tháng ____ năm ______' : lang === 'en' ? '______ / ____ / ____' : '　　　年　　月　　日';
      const [y, m, d] = s.split('-').map(Number);
      return lang === 'vi' ? `ngày ${d} tháng ${m} năm ${y}` : lang === 'en' ? s.replace(/-/g, ' / ') : `${y} 年 ${m} 月 ${d} 日`;
    }
    const sign = src => (src ? `<img class="pp-sign-img" src="${src}" alt="簽名">` : '<span class="pp-sign-blank"></span>');
    const shortDate = s => (s ? s.replace(/-/g, '/') : '');
    // ★檢驗停留點、●勞安檢查點（範本 hold、safety）
    const HOLD = new Set(tpl.hold || []);
    const SAFE = new Set(tpl.safety || []);

    function itemRows() {
      const rows = [];
      const items = tpl.items;
      for (let i = 0; i < items.length; i++) {
        const [name, std] = items[i];
        const [vName, vStd] = vi.items[i] || items[i];
        // 連續同名項目 = Word 中合併的「檢查項目」儲存格
        let span = 1;
        if (i === 0 || items[i - 1][0] !== name) {
          while (i + span < items.length && items[i + span][0] === name) span++;
        } else {
          span = 0;
        }
        // 合併的檢查項目：其中任一條是停留點／勞安點就標在項目名稱前
        const group = Array.from({ length: span }, (_, k) => i + k);
        const pt = (group.some(k => HOLD.has(k)) ? '★' : '') + (group.some(k => SAFE.has(k)) ? '●' : '');
        rows.push(`
          <tr class="pp-item">
            ${span ? `<td class="pp-name" rowspan="${span}">${pt ? `<span class="pp-pt">${pt}</span>` : ''}${multi(name, vName)}</td>` : ''}
            <td>${std || vStd ? multi(std, vStd) : ''}</td>
            <td>${nl(form.notes[i] || '')}</td>
            <td class="pp-mark">${SYMBOL[form.marks[i]] || ''}</td>
          </tr>`);
      }
      // 其他檢查項目（使用者自行填寫，對應 Word 範本最後的空白列）：內容照原樣顯示
      // 填表畫面為了方便輸入會補空白列，列印時略過完全空白的列
      const filled = x => [x.name, x.std, x.note].some(v => String(v || '').trim()) || x.mark;
      (form.extras || []).filter(filled).forEach(x => {
        rows.push(`
          <tr class="pp-item pp-extra">
            <td class="pp-name">${nl(x.name)}</td>
            <td>${nl(x.std)}</td>
            <td>${nl(x.note)}</td>
            <td class="pp-mark">${SYMBOL[x.mark] || ''}</td>
          </tr>`);
      });
      return rows.join('');
    }

    const rv = form.review || {};
    const company = (ctx.company || '').split('').join(' ');
    // 缺失改善追蹤表（第 2 頁）：列出所有打 ╳ 的項目
    function fixPage() {
      const rows = [];
      tpl.items.forEach(([name, std], i) => {
        if (form.marks[i] !== 'x') return;
        const [vName] = vi.items[i] || tpl.items[i];
        rows.push({ no: i + 1, name: multi(name, vName), std, note: form.notes[i] || '', ...((form.fix || {})[i] || {}) });
      });
      (form.extras || []).filter(x => x.mark === 'x').forEach((x, j) => {
        rows.push({ no: tpl.items.length + j + 1, name: nl(x.name), std: x.std, note: x.note, due: x.due, done: x.done });
      });
      if (!rows.length) return '';
      return `
      <div class="pp-page2"><div class="pp-content pp-lang-${cls}">
        <div class="pp-company">${esc(company)}</div>
        <div class="pp-title">${lb('fixTitle')}</div>
        <table class="pp-table pp-info pp-fix-info">
          <colgroup><col style="width:18%"><col style="width:32%"><col style="width:18%"><col style="width:32%"></colgroup>
          <tr><th>${lb('project')}</th><td colspan="3">${esc(ctx.project)}</td></tr>
          <tr><th>${lb('fixForm')}</th><td colspan="3">${pick(tpl.title, vi.title)}</td></tr>
          <tr><th>${lb('location')}</th><td>${esc(form.location)}</td><th>${lb('date')}</th><td>${dateText(form.date)}</td></tr>
        </table>
        <table class="pp-table pp-items pp-fix">
          <colgroup><col style="width:7%"><col style="width:24%"><col style="width:29%"><col style="width:13%"><col style="width:14%"><col style="width:13%"></colgroup>
          <tr class="pp-head"><th>${lb('fixNo')}</th><th>${lb('fixItem')}</th><th>${lb('fixNote')}</th><th>${lb('fixDue')}</th><th>${lb('fixDone')}</th><th>${lb('fixResult')}</th></tr>
          ${rows.map(r => `
          <tr class="pp-item">
            <td class="pp-name">${r.no}</td>
            <td>${r.name}</td>
            <td>${nl(r.note)}</td>
            <td class="pp-name">${shortDate(r.due)}</td>
            <td class="pp-name">${shortDate(r.done)}</td>
            <td class="pp-mark">${r.done ? '○' : ''}</td>
          </tr>`).join('')}
          <tr class="pp-block"><td colspan="6"><div>${lb('fixHint')}</div></td></tr>
        </table>
        <div class="pp-signs">
          <div>${lb('signManager')}${sign(form.signs.manager)}</div>
          <div>${lb('reviewer')}${lb('sign')}${sign(form.signs.review)}</div>
        </div>
      </div></div>`;
    }

    // 缺失改善照片紀錄表：所有打 ╳ 的項目（沒拍的格子顯示「未拍照」），每頁 3 項；整份都沒照片就不附
    function photoPages() {
      const rows = [];
      tpl.items.forEach(([name], i) => {
        if (form.marks[i] !== 'x') return;
        const [vName] = vi.items[i] || tpl.items[i];
        rows.push({ no: i + 1, name: multi(name, vName), note: form.notes[i] || '', ph: ((form.fix || {})[i] || {}).ph || {} });
      });
      (form.extras || []).filter(x => x.mark === 'x').forEach((x, j) => {
        rows.push({ no: tpl.items.length + j + 1, name: nl(x.name), note: x.note, ph: x.ph || {} });
      });
      if (!rows.some(r => ['b', 'm', 'a'].some(k => (r.ph[k] || []).length))) return '';
      const url = x => (ctx.photoURL ? ctx.photoURL(x) : '');
      // 照片用 max-width／max-height 自動等比例縮小（PDF 用的 html2canvas 不支援 object-fit、背景圖）
      const cell = list => (list && list.length ? `<div class="pp-ph-box pp-ph-n${list.length}">${list.map(x => `
        <div class="pp-ph-frame"><img class="pp-ph-img" src="${esc(url(x))}" alt=""></div>
        <div class="pp-ph-date">${shortDate(x.d)}</div>`).join('')}</div>` : `<div class="pp-ph-none">${lb('phNone')}</div>`);
      const pages = [];
      for (let k = 0; k < rows.length; k += PH_PER_PAGE) pages.push(rows.slice(k, k + PH_PER_PAGE));
      return pages.map((list, p) => `
      <div class="pp-page2 pp-ph-page"><div class="pp-content pp-lang-${cls}">
        <div class="pp-company">${esc(company)}</div>
        <div class="pp-title">${lb('phTitle')}</div>
        ${pages.length > 1 ? `<div class="pp-no">${lb('phPage')} ${p + 1} / ${pages.length}</div>` : ''}
        <table class="pp-table pp-info pp-fix-info">
          <colgroup><col style="width:18%"><col style="width:32%"><col style="width:18%"><col style="width:32%"></colgroup>
          <tr><th>${lb('project')}</th><td colspan="3">${esc(ctx.project)}</td></tr>
          <tr><th>${lb('fixForm')}</th><td colspan="3">${pick(tpl.title, vi.title)}</td></tr>
          <tr><th>${lb('location')}</th><td>${esc(form.location)}</td><th>${lb('date')}</th><td>${dateText(form.date)}</td></tr>
        </table>
        <table class="pp-table pp-items pp-ph">
          <colgroup><col style="width:16%"><col style="width:28%"><col style="width:28%"><col style="width:28%"></colgroup>
          <tr class="pp-head"><th>${lb('fixItem')}</th><th>${lb('phB')}</th><th>${lb('phM')}</th><th>${lb('phA')}</th></tr>
          ${list.map(r => `
          <tr class="pp-item">
            <td class="pp-ph-name"><b>${r.no}.</b> ${r.name}${r.note ? `<div class="pp-ph-note">${nl(r.note)}</div>` : ''}</td>
            <td>${cell(r.ph.b)}</td><td>${cell(r.ph.m)}</td><td>${cell(r.ph.a)}</td>
          </tr>`).join('')}
        </table>
        <div class="pp-signs">
          <div>${lb('signManager')}${sign(form.signs.manager)}</div>
          <div>${lb('reviewer')}${lb('sign')}${sign(form.signs.review)}</div>
        </div>
      </div></div>`).join('');
    }

    // 檢查照片紀錄表：每張照片一列（左照片、右說明），每頁 3 張；沒有照片就不附
    function itemPhotoPages() {
      const iph = form.iph || {};
      const url = x => (ctx.photoURL ? ctx.photoURL(x) : '');
      const res = { o: lb('ok'), x: lb('ng'), '/': lb('na') };
      const rows = [];
      tpl.items.forEach(([name, std], i) => {
        if (form.marks[i] === '/') return;
        const [vName, vStd] = vi.items[i] || tpl.items[i];
        (iph[i] || []).forEach(p => rows.push({ i, p, name: multi(name, vName), std: multi(std || '', std === tpl.items[i][1] ? vStd || std || '' : std || '') }));
      });
      if (!rows.length) return '';
      const title = inspect ? '查驗照片紀錄表' : lb('iphTitle');
      const L2 = k => (inspect ? { iphItem: '查驗項目', iphStd: '查驗標準', iphResult: '查驗結果' }[k] || lb(k) : lb(k));
      const pages = [];
      for (let k = 0; k < rows.length; k += IPH_PER_PAGE) pages.push(rows.slice(k, k + IPH_PER_PAGE));
      let no = 0;
      return pages.map((list, pg) => `
      <div class="pp-page2 pp-ph-page pp-iph-page"><div class="pp-content pp-lang-${cls}">
        <div class="pp-company">${esc(company)}</div>
        <div class="pp-title">${title}</div>
        ${pages.length > 1 ? `<div class="pp-no">${lb('phPage')} ${pg + 1} / ${pages.length}</div>` : ''}
        <table class="pp-table pp-info pp-fix-info">
          <colgroup><col style="width:18%"><col style="width:32%"><col style="width:18%"><col style="width:32%"></colgroup>
          <tr><th>${lb('project')}</th><td colspan="3">${esc(ctx.project)}</td></tr>
          <tr><th>${lb('fixForm')}</th><td colspan="3">${pick(tpl.title, vi.title)}</td></tr>
          <tr><th>${lb('location')}</th><td>${esc(form.location)}</td><th>${lb('date')}</th><td>${dateText(form.date)}</td></tr>
        </table>
        <table class="pp-table pp-iph">
          <colgroup><col style="width:60%"><col style="width:40%"></colgroup>
          ${list.map(r => {
            no += 1;
            const m = (form.meas || {})[r.i];
            const note = form.notes[r.i] || '';
            return `
          <tr>
            <td class="pp-iph-photo"><div class="pp-iph-frame"><img class="pp-iph-img" src="${esc(url(r.p))}" alt=""></div></td>
            <td class="pp-iph-text"><table class="pp-iph-kv">
              <tr><th>${lb('iphNo')}</th><td>${no}</td></tr>
              <tr><th>${L2('iphItem')}</th><td>${r.i + 1}. ${r.name}</td></tr>
              ${r.std ? `<tr><th>${L2('iphStd')}</th><td>${r.std}</td></tr>` : ''}
              <tr><th>${L2('iphResult')}</th><td>${form.marks[r.i] ? `${SYMBOL[form.marks[r.i]]} ${res[form.marks[r.i]]}` : '—'}</td></tr>
              ${m && m.some(Boolean) ? `<tr><th>${lb('iphMeas')}</th><td>${esc(m[0] || '—')}／${esc(m[1] || '—')}</td></tr>` : ''}
              ${note ? `<tr><th>${lb('iphNote')}</th><td>${nl(note)}</td></tr>` : ''}
              <tr><th>${lb('iphDate')}</th><td>${shortDate(r.p.d)}</td></tr>
            </table>
            </td>
          </tr>`;
          }).join('')}
        </table>
      </div></div>`).join('');
    }

    // 查驗紀錄表（參考工程會施工抽查紀錄表格式）
    function inspectPage() {
      const fix = form.fix || {};
      const meas = form.meas || {};
      const RE = { ok: '○', ng: '╳' };
      const rows = tpl.items.map(([name, std], i) => ({
        no: i + 1, name, std, note: form.notes[i] || '', mark: form.marks[i], m: meas[i] || ['', ''], re: (fix[i] || {}).rr,
      }));
      const filled = x => [x.name, x.std, x.note].some(v => String(v || '').trim()) || x.mark;
      (form.extras || []).filter(filled).forEach((x, j) => rows.push({
        no: tpl.items.length + j + 1, name: x.name, std: x.std, note: x.note, mark: x.mark, m: ['', ''], re: x.rr,
      }));
      const fails = rows.filter(r => r.mark === 'x').length;
      const all = form.marks.every(Boolean);
      const nts = [...new Set([...Object.values(fix), ...(form.extras || [])].map(x => x && x.nt).filter(Boolean))];
      const T = ['hold', 'during', 'after'];
      const TL = { hold: '停留檢驗點', during: '施工中', after: '施工後' };
      return `<div class="pp-doc"><div class="pp-fit">
      <div class="pp-content pp-lang-zh pp-ins">
        <div class="pp-company">${esc(company)}</div>
        <div class="pp-title">${esc(tpl.title)}</div>
        <div class="pp-no">${HOLD.size ? '<span class="pp-pt-legend"><span>★ 停留檢驗點</span></span>' : ''}查驗編號：<span class="pp-no-line"></span></div>
        <table class="pp-table pp-info">
          <colgroup><col style="width:16%"><col style="width:34%"><col style="width:16%"><col style="width:34%"></colgroup>
          <tr><th>工程名稱</th><td colspan="3">${esc(ctx.project)}</td></tr>
          <tr><th>分項工程</th><td>${esc(tpl.sub)}</td><th>查驗位置</th><td>${esc(form.location)}</td></tr>
          <tr><th>承攬廠商</th><td>${esc(form.contractor)}</td><th>協力廠商</th><td>${esc(form.sub)}</td></tr>
          <tr><th>查驗日期</th><td>${dateText(form.date)}</td><th>複驗日期</th><td>${rv.date ? dateText(rv.date) : ''}</td></tr>
          <tr><th>查驗時機</th><td colspan="3" class="pp-opts">${T.map(v => `<span>${box(form.timing.includes(v))}${TL[v]}</span>`).join('')}</td></tr>
          <tr><th>查驗結果</th><td colspan="3" class="pp-opts"><span>○ 合格</span><span>╳ 有缺失須修正</span><span>／ 無此查驗項目</span></td></tr>
        </table>
        <table class="pp-table pp-items pp-ins-items">
          <colgroup><col style="width:5%"><col style="width:20%"><col style="width:30%"><col style="width:8%"><col style="width:8%"><col style="width:15%"><col style="width:7%"><col style="width:7%"></colgroup>
          <tr class="pp-head"><th>項次</th><th>查驗項目</th><th>查驗標準</th><th>設計值</th><th>實測值</th><th>抽查結果說明</th><th>初驗</th><th>複驗</th></tr>
          ${rows.map(r => `
          <tr class="pp-item">
            <td class="pp-name">${r.no}</td>
            <td>${r.no <= tpl.items.length && HOLD.has(r.no - 1) ? '★' : ''}${nl(r.name)}</td>
            <td>${nl(r.std)}</td>
            <td class="pp-name">${esc(r.m[0])}</td>
            <td class="pp-name">${esc(r.m[1])}</td>
            <td>${nl(r.note)}</td>
            <td class="pp-mark">${SYMBOL[r.mark] || ''}</td>
            <td class="pp-mark">${RE[r.re] || ''}</td>
          </tr>`).join('')}
          <tr class="pp-block"><td colspan="8">
            <div>抽查意見：</div>
            <div>${box(!fails && all)}合格。</div>
            <div>${box(fails > 0)}不合格，請工地負責人確實督導改善完成後，再申請辦理複驗。</div>
          </td></tr>
          <tr class="pp-block"><td colspan="8">
            <div>缺失複查結果：</div>
            <div>${box(rv.status === 'done')}已改善完成（檢附改善紀錄）</div>
            <div>${box(rv.status === 'pending')}未改善完成，已開立「缺失改善通知單」${nts.length ? `（${esc(nts.join('、'))}）` : ''}</div>
            <div class="pp-review">
              <span>複驗人員職稱：${esc(rv.title) || '　　　　　　'}</span>
              <span class="pp-review-sign">複驗人員簽名：${sign(form.signs.review)}</span>
            </div>
          </td></tr>
          <tr class="pp-block"><td colspan="8">
            <div>備註：</div>
            <div>1.查驗結果合格者註明「○」，有缺失須修正者註明「╳」，無此查驗項目則打「/」。</div>
            <div>2.有尺寸、數量的項目填設計值及實測值（含單位）；不合格項目改善完成後辦理複驗，結果記於「複驗」欄。</div>
          </td></tr>
        </table>
        <div class="pp-signs">
          <div>查驗人員簽名：${sign(form.signs.worker)}</div>
          <div>施工單位（工地主任）簽名：${sign(form.signs.manager)}</div>
        </div>
      </div></div>${itemPhotoPages()}${fixPage()}${photoPages()}</div>`;
    }
    if (inspect) return inspectPage();

    // .pp-doc：整份（第 1 頁檢查表＋有缺失時第 2 頁追蹤表）；.pp-fit：第 1 頁自動縮成一頁用的外框（見 fitOnePage）
    return `<div class="pp-doc"><div class="pp-fit">
      <div class="pp-content pp-lang-${cls}">
        <div class="pp-company">${esc(company)}</div>
        <div class="pp-title">${pick(tpl.title, vi.title)}</div>
        <div class="pp-no">${HOLD.size || SAFE.size ? `<span class="pp-pt-legend">${
          HOLD.size ? `<span>★ ${lb('ptHold')}</span>` : ''}${SAFE.size ? `<span>● ${lb('ptSafe')}</span>` : ''}</span>` : ''}${lb('no')}<span class="pp-no-line"></span></div>
        <table class="pp-table pp-info">
          <colgroup><col style="width:18%"><col style="width:32%"><col style="width:18%"><col style="width:32%"></colgroup>
          <tr><th>${lb('project')}</th><td colspan="3">${esc(ctx.project)}</td></tr>
          <tr><th>${lb('sub')}</th><td colspan="3">${pick(tpl.sub, vi.sub)}</td></tr>
          <tr><th>${lb('contractor')}</th><td>${esc(form.contractor)}</td><th>${lb('subc')}</th><td>${esc(form.sub)}</td></tr>
          <tr><th>${lb('location')}</th><td>${esc(form.location)}</td><th>${lb('date')}</th><td>${dateText(form.date)}</td></tr>
          <tr><th>${lb('timing')}</th><td colspan="3" class="pp-opts">
            ${['before', 'during', 'after'].map(v => `<span>${box(form.timing.includes(v))}${lb(v)}</span>`).join('')}
          </td></tr>
          <tr><th>${lb('result')}</th><td colspan="3" class="pp-opts">
            <span>○ ${lb('ok')}</span><span>╳ ${lb('ng')}</span><span>／ ${lb('na')}</span>
          </td></tr>
        </table>
        <table class="pp-table pp-items">
          <colgroup><col style="width:24%"><col style="width:34%"><col style="width:28%"><col style="width:14%"></colgroup>
          <tr class="pp-head"><th>${lb('colItem')}</th><th>${lb('colStd')}</th><th>${lb('colActual', true)}</th><th>${lb('colResult')}</th></tr>
          ${itemRows()}
          <tr class="pp-block"><td colspan="4">
            <div>${lb('review')}</div>
            <div>${box(rv.status === 'done')}${lb('reviewDone')}</div>
            <div>${box(rv.status === 'pending')}${lb('reviewPending')}</div>
            <div class="pp-review">
              <span>${lb('reviewDate')}${dateText(rv.date)}</span>
              <span>${lb('reviewTitle')}${esc(rv.title) || '　　　　　　'}</span>
              <span class="pp-review-sign">${lb('sign')}${sign(form.signs.review)}</span>
            </div>
          </td></tr>
          <tr class="pp-block"><td colspan="4">
            <div>${lb('remarks')}</div>
            <div>${lb('r1')}</div>
            <div>${lb('r2')}</div>
            <div>${lb('r3')}</div>
          </td></tr>
        </table>
        <div class="pp-signs">
          <div>${lb('signManager')}${sign(form.signs.manager)}</div>
          <div>${lb('signWorker')}${sign(form.signs.worker)}</div>
        </div>
      </div></div>${itemPhotoPages()}${fixPage()}${photoPages()}</div>`;
  }

  /* ---------- 自動縮成一頁 ---------- */
  // A4 扣掉上下邊界的可用高度（與 PDF 邊界 10/12mm、列印邊界 10mm 一致，取較嚴格者）
  const PAGE_MM = 275;
  const PX_PER_MM = 96 / 25.4;
  const MAX_SHRINK = 0.15; // 超出 15% 以內才縮小（最小約 87%），超出更多就照常分頁
  // 版面須已放進畫面且未被縮放（預覽的 zoom 要先還原）；回傳縮放比例，1 = 未縮小
  function fitOnePage(scope) {
    const wrap = scope.querySelector('.pp-fit');
    const c = wrap && wrap.querySelector('.pp-content');
    if (!c) return 1;
    c.style.transform = c.style.transformOrigin = c.style.marginLeft = '';
    wrap.style.height = wrap.style.overflow = '';
    const h = c.offsetHeight / PX_PER_MM;
    if (h <= PAGE_MM || h > PAGE_MM * (1 + MAX_SHRINK)) return 1;
    const s = (PAGE_MM - 1) / h; // 留 1mm 餘裕
    c.style.transformOrigin = 'top left';
    c.style.transform = `scale(${s.toFixed(4)})`;
    c.style.marginLeft = `${((c.offsetWidth / PX_PER_MM) * (1 - s)) / 2}mm`; // 縮小後置中
    wrap.style.height = `${h * s}mm`;
    wrap.style.overflow = 'hidden';
    return s;
  }

  // 列印：把紙張複製到 body 最外層，列印時隱藏其他所有內容
  // page：紙張大小（例如 'A3 landscape'，甘特圖用）；不給＝A4
  function print(paperEl, page) {
    let pageStyle = null;
    if (page) {
      pageStyle = document.createElement('style');
      pageStyle.textContent = `@media print { @page { size: ${page}; margin: 10mm; } }`;
      document.head.appendChild(pageStyle);
    }
    const root = document.createElement('div');
    root.id = 'skPrintRoot';
    root.innerHTML = paperEl.querySelector('.pp-doc').outerHTML; // 連同自動縮小的設定、第 2 頁一起列印
    document.body.appendChild(root);
    document.body.classList.add('sk-printing');
    const done = () => {
      document.body.classList.remove('sk-printing');
      root.remove();
      if (pageStyle) pageStyle.remove();
      window.removeEventListener('afterprint', done);
      if (watchdog) clearTimeout(watchdog);
    };
    window.addEventListener('afterprint', done);
    // 解鎖版追加：LINE／Messenger 等 in-app 瀏覽器不支援 print()，也不會發 afterprint，
    // 沒有這段的話列印畫面會永遠留在頁面上（使用者以為壞了）。
    // watchdog 必須先宣告（print() 可能在同步觸發 afterprint 時先呼叫 done()）。
    let watchdog = null;
    const inApp = /\bLine\/|FBAN|FBAV|Instagram|MicroMessenger|; wv\)/i.test(navigator.userAgent || '');
    watchdog = setTimeout(() => {
      if (!document.getElementById('skPrintRoot')) return;
      done();
      if (window.DLShare && DLShare.toast) {
        DLShare.toast('這個瀏覽器（App 內建）不能直接列印，請按「下載 PDF」，或用 Safari／Chrome 開啟後再列印。');
      }
      window.dispatchEvent(new CustomEvent('print-unsupported'));
    }, inApp ? 900 : 60000);
    window.print();
  }

  // PDF：需要時才載入 html2pdf.js（已內建在 js/vendor，不需網路；版本 0.10.1，來源 cdnjs，SRI 已核對）
  const HTML2PDF_URL = 'js/vendor/html2pdf.bundle.min.js';
  let loading = null;
  function loadHtml2pdf() {
    if (window.html2pdf) return Promise.resolve(window.html2pdf);
    loading = loading || new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = HTML2PDF_URL;
      s.onload = () => resolve(window.html2pdf);
      s.onerror = () => { loading = null; reject(new Error('無法載入 PDF 元件。可改按「列印」，在列印視窗選「另存為 PDF」。')); };
      document.head.appendChild(s);
    });
    return loading;
  }

  // opts：{format: 'a3', orientation: 'landscape'}（甘特圖用）；不給＝A4 直式
  // 回傳 DLShare.saveBlob 的結果字串（share／download／hint／aborted），呼叫端必須處理：
  // aborted 不可顯示成功；hint 要在開著的視窗顯示引導（DLShare 自己也會 toast）
  async function downloadPdf(contentEl, filename, opts = {}) {
    const html2pdf = await loadHtml2pdf();
    const blob = await html2pdf().set({
      margin: [10, 10, 12, 10],
      filename,
      image: { type: 'jpeg', quality: 0.95 },
      // 手機螢幕比 A4 窄：拍照時假裝螢幕夠寬、不帶捲動位置，否則 iPhone 會把右邊切掉、分頁位置跑掉
      // allowTaint：離線版照片是 blob: 網址，html2canvas 預設會當成外站圖片而不畫（同網站的圖不會真的污染畫布）
      html2canvas: { scale: 2, allowTaint: true, backgroundColor: '#ffffff', windowWidth: Math.max(window.innerWidth, opts.windowWidth || 1024), scrollX: 0, scrollY: 0 },
      jsPDF: { unit: 'mm', format: opts.format || 'a4', orientation: opts.orientation || 'portrait' },
      pagebreak: { mode: ['css', 'legacy'], avoid: ['tr', '.pp-signs'] },
    }).from(contentEl).outputPdf('blob');
    if (window.DLShare) return DLShare.saveBlob(blob, filename);
    // 沒有 DLShare 的環境（主網站未載入 inapp.js）：直接下載
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return 'download';
  }

  window.SelfCheckPrint = { paperHTML, fitOnePage, print, downloadPdf };
})();
