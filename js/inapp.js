/*! 解鎖版共用小工具：in-app 瀏覽器（LINE／FB／IG／微信）與檔案下載後備
 * 為什麼要這支：
 *   1) LINE 的 WebView 不支援 window.print()，也不會觸發 afterprint → 列印畫面會留在頁面上、使用者以為壞了。
 *   2) LINE iOS 不處理 blob 下載、LINE Android 不理 a[download] → 按「⬇ PDF」沒反應。
 * 用法：
 *   DLShare.inApp                        // true = 目前在 in-app 瀏覽器
 *   DLShare.saveBlob(blob, 'x.pdf')      // 手機：分享面板 → 提示 → 下載；桌機直接下載
 *     回傳 'share'（已交給分享面板）｜'aborted'（使用者取消，沒有存檔）｜'hint'（in-app 無法下載，已顯示說明）｜'download' 
 *   DLShare.toast('訊息')
 *   window.addEventListener('print-unsupported', ...)   // self-check-print.js 在列印被擋時發出
 */
(function () {
  const UA = navigator.userAgent || '';
  const inApp = /\bLine\/|FBAN|FBAV|Instagram|MicroMessenger|; wv\)/i.test(UA);

  function toast(msg, ms = 6000) {
    let el = document.getElementById('dlToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'dlToast';
      el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:2147483647;' +
        'background:#1f2937;color:#fff;font-size:15px;line-height:1.5;padding:12px 14px;border-radius:10px;' +
        'box-shadow:0 6px 24px rgba(0,0,0,.35);max-width:560px;margin:0 auto';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.hidden = true; }, ms);
  }

  // 用滑鼠的電腦直接下載就好，不必多按一次分享面板（Windows／macOS 的 Chrome 也有 navigator.share）
  const touch = inApp || (navigator.maxTouchPoints > 0 && window.matchMedia('(pointer: coarse)').matches);

  async function saveBlob(blob, filename) {
    // 1) 手機有分享面板（iOS／Android 都支援檔案分享）→ 使用者可以「存到檔案」或直接傳 LINE
    try {
      const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
      if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return 'share';
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return 'aborted';
    }
    // 2) in-app：a[download] 多半沒用，直接告訴使用者怎麼做
    if (inApp) {
      const url = URL.createObjectURL(blob);
      try { window.open(url, '_blank'); } catch (e) {}
      toast('這個瀏覽器（LINE／Messenger 內建）不支援直接下載。請點右上角「⋯」→「在瀏覽器開啟」後再按一次。');
      return 'hint';
    }
    // 3) 一般瀏覽器
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return 'download';
  }

  window.DLShare = { inApp, toast, saveBlob };
})();
