(function () {
/* 施工日誌：畫面與草稿隸屬單次 mount，持久資料由目前工地的 DL_STORE 管理。 */
'use strict';
const WEATHER = ['', '晴', '多雲', '陰', '雨', '大雨', '颱風'];
const YES_NO = ['', '有', '無'];
const NEW_WORKER = [...YES_NO, '無新進勞工'];
const TECH_ITEMS = ['鋼構工程','基礎工程','施工塔架吊裝及模板工程','庭園、景觀工程','防水工程','預拌混凝土工程'];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
const fmt = n => Number(n).toLocaleString('zh-TW', {maximumFractionDigits: 3});
const today = () => { const d = new Date(); return new Date(+d - d.getTimezoneOffset()*60000).toISOString().slice(0,10); };

const sum = (rows, value) => rows.reduce((total, row) => total + (value(row) || 0), 0);
const icon = name => `<svg class="bk-i" width="1em" height="1em" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const btn = (action,label,variant='',glyph='') => `<button type="button" class="bk-btn${variant?' bk-btn--'+variant:''}" data-act="${action}">${glyph?icon(glyph):''}${esc(label)}</button>`;
const group = html => `<div class="bk-btn-group">${html}</div>`;
const grid = html => `<div style="display:grid;gap:8px;align-items:end;grid-template-columns:repeat(auto-fit,minmax(min(100%,155px),1fr))">${html}</div>`;
const card = (title,body) => `<section class="bk-panel" style="flex:none"><h3 class="bk-panel__head" style="margin:0">${title}</h3><div class="bk-panel__body">${body}</div></section>`;
const field = (key,label,value='',type='text',attrs='') => `<label class="sd-field">${label}<input${type==='date'||attrs.includes('inputmode="decimal"')?' class="bk-num"':''} style="width:100%;min-width:0" name="${key}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
const select = (key,label,value,choices) => `<label class="sd-field">${label}<select class="pj-input" name="${key}">${(value && !choices.includes(value) ? [...choices,value] : choices).map(k=>`<option value="${esc(k)}" ${value===k?'selected':''}>${esc(k||'未填')}</option>`).join('')}</select></label>`;
const area = (key,label,value,max=3000) => `<label class="sd-ta"><b>${label}</b><textarea name="${key}" rows="2" maxlength="${max}">${esc(value)}</textarea></label>`;
const val = (root,key) => root.querySelector(`[name="${key}"]`).value.trim();
const msgBox = '<div data-msg class="pj-msg" role="alert" hidden></div>';
function message(root,text) {
  const box = root.querySelector('[data-msg]');
  box.textContent = text; box.hidden = !text;
  if (text) box.scrollIntoView({block:'nearest'});
}
function numeric(value,label) {
  if (value == null || value === '') return null;
  let n=value;
  if (typeof n !== 'number') {
    const s=String(value).normalize('NFKC').trim();
    if (!s) return null;
    if (s.includes(',') && !/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) throw Error(label+'請用「.」當小數點，例如 3.25');
    const decimal=s.replaceAll(',','');
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(decimal)) throw Error(label+'請填十進位數字，例如 3.25');
    n=Number(decimal);
  }
  if (!Number.isFinite(n) || n < 0 || n > 1e13) throw Error(`${label}請填 0 至 10 兆之間的數字`);
  return n;
}
const limits = {title:120,no:60,location:120,owner:80,contractor:80,supervisor:80,permit:60,permit2:60};
const infoLabels = {title:'工程名稱',no:'標案編號',location:'地點',owner:'業主',contractor:'承攬廠商',supervisor:'監造單位',permit:'許可證字號',permit2:'其他許可字號'};
const columns = {
  no:['項次','編號','項目編號','項目次序'], desc:['名稱','工作項目','項目名稱','工作名稱','工程項目','工項名稱','項目及說明'],
  unit:['單位'], qty:['數量','契約數量','契約量'], price:['單價','契約單價'], amount:['複價','金額','契約金額'], code:['編碼','工程編碼','工項編碼']
};
const headers = ['項次','工作項目','單位','數量','單價','複價','編碼'];
async function sheetLib() {
  if (window.XLSX) return window.XLSX;
  await new Promise((resolve,reject) => {
    const s = document.createElement('script');
    s.src = 'js/vendor/xlsx.full.min.js'; s.onload = resolve;
    s.onerror = () => { s.remove(); reject(Error('無法載入本站的 Excel 元件')); };
    document.head.append(s);
  });
  return window.XLSX;
}
async function writeBook(sheets,filename) {
  const x = await sheetLib(), book=x.utils.book_new();
  for (const [name,rows,widths] of sheets) {
    const ws=x.utils.aoa_to_sheet(rows);
    ws['!cols']=widths.map(wch=>({wch}));
    x.utils.book_append_sheet(book,ws,name);
  }
  const bytes=x.write(book,{bookType:'xlsx',type:'array'});
  const blob=new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  return await DLShare.saveBlob(blob,filename);
}
function keyFor(base,keys) {
  const stem=String(base).trim().slice(0,116);
  if (!stem) throw Error('每個項次都需要項次或編碼');
  let key=stem, i=1;
  while (keys.has(key) || Object.hasOwn(Object.prototype,key)) key=`${stem}-${++i}`;
  keys.add(key);
  return key;
}
async function importSheet(file) {
  const x=await sheetLib(), buf=await file.arrayBuffer();
  let book;
  if (/\.csv$/i.test(file.name)) {
    let csv;
    try { csv=new TextDecoder('utf-8',{fatal:true}).decode(buf); }
    catch { csv=new TextDecoder('big5').decode(buf); }
    book=x.read(csv,{type:'string',raw:true});
  } else book=x.read(buf,{type:'array'});
  for (const sheet of book.SheetNames) {
    const ws=book.Sheets[sheet], rows=x.utils.sheet_to_json(ws,{header:1,defval:'',blankrows:true,raw:true});
    const displayed=x.utils.sheet_to_json(ws,{header:1,defval:'',blankrows:true,raw:false});
    for (let h=0;h<rows.length;h++) {
      const titles=rows[h].map(s=>String(s).replace(/\s|\(元\)|（元）/g,''));
      const idx=Object.fromEntries(Object.entries(columns).map(([k,names])=>[k,titles.findIndex(t=>names.includes(t))]));
      if (idx.desc<0 || (idx.no<0 && idx.code<0) || idx.qty<0) continue;
      const items=[], keys=new Set();
      for (let r=h+1;r<rows.length;r++) {
        const str=k=>String(displayed[r]?.[idx[k]]??'').trim();
        const desc=str('desc'), no=str('no'), code=str('code');
        if (!desc || (!no && !code) || /^(小計|合計|總計)$/.test(desc) || desc===titles[idx.desc]) continue;
        const num=k=>numeric(rows[r][idx[k]],`第 ${r+1} 列／項次 ${no||code} ${desc}：${columns[k][0]}`);
        const qty=num('qty'), price=num('price'), amount=num('amount') ?? (qty!=null && price!=null?qty*price:null);
        items.push({key:keyFor(no||code,keys),no,code,desc,qty,price,amount,unit:str('unit'),count:qty>0 && price!=null});
      }
      if (items.length) return {items,source:{name:file.name,sheet,type:file.name.split('.').pop()}};
    }
  }
  throw Error('找不到標單明細。請確認有工作項目、數量，以及項次或編碼欄位。');
}
function quantities(logs,date,exclude) {
  const out=new Map();
  for (const log of logs) if (log.id!==exclude && log.date<=date)
    for (const [key,n] of Object.entries(log.items)) out.set(key,(out.get(key)||0)+n);
  return out;
}
function editor(ctx,title,body,save) {
  const dlg=ctx.dialog;
  dlg.className='sk-preview sd-full';
  dlg.setAttribute('aria-label',title);
  dlg.innerHTML=`<form novalidate style="display:flex;flex-direction:column;height:100%;min-height:0">
    <div class="sk-pv-bar">${btn('close','返回','ghost','back')}<div class="sk-pv-title"><b>${esc(title)}</b><span>${esc(ctx.store.projectName())}</span></div>
    <button type="submit" class="bk-btn bk-btn--primary">儲存</button></div>
    <div class="sd-ed-body">${msgBox}${body}</div></form>`;
  const form=dlg.querySelector('form');
  let dirty=false;
  const markDirty=()=>{dirty=true;};
  form.addEventListener('input',e=>{if (e.target.name!=='search') markDirty();});
  form.addEventListener('click',e=>{
    if (e.target.closest('[data-add], [data-act=remove], [data-act=clearSign]')) markDirty();
  },true);
  form.addEventListener('pointerdown',e=>{if(e.target.matches('canvas')) markDirty();});
  form.onkeydown=e=>{if(e.key==='Enter' && !e.isComposing && e.target.matches('input:not([type=checkbox])')) e.preventDefault();};
  function requestClose() {
    if (form.inert) return;
    if (!dirty) {dlg.close();return;}
    let prompt=form.querySelector('[data-discard]');
    if (!prompt) {
      const stash=form.querySelector('[data-draft-status]')?btn('stash','保留草稿並返回'):'';
      form.querySelector('.sk-pv-bar').insertAdjacentHTML('afterend','<div class="sd-warn" data-discard role="alert">有尚未儲存的變更。 '+btn('continue','繼續填寫')+' '+stash+' '+btn('discard','放棄變更')+'</div>');
      prompt=form.querySelector('[data-discard]');
      prompt.querySelector('[data-act=continue]').onclick=()=>prompt.remove();
      const keep=prompt.querySelector('[data-act=stash]');
      if (keep) keep.onclick=()=>{if (form.dispatchEvent(new Event('stash',{cancelable:true}))) dlg.close();};
      prompt.querySelector('[data-act=discard]').onclick=()=>{form.dispatchEvent(new Event('discard'));dlg.close();};
    }
    prompt.querySelector('button').focus();
  }
  form.querySelector('[data-act=close]').onclick=e=>{e.stopPropagation();requestClose();};
  dlg.oncancel=e=>{e.preventDefault();requestClose();};
  form.onsubmit=async event=>{
    event.preventDefault();
    if (form.inert || !ctx.active()) return;
    try {
      form.inert=true;
      if (await save(form)===false) return;
      if (!ctx.active()) return;
      dlg.close(); await ctx.refresh();
    } catch (e) { if (ctx.active()) message(form,e.message); }
    finally { form.inert=false; }
  };
  dlg.showModal();
  return form;
}
const rowBlock=html=>`<div data-row style="border-bottom:1px solid var(--rule);padding:8px 0">${grid(html+btn('remove','刪除此列','danger','trash'))}</div>`;
function repeatRows(form,key,html) {
  const list=form.querySelector(`[data-list="${key}"]`);
  form.querySelector(`[data-add="${key}"]`).onclick=()=>list.insertAdjacentHTML('beforeend',html({}));
}
const repeater=(key,rows,html,label)=>`<div data-list="${key}">${rows.map(html).join('')}</div><button type="button" class="bk-btn" data-add="${key}">${icon('plus')}${label}</button>`;
const rowNodes=(form,key)=>[...form.querySelectorAll(`[data-list="${key}"] > [data-row]`)];
function manual(ctx) {
  const row=()=>rowBlock(field('key','項次','','text','maxlength="110"')+field('desc','工作項目','','text','maxlength="600"')+field('unit','單位','','text','maxlength="20"')+
    field('qty','契約數量','','text','inputmode="decimal"')+field('price','單價','','text','inputmode="decimal"')+'<label><input type="checkbox" name="count" checked> 計入進度</label>');
  const form=editor(ctx,'手動建立標單',card('標單項次',repeater('manual',[{}],row,'新增項次')),async form=>{
    const keys=new Set();
    const items=rowNodes(form,'manual').map((r,index)=>{
      const no=val(r,'key'), desc=val(r,'desc');
      const label=`第 ${index+1} 列／項次 ${no} ${desc}：`;
      if (!no||!desc) throw Error(label+'請填項次與工作項目');
      if (keys.has(no) || Object.hasOwn(Object.prototype,no)) throw Error(label+'項次重複或無法使用');
      keys.add(no);
      const qty=numeric(val(r,'qty'),label+'契約數量'), price=numeric(val(r,'price'),label+'單價');
      if (r.querySelector('[name=count]').checked && (!(qty>0) || price==null)) throw Error(label+'計入進度時須填正契約量及單價');
      return {key:no,no,desc,unit:val(r,'unit'),qty,price,amount:qty!=null&&price!=null?qty*price:null,count:r.querySelector('[name=count]').checked};
    });
    await ctx.store.saveBoq({project:ctx.project,items,info:ctx.defaults(),source:{type:'manual',name:'手動建立'}});
  });
  repeatRows(form,'manual',row);
}
function projectEditor(ctx) {
  const info=ctx.boq.info;
  const named=Object.entries(infoLabels).map(([k,label])=>field(k,label,info[k],'text',`maxlength="${limits[k]}"`)).join('');
  const offRow=r=>rowBlock(field('off','不計工期日期',r.date,'date')+field('reason','原因',r.note,'text','maxlength="40"'));
  const old=info.offDays.map(date=>({date,note:info.offNotes[date]}));
  const form=editor(ctx,'工程資料',card('工程基本資料',grid(named))+card('工期',grid(field('start','開工日期',info.start,'date')+
    field('days','核定工期（天）',info.days,'text','inputmode="decimal"')+`<label class="sd-field">工期類型<select class="pj-input" name="dayType"><option value="calendar">日曆天</option><option value="work" ${info.dayType==='work'?'selected':''}>工作天</option></select></label>`+
    field('ext','展延天數',info.ext,'text','inputmode="decimal"')))+card('不計工期',repeater('off',old,offRow,'新增日期')),async form=>{
      const next=Object.fromEntries([...Object.keys(limits),'start','days','dayType','ext'].map(k=>[k,val(form,k)]));
      for (const [key,label] of [['days','核定工期'],['ext','展延天數']]) {
        const n=numeric(next[key],label)??0;
        if (!Number.isInteger(n)||n>99999) throw Error(label+'請填 0 到 99999 的整數');
        next[key]=n;
      }
      const notes=Object.create(null);
      for (const r of rowNodes(form,'off')) {
        const d=val(r,'off');
        if (!d || Object.hasOwn(notes,d)) throw Error('請填寫不重複的不計工期日期');
        notes[d]=val(r,'reason');
      }
      await ctx.store.updateBoq({project:ctx.project,info:{...next,offDays:Object.keys(notes),offNotes:notes}});
    });
  repeatRows(form,'off',offRow);
}
const pagerHTML=page=>field('search','搜尋項次或名稱','','search')+
  '<p class="bk-num" data-count aria-live="polite"></p>'+page+group(btn('prev','上一頁')+btn('more','下一頁'));
const itemLabel=(it,index)=>`第 ${index+1} 列／項次 ${it.no||it.key} ${it.desc}`;
function pager(form,items,row,{pinned=()=>false,summary=()=>'',append=false}={}) {
  const search=form.elements.search, page=form.querySelector('[data-page]');
  const prev=form.querySelector('[data-act=prev]'), next=form.querySelector('[data-act=more]');
  const size=50;
  let offset=0, order=[];
  if (append) next.textContent='再顯示 50 筆';
  function count() {
    const end=Math.min(offset+size,order.length);
    const range=order.length?`${offset+1}～${end}／${order.length}`:'0';
    const displayed=append?`已顯示 ${end}`:`目前顯示 ${range}`;
    form.querySelector('[data-count]').textContent=`共 ${items.length} 項，${displayed} 項${summary()}`;
  }
  function render() {
    page.innerHTML=order.slice(append?0:offset,offset+size).map(i=>row(items[i],i)).join('');
    prev.hidden=append || offset===0;
    next.hidden=offset+size>=order.length;
    count();
  }
  function filter() {
    const query=search.value.trim().toLowerCase(), first=[], rest=[];
    items.forEach((it,i)=>{
      if (!query) (pinned(it)?first:rest).push(i);
      else if (`${it.no} ${it.key} ${it.desc}`.toLowerCase().includes(query)) first.push(i);
      else if (pinned(it)) rest.push(i);
    });
    order=first.concat(rest);
    offset=0;
    render();
  }
  search.oninput=filter;
  prev.onclick=()=>{offset-=size;render();};
  next.onclick=()=>{offset+=size;render();};
  filter();
  return {render,count};
}
function planEditor(ctx) {
  const {items,plan={}}=ctx.boq, edits=new Map();
  const initial=it=>({count:it.count,s:plan[it.key]?.[0]||'',e:plan[it.key]?.[1]||''});
  const form=editor(ctx,'進度項次與排程',card('勾選計入進度的項次',pagerHTML('<div data-page></div>')),async ()=>{
    const planChanges=Object.create(null);
    items.forEach((it,i)=>{
      if (!edits.has(it.key)) return;
      const original=initial(it), {count:included,s,e}=edits.get(it.key);
      const delta={};
      if (included!==original.count) delta.count=included;
      if (s!==original.s || e!==original.e) delta.dates=s?[s,e]:null;
      if (!Object.keys(delta).length) return;
      if (included && DLProgress.weightOf(it)==null) throw Error(itemLabel(it,i)+' 缺少正契約量或計價資料');
      if ((s||e) && (!s||!e||e<s)) throw Error(itemLabel(it,i)+' 預定起訖日期不完整或順序有誤');
      planChanges[it.key]=delta;
    });
    if (Object.keys(planChanges).length) await ctx.store.updateBoq({project:ctx.project,planChanges});
  });
  form.classList.add('dl-plan-editor');
  pager(form,items,(it,i)=>{
    const v=edits.get(it.key)||initial(it);
    return `<div data-plan="${i}" style="padding:10px 0;border-bottom:1px solid var(--rule)">
      <label><input type="checkbox" name="count" ${v.count?'checked':''}> ${esc(it.no||it.key)}　${esc(it.desc)}</label>
      ${grid(field('s','預定開始',v.s,'date')+field('e','預定完成',v.e,'date'))}</div>`;
  },{append:true});
  form.addEventListener('input',e=>{
    const r=e.target.closest('[data-plan]');
    if (r) edits.set(items[+r.dataset.plan].key,{count:r.querySelector('[name=count]').checked,s:val(r,'s'),e:val(r,'e')});
  });
}
window.openDLPlanEditor=planEditor;
function signature(canvas,initial,changed) {
  const g=canvas.getContext('2d');
  let value=initial||'', drawing=null, generation=0, loading=!!initial;
  if (value) {
    const img=new Image(), prior=generation;
    img.onload=()=>{loading=false; if (generation===prior) g.drawImage(img,0,0,canvas.width,canvas.height);};
    img.onerror=()=>{loading=false;};
    img.src=value;
  }
  const point=e=>{
    const r=canvas.getBoundingClientRect();
    return [(e.clientX-r.left)*canvas.width/r.width,(e.clientY-r.top)*canvas.height/r.height];
  };
  canvas.onpointerdown=e=>{
    if (loading || drawing!==null || e.button!==0) return;
    generation++; drawing=e.pointerId;
    canvas.setPointerCapture(drawing);
    const [x,y]=point(e);
    g.lineWidth=3; g.lineCap='round'; g.lineJoin='round'; g.strokeStyle=g.fillStyle='#202728';
    g.beginPath(); g.arc(x,y,1.5,0,2*Math.PI); g.fill(); g.beginPath(); g.moveTo(x,y);
  };
  canvas.onpointermove=e=>{if(e.pointerId===drawing){g.lineTo(...point(e));g.stroke();}};
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
    if (e.pointerId===drawing) {drawing=null; value=canvas.toDataURL('image/png'); changed();}
  };
  return {read:()=>drawing===null?value:canvas.toDataURL('image/png'),clear(){generation++;loading=false;drawing=null;value='';g.clearRect(0,0,canvas.width,canvas.height);changed();}};
}
const rowSpecs={
  materials:[['name','材料名稱',60],['unit','單位',10],['contract','契約量'],['today','今日數量'],['note','備註',60]],
  labor:[['name','工種',40],['today','出工人數']],
  equip:[['name','機具名稱',40],['today','今日數量']]
};
function resourceRow(kind,r) {
  return rowBlock(rowSpecs[kind].map(([k,label,len])=>field(k,label,r[k],'text',len?`maxlength="${len}" ${k==='name'&&kind!=='materials'?`list="dl-${kind}"`:''}`:'inputmode="decimal"')).join(''));
}
function resourcePager(form,kind,initial,onRemove) {
  const list=form.querySelector(`[data-list="${kind}"]`), panel=list.parentElement;
  const nav=panel.querySelector('[data-resource-nav]'), back=nav.querySelector('[data-back]'), next=nav.querySelector('[data-next]');
  const empty=()=>Object.fromEntries(rowSpecs[kind].map(([k])=>[k,'']));
  const normalize=r=>Object.fromEntries(rowSpecs[kind].map(([k])=>[k,String(r[k]??'')]));
  const rows=initial.map(normalize);
  // 三種資源各八列，連同五十個工項及表頭，整張日誌仍在兩百個輸入欄以內。
  const size=8;
  let start=0;
  function render() {
    list.innerHTML=rows.slice(start,start+size).map(r=>resourceRow(kind,r)).join('');
    nav.hidden=rows.length<=size;
    back.disabled=start===0;
    next.disabled=start+size>=rows.length;
    nav.querySelector('span').textContent=`${start+1}～${Math.min(start+size,rows.length)}／${rows.length} 列`;
  }
  function indexOf(control) {
    return start+Array.prototype.indexOf.call(list.children,control.closest('[data-row]'));
  }
  list.oninput=e=>{rows[indexOf(e.target)][e.target.name]=e.target.value;};
  list.onclick=e=>{
    if (!e.target.closest('[data-act=remove]')) return;
    e.stopPropagation();
    rows.splice(indexOf(e.target),1);
    if (start && start>=rows.length) start-=size;
    render();onRemove();
  };
  back.onclick=()=>{start-=size;render();};
  next.onclick=()=>{start+=size;render();};
  panel.querySelector('[data-add]').onclick=()=>{
    start=Math.floor(rows.length/size)*size;
    rows.push(empty());render();
    list.lastElementChild.querySelector('input').focus();
  };
  render();
  return {rows,replace(nextRows){
    const next=nextRows.map(normalize);
    const changed=next.length!==rows.length || next.some((row,i)=>Object.keys(row).some(k=>row[k]!==rows[i][k]));
    rows.splice(0,rows.length,...next);
    start=0;render();
    return changed;
  }};
}
async function bringSource(ctx,source,date,exclude) {
  if (source==='prev') {
    const prev=ctx.logs.filter(l=>l.date<date && l.id!==exclude).at(-1);
    if (!prev) throw Error('這個工地還沒有更早的日誌可以帶入；請直接填寫。');
    const log=await ctx.store.getLog(prev.id);
    if (log.project!==ctx.project || log.date!==prev.date) throw Error('前一日日誌已變更，請重新開啟表單。');
    const names=rows=>rows.map(r=>({name:r.name,today:''}));
    const rows={materials:log.materials.map(r=>({name:r.name,unit:r.unit,contract:r.contract,note:r.note,today:''})),
      labor:names(log.labor),equip:names(log.equip)};
    if (!Object.values(rows).some(rs=>rs.length)) throw Error('前一日日誌沒有材料、出工或機具資料。');
    return {rows};
  }
  let logs;
  try {logs=await window.SD_STORE.list();}
  catch (err) {throw Error('無法讀取工地每日紀錄（'+(window.SD_STORE?err.message:'元件未載入')+'）。請直接填寫。');}
  const log=logs.find(l=>l.date===date && l.project===ctx.project);
  if (!log) throw Error('這一天還沒有工地每日紀錄；可以先到「工地每日紀錄」記錄，或直接填寫。');
  const quantities=rows=>rows.map(r=>({name:r.name,today:r.n}));
  const rows={labor:quantities(log.labor),equip:quantities(log.equip)};
  if (!log.weather.am && !log.weather.pm && !rows.labor.length && !rows.equip.length) throw Error('這天的每日紀錄沒有天氣、出工或機具資料。');
  return {rows,weather:log.weather};
}
const hasContent=row=>Object.values(row).some(v=>String(v??'').trim()!=='');
function mergeResources(current,incoming) {
  const rows=current.filter(hasContent).map(r=>({...r}));
  for (const row of incoming) {
    const existing=rows.find(r=>r.name.trim()===row.name.trim());
    if (!existing) {rows.push({...row});continue;}
    for (const [key,value] of Object.entries(row)) {
      if (String(existing[key]??'').trim()==='') existing[key]=value;
    }
  }
  return rows;
}
function choose(ctx,title,description,options,point) {
  const dlg=document.createElement('dialog');
  dlg.className='sk-dialog pj-dialog'; dlg.setAttribute('aria-label',title);
  dlg.innerHTML=`<div style="padding:18px"><h3>${esc(title)}</h3><p style="white-space:pre-line">${esc(description)}</p>
    ${group(options.map(([id,label])=>btn(id,label,id==='delete'?'danger':'',id==='delete'?'trash':'')).join(''))}</div>`;
  ctx.dialog.parentNode.append(dlg);
  return new Promise(resolve=>{
    let answer=null;
    dlg.onclose=()=>{dlg.remove();resolve(answer);};
    dlg.onclick=e=>{
      const b=e.target.closest('button');
      if (b) {answer=b.dataset.act;dlg.close();}
      else if (e.target===dlg) dlg.close();
    };
    dlg.showModal();dlg.querySelector('button').focus();
    if (point) {
      const r=dlg.querySelector('button:last-of-type').getBoundingClientRect();
      if (point.x>=r.left && point.x<=r.right && point.y>=r.top && point.y<=r.bottom) {
        dlg.style.marginBlock=point.y>innerHeight/2?'8px auto':'auto 8px';
      }
    }
  });
}
const draftKey=(ctx,log)=>`dl-draft:${ctx.project}:${log.id||'new'}:${log.date}`;
const resumeKey=ctx=>'dl-editor:'+ctx.project;
function readDraft(key) {
  try {return JSON.parse(localStorage.getItem(key));} catch {return null;}
}
function draftList(ctx) {
  const prefix='dl-draft:'+ctx.project+':';
  return Object.keys(localStorage).filter(k=>k.startsWith(prefix)).map(key=>{
    const record=readDraft(key);
    return record?.base && record.data && record.entries ? {key,record} : null;
  }).filter(Boolean).sort((a,b)=>b.record.time-a.record.time);
}
async function openLog(ctx,log={date:today()},selected=null) {
  const candidate=selected||draftList(ctx).find(({record})=>log.id?record.base.id===log.id:!record.base.id&&record.data.date===log.date);
  if (candidate) {
    const {key,record}=candidate;
    const stale=log.id && record.version!==log.version;
    const orphan=record.base.id && !log.id;
    const note=orphan?'原日誌已刪除。續填後可另存新日誌。':stale?`正式資料 v${log.version}，草稿來源 v${record.version}。`:'';
    const choice=await choose(ctx,'要繼續上次未儲存的內容嗎？',log.date+'　草稿暫存於 '+new Date(record.time).toLocaleString('zh-TW')+'\n'+note,
      [['resume','繼續'],['drop','捨棄']]);
    if (!choice || !ctx.active()) return;
    if (choice==='resume') {logEditor(ctx,log,record,key);return;}
    if (readDraft(key)?.time===record.time && readDraft(key)?.token===record.token) localStorage.removeItem(key);
    await ctx.refresh();
  }
  if (ctx.active()) logEditor(ctx,log);
}
function logEditor(ctx,official,draft,sourceKey) {
  const base=draft?{...draft.base,id:official.id}:official, data=draft?.data||base;
  const initialDate=official.date;
  const entries=new Map(Object.entries(data.items||{}).map(([key,q])=>[key,{quantity:String(q),itemNote:data.itemNotes?.[key]||''}]));
  for (const [key,value] of Object.entries(draft?.entries||{})) entries.set(key,value);
  const indices=new Map(ctx.boq.items.map((it,i)=>[it.key,i]));
  const items=[...ctx.boq.items];
  for (const key of entries.keys()) if (!indices.has(key)) items.push({key,no:key,desc:'（原標單項次）',unit:''});
  const resources=Object.keys(rowSpecs).map((kind,i)=>{
    const names=new Set(ctx.logs.flatMap(l=>l[kind].map(r=>r.name)));
    const options=`<datalist id="dl-${kind}">${[...names].map(name=>`<option value="${esc(name)}"></option>`).join('')}</datalist>`;
    const nav='<div data-resource-nav hidden><button type="button" class="bk-btn" data-back>上一頁</button> <span></span> <button type="button" class="bk-btn" data-next>下一頁</button></div>';
    const title=['材料','出工','機具'][i], add=['新增材料','新增工種','新增機具'][i];
    return card(title,`${options}<div data-list="${kind}"></div><button type="button" class="bk-btn" data-add="${kind}">${icon('plus')}${add}</button>${nav}`);
  }).join('');
  const techChoices=[...new Set([...TECH_ITEMS,...(base.techItems||[])])];
  const tech=`<div data-tech ${data.tech==='有'?'':'hidden'}><div style="display:flex;gap:6px 14px;flex-wrap:wrap">${techChoices.map(k=>`<label><input type="checkbox" name="techItems" value="${esc(k)}" ${data.techItems?.includes(k)?'checked':''}> ${esc(k)}</label>`).join('')}</div></div>`;
  const form=editor(ctx,base.id?'修改施工日誌':'新增施工日誌',
    card('日期與天氣',grid(field('date','施工日期',data.date,'date','required')+select('am','上午天氣',data.weather?.am,WEATHER)+select('pm','下午天氣',data.weather?.pm,WEATHER)+
      field('planPct','預定進度（%）',data.planPct,'text','inputmode="decimal" maxlength="10"'))+group(btn('bring','帶入資料')))+
    card('完成數量',pagerHTML('<div style="overflow-x:auto"><table class="bk-table bk-table--dense" aria-label="完成數量"><thead><tr><th scope="col">項次／累計與契約量</th><th scope="col">今日填報</th></tr></thead><tbody data-page></tbody></table></div>'))+resources+card('安全衛生',select('tech','專業技術士配置',data.tech,YES_NO)+tech+
      grid(select('brief','施工前勤前教育',data.safety?.brief,YES_NO)+select('newWorker','新進勞工教育訓練',data.safety?.newWorker,NEW_WORKER)+select('ppe','個人防護具檢查',data.safety?.ppe,YES_NO))+
      area('safetyOther','其他安全備註',data.safetyOther))+
    card('施工記事',area('tests','測試／檢驗',data.tests)+area('notify','通知事項',data.notify)+area('notes','備註',data.notes,5000))+
    card('填寫人簽名',`<canvas aria-label="手寫簽名板" width="800" height="220" style="display:block;width:100%;max-width:650px;height:auto;border:1px solid var(--rule-strong);border-radius:var(--r1);background:var(--surface);touch-action:none"></canvas>${btn('clearSign','清除簽名')}`),save);
  const touched=new Set(draft?.touched||[]), token=crypto.randomUUID();
  let timer, pending=false, finished=false, key=sourceKey||'', owner=draft?.token, ownerTime=draft?.time;
  const status=document.createElement('span');status.dataset.draftStatus='';status.setAttribute('role','status');
  form.querySelector('.sk-pv-title').append(status);
  const pad=signature(form.querySelector('canvas'),data.sign,()=>mark('sign'));
  form.querySelector('canvas').addEventListener('pointerdown',()=>mark('sign'));
  form.querySelector('[data-act=clearSign]').onclick=pad.clear;
  const resourceData={}, resourcePagers={};
  for (const kind of Object.keys(rowSpecs)) {
    const rows=draft?data[kind]:(data[kind]?.length?data[kind]:[{}]);
    resourcePagers[kind]=resourcePager(form,kind,rows,()=>mark(kind));
    resourceData[kind]=resourcePagers[kind].rows;
  }
  const bring=form.querySelector('[data-act=bring]');
  bring.onclick=async()=>{
    const date=form.elements.date.value;
    if (!date) {message(form,'請先填施工日期，再帶入資料。');form.elements.date.focus();return;}
    const active=()=>ctx.active() && ctx.dialog.open && form.isConnected && !form.inert && form.elements.date.value===date;
    bring.disabled=true;
    try {
      const source=await choose(ctx,'要從哪裡帶入？','前一日日誌：材料、出工、機具（今日數量留空）。\n同日工地每日紀錄：天氣、出工、機具（含數量）。\n帶入後都可以再修改。',
        [['prev','前一日日誌'],['sd','同日工地每日紀錄'],['cancel','取消']]);
      if (!active() || !source || source==='cancel') return;
      const {rows,weather}=await bringSource(ctx,source,date,base.id);
      if (!active()) return;
      const kinds=Object.keys(rows), weatherKeys=weather?['am','pm']:[];
      const hasExisting=kinds.some(k=>resourceData[k].some(hasContent)) || weatherKeys.some(k=>form.elements[k].value);
      let mode='overwrite';
      if (hasExisting) {
        mode=await choose(ctx,'畫面已經有資料','覆蓋會取代這次帶入的欄位。合併會保留現有內容，只補缺少的名稱與空白欄位。',
          [['overwrite','覆蓋'],['merge','合併'],['cancel','取消']]);
        if (!active() || !mode || mode==='cancel') return;
      }
      const updates=kinds.map(k=>[k,mode==='merge'?mergeResources(resourceData[k],rows[k]):rows[k]]);
      if (updates.some(([,rs])=>rs.length>100)) throw Error('帶入後超過每類 100 列的上限，請先刪除多餘的列。');
      let changed=false;
      for (const [kind,next] of updates) {
        if (resourcePagers[kind].replace(next)) {mark(kind);changed=true;}
      }
      for (const k of weatherKeys) {
        const control=form.elements[k], value=weather[k]||'';
        if ((mode==='merge' && control.value) || control.value===value) continue;
        if (![...control.options].some(o=>o.value===value)) control.add(new Option(value,value));
        control.value=value;mark(k);changed=true;
      }
      if (changed) form.dispatchEvent(new Event('input',{bubbles:true}));
      message(form,source==='prev'?'已從前一日日誌帶入材料、出工、機具；帶入的今日數量留空。':'已從同日工地每日紀錄帶入天氣、出工、機具。');
    } catch (err) {if (active()) message(form,err.message);}
    finally {bring.disabled=false;}
  };
  function values() {
    const fields=['date','planPct','tech','tests','notify','notes','safetyOther'];
    const read=name=>form.elements.namedItem(name).value;
    const d=Object.fromEntries(fields.map(k=>[k,read(k)]));
    d.weather={am:read('am'),pm:read('pm')};
    d.safety=Object.fromEntries(['brief','newWorker','ppe'].map(k=>[k,read(k)]));
    d.techItems=[...form.querySelectorAll('[name=techItems]:checked')].map(n=>n.value);
    d.sign=pad.read();
    return {...d,...resourceData};
  }
  function removeOwned() {
    const stored=owner && readDraft(key);
    if (stored && stored.token===owner && stored.time===ownerTime) localStorage.removeItem(key);
  }
  function flush() {
    clearTimeout(timer);
    if (!pending||finished) return;
    try {
      const d=values(), address={id:base.id,date:base.id?initialDate:(d.date||initialDate)};
      const next=draftKey(ctx,address)+':'+token, record={token,time:Date.now(),version:base.version??0,base,data:d,entries:Object.fromEntries(entries),touched:[...touched]};
      localStorage.setItem(next,JSON.stringify(record));
      if (next!==key) removeOwned();
      key=next;owner=token;ownerTime=record.time;pending=false;
      sessionStorage.setItem(resumeKey(ctx),JSON.stringify({...address,key:next}));
      status.textContent='已暫存';
    } catch {status.textContent='草稿暫存失敗，請保留畫面並儲存日誌。';}
  }
  function mark(k) {
    if (!k||k==='search') return;
    touched.add(k);pending=true;status.textContent='尚未暫存';clearTimeout(timer);timer=setTimeout(flush,800);
  }
  function finish() {
    finished=true;clearTimeout(timer);removeOwned();sessionStorage.removeItem(resumeKey(ctx));
  }
  const events=new AbortController(), listen={signal:events.signal};
  form.addEventListener('focusout',flush,listen);
  document.addEventListener('visibilitychange',flush,listen);
  window.addEventListener('pagehide',flush,listen);
  function leave() {
    flush();events.abort();watch.disconnect();clearTimeout(timer);
    sessionStorage.removeItem(resumeKey(ctx));
  }
  const watch=new MutationObserver(()=>{if (!form.isConnected) leave();});
  watch.observe(document.getElementById('content')||document.body,{childList:true,subtree:true});
  ctx.dialog.addEventListener('close',()=>{
    leave();
    if (!finished && ctx.active()) ctx.refresh().catch(err=>message(ctx.main,err.message));
  },{once:true,signal:events.signal});
  form.addEventListener('discard',()=>{
    finish();
    if (ctx.active()) ctx.refresh().catch(err=>message(ctx.main,err.message));
  },listen);
  form.addEventListener('stash',e=>{flush();if (pending) e.preventDefault();},listen);
  if (draft) {sessionStorage.setItem(resumeKey(ctx),JSON.stringify({id:official.id,date:initialDate,key:sourceKey}));status.textContent='已續填草稿';form.dispatchEvent(new Event('input',{bubbles:true}));}
  let before=quantities(ctx.logs,data.date,base.id);
  function displayQty(raw) {
    try {return numeric(raw,'')??0;} catch {return NaN;}
  }
  function totalText(it,raw) {
    const n=displayQty(raw);
    if (!Number.isFinite(n)) return '請檢查今日數量格式';
    return `累計／契約量　${fmt((before.get(it.key)||0)+n)}／${it.qty==null?'—':fmt(it.qty)}\u2060\u00a0\u2060${it.unit}`;
  }
  const list=pager(form,items,(it,i)=>{
    const v=entries.get(it.key)||{};
    return `<tr data-entry="${i}"><td><strong>${esc(it.no||it.key)}　${esc(it.desc)}</strong><div class="sd-hint bk-num" data-total>${esc(totalText(it,v.quantity))}</div></td><td>
      ${grid(field('quantity',`今日數量${it.unit?`（${esc(it.unit)}）`:''}`,v.quantity,'text','inputmode="decimal"')+field('itemNote','工項備註',v.itemNote,'text','maxlength="100"'))}</td></tr>`;
  },{
    pinned:it=>{const v=entries.get(it.key);return !!(v?.quantity||v?.itemNote);},
    summary:()=>`，已完成 ${[...entries.values()].filter(v=>displayQty(v.quantity)>0).length} 項`
  });
  form.addEventListener('input',e=>{
    const n=e.target, r=n.closest('[data-entry]');
    if (r) {
      const it=items[+r.dataset.entry], quantity=r.querySelector('[name=quantity]').value, itemNote=r.querySelector('[name=itemNote]').value;
      entries.set(it.key,{quantity,itemNote});r.querySelector('[data-total]').textContent=totalText(it,quantity);
      list.count();mark('items');return;
    }
    const checked=n.name==='techItems'?[...form.querySelectorAll('[name=techItems]:checked')]:[];
    if (n.checked && checked.length>2 && !checked.every(box=>base.techItems?.includes(box.value))) {
      n.checked=false;message(form,'專業技術士配置最多兩項');return;
    }
    if (n.name==='tech') form.querySelector('[data-tech]').hidden=n.value!=='有';
    if (n.name==='date') {before=quantities(ctx.logs,n.value,base.id);list.render();}
    mark(n.closest('[data-list]')?.dataset.list||n.name);
  });
  form.addEventListener('click',e=>{
    const b=e.target.closest('[data-add],[data-act=remove]');
    if (b) mark(b.dataset.add||b.closest('[data-list]').dataset.list);
  });
  form.elements.date.addEventListener('change',async()=>{
    if (base.id) return;
    const date=form.elements.date.value;
    const other=draftList(ctx).find(x=>x.key!==key && !x.record.base.id && x.record.data.date===date);
    if (!other) return;
    const choice=await choose(ctx,'要繼續上次未儲存的內容嗎？',date+' 有另一份草稿。',[['keep','保留目前填寫'],['resume','繼續上次草稿'],['drop','捨棄上次草稿']]);
    if (!ctx.active()) return;
    if (choice==='drop' && readDraft(other.key)?.time===other.record.time) localStorage.removeItem(other.key);
    if (choice==='resume') {
      flush();
      ctx.dialog.addEventListener('close',()=>logEditor(ctx,{date},other.record,other.key),{once:true});
      ctx.dialog.close();
    }
  });
  async function save() {
    const d=values(), patch={};
    if (!d.date) throw Error('請填寫施工日期');
    for (const k of ['date','planPct','tech','tests','notify','notes','safetyOther','sign']) {
      if (!base.id||(touched.has(k)&&d[k]!==String(base[k]??''))) patch[k]=d[k].trim();
    }
    if (patch.sign && (patch.sign.length>400000||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(patch.sign))) throw Error('簽名圖檔格式或大小不正確');
    if (patch.planPct) {
      if (numeric(patch.planPct,'預定進度')>100||patch.planPct.length>10) throw Error('預定進度請填 0～100 的數字');
      patch.planPct=patch.planPct.normalize('NFKC').replaceAll(',','');
    }
    for (const [kind,fields] of [['weather',['am','pm']],['safety',['brief','newWorker','ppe']]]) {
      if (!base.id||fields.some(k=>touched.has(k))) patch[kind]={...base[kind],...Object.fromEntries(fields.filter(k=>!base.id||touched.has(k)).map(k=>[k,d[kind][k]]))};
    }
    if (!base.id||touched.has('techItems')||touched.has('tech')) {
      patch.techItems=d.tech==='有'?d.techItems:[];
      if (patch.techItems.length>2 && (!base.id || !patch.techItems.every(k=>base.techItems?.includes(k)))) throw Error('專業技術士配置最多兩項');
    }
    if (!base.id||touched.has('items')) {
      patch.items={...base.items}; patch.itemNotes={...base.itemNotes};
      for (const [k,v] of entries) {
        if (String(base.items?.[k]??'')===v.quantity && (base.itemNotes?.[k]||'')===v.itemNote) continue;
        const i=indices.get(k), label=i==null?'原標單項次 '+k:itemLabel(ctx.boq.items[i],i);
        const q=numeric(v.quantity,label+' 今日數量');
        if (!q && v.itemNote.trim()) throw Error(label+' 有工項備註，請填大於零的完成數量');
        if (q) patch.items[k]=q; else delete patch.items[k];
        if (v.itemNote.trim()) patch.itemNotes[k]=v.itemNote.trim(); else delete patch.itemNotes[k];
      }
    }
    for (const kind of Object.keys(rowSpecs)) if (!base.id||touched.has(kind)) {
      patch[kind]=d[kind].map((r,i)=>{
        const label=`第 ${i+1} 列／${r.name||rowSpecs[kind][0][1]} `;
        if (!r.name.trim() && Object.values(r).some(v=>v.trim())) throw Error(label+'請填名稱');
        return Object.fromEntries(rowSpecs[kind].map(([k,name,len])=>[k,len?r[k].trim():numeric(r[k],label+name)]));
      }).filter(r=>r.name);
      if (patch[kind].length>100) throw Error('材料、出工及機具各限 100 列');
    }
    if (base.id) {
      let current;
      try {current=await ctx.store.getLog(base.id);}
      catch (err) {
        if (!ctx.active()) return false;
        const latest=await ctx.store.load();
        if (latest.logs.some(l=>l.id===base.id)) throw err;
        pending=true;flush();
        if (pending) throw Error('原日誌已刪除，草稿暫存失敗，請保留畫面。');
        const choice=await choose(ctx,'正式日誌已被刪除','你的草稿已暫存。返回清單後，可點「續填」另存新日誌。',
          [['edit','繼續編輯'],['list','保留草稿並返回清單']]);
        return choice==='list';
      }
      if (!ctx.active()) return false;
      if (current.version!==base.version) {
        const replaced=[];
        for (const kind of Object.keys(rowSpecs)) if (patch[kind]) {
          const old=base[kind]||[], latest=current[kind]||[], mine=patch[kind];
          if (JSON.stringify(old)===JSON.stringify(latest)) continue;
          if (old.length===mine.length && old.length===latest.length &&
              old.every((row,i)=>row.name===mine[i].name && row.name===latest[i].name)) {
            patch[kind]=mine.map((row,i)=>({...latest[i],...Object.fromEntries(Object.entries(row).filter(([k,v])=>v!==old[i][k]))}));
          } else replaced.push({materials:'材料',labor:'出工',equip:'機具'}[kind]);
        }
        const rowWarning=replaced.length?'\n雙方曾變更列，覆蓋會採用草稿的整份'+replaced.join('、')+'清單。':'';
        pending=true;flush();
        const choice=await choose(ctx,'日誌版本衝突',`目前正式版本 v${current.version}，你的草稿來自 v${base.version}。\n正式備註：${current.notes||'（未填）'}\n草稿備註：${d.notes||'（未填）'}${rowWarning}`,
          [['keep','繼續編輯'],['drop','放棄草稿'],['overwrite','覆蓋已修改欄位']]);
        if (!ctx.active()||!choice||choice==='keep') return false;
        if (choice==='drop') {finish();return true;}
      }
      // 逐鍵合併本分頁改動，另一分頁修改的其他項次與天氣欄位沿用正式值。
      for (const k of ['items','itemNotes','safety','weather']) if (patch[k]) {
        const edits=patch[k], merged={...current[k]};
        for (const field of new Set([...Object.keys(base[k]||{}),...Object.keys(edits)])) {
          if (edits[field]===base[k]?.[field]) continue;
          if (Object.hasOwn(edits,field)) merged[field]=edits[field]; else delete merged[field];
        }
        patch[k]=merged;
      }
      if (patch.items) for (const k of Object.keys(patch.itemNotes)) {
        if (!patch.items[k]) {
          if (patch.itemNotes[k]!==current.itemNotes?.[k]) throw Error('項次 '+k+' 的正式數量已變更，請確認完成數量與備註');
          delete patch.itemNotes[k];
        }
      }
      await ctx.store.changeExisting(ctx.project,current.version,current.id,patch);
    } else {
      try {await ctx.store.saveLog({...patch,project:ctx.project});}
      catch (err) {
        form.dispatchEvent(new Event('input',{bubbles:true}));
        pending=true;flush();
        if (pending) throw Error(err.message.replace(/；你剛填的內容會保留為草稿。$/,'。')+' 草稿暫存失敗，請保留畫面。');
        throw err;
      }
    }
    finish();return true;
  }
}
const resourcesText=(rows,unit)=>rows.map(r=>`${r.name} ${r.today??'—'}${unit}`).join('、');
function itemLines(log,catalog,total) {
  return Object.entries(log.items).map(([key,n])=>{
    const it=catalog.get(key)||{no:key,desc:'（原標單項次）'};
    return [it.no||key,it.desc,it.unit,it.qty,n,Number(total.get(key).toPrecision(15)),log.itemNotes[key]||''];
  });
}
function actualProgressByDay(ctx,logs) {
  return DLProgress.compute(ctx.boq,ctx.logs,logs.at(-1).date).dailyActual;
}
function exportExcel(ctx,logs=ctx.logs,actualByDay=actualProgressByDay(ctx,logs)) {
  const details=[['日期','工程名稱','標案編號','上午天氣','下午天氣','預定進度（填報值，%）','出工','合計人數','機具','材料（名稱／單位／契約量／今日／備註）','專業技術士','技術項目','勤前教育','新進勞工教育','防護具','其他安全備註','測試／檢驗','通知事項','備註','簽名','填寫人','實際進度']];
  const work=[['日期','項次','名稱','單位','契約量','今日完成','累計完成','工項備註']];
  const catalog=new Map(ctx.boq.items.map(i=>[i.key,i]));
  const total=quantities(ctx.logs.filter(l=>l.date<logs[0].date),logs[0].date);
  for (const l of logs) {
    const s=l.safety, actual=actualByDay.get(DLProgress.dayNum(l.date));
    details.push([l.date,ctx.boq.info.title,ctx.boq.info.no,l.weather.am,l.weather.pm,l.planPct===''?null:+l.planPct,resourcesText(l.labor,'人'),sum(l.labor,r=>r.today),
      resourcesText(l.equip,''),l.materials.map(r=>[r.name,r.unit,r.contract,r.today,r.note].join('／')).join('\n'),l.tech,l.techItems.join('、'),s.brief,s.newWorker,s.ppe,
      l.safetyOther,l.tests,l.notify,l.notes,l.hasSign?'已簽名':'未簽名',l.updatedBy||l.createdBy,actual==null?'—':{t:'n',v:actual,z:'0.0%'}]);
    for (const [k,n] of Object.entries(l.items)) total.set(k,(total.get(k)||0)+n);
    work.push(...itemLines(l,catalog,total).map(row=>[l.date,...row]));
  }
  return writeBook([['日誌明細',details,details[0].map(()=>20)],['完成數量',work,[14,14,30,10,14,14,14,32]]],`${filename(ctx,logs)}.xlsx`);
}
const filename=(ctx,logs=ctx.logs)=>`施工日誌_${(ctx.boq.info.title||ctx.store.projectName()).replace(/[\\/:*?"<>|]/g,'-')}_${logs[0].date}_${logs.at(-1).date}`;
function paperTable(title,labels,rows,labelColumn=false) {
  const columns=labelColumn?'<colgroup><col style="width:22%"><col></colgroup>':'';
  return `<div data-paper-table><div style="font-weight:bold;margin-top:7px">${esc(title)}</div><table class="pp-table">${columns}<thead><tr>${labels.map(l=>`<th>${l}</th>`).join('')}</tr></thead><tbody>
    ${rows.length?rows.map(r=>`<tr>${r.map((v,i)=>labelColumn && i===0?`<th>${esc(v)}</th>`:`<td style="white-space:pre-wrap">${esc(v)}</td>`).join('')}</tr>`).join(''):`<tr><td colspan="${labels.length}">　</td></tr>`}</tbody></table></div>`;
}
function paperPage(date,body) {
  return `<section data-paper-day="${esc(date)}"><div class="pp-content" style="height:270mm;display:flex;flex-direction:column;overflow-wrap:anywhere">
    <div data-paper-body style="flex:none">${body}</div><footer style="flex:none;margin-top:auto;padding-top:2mm;display:flex;justify-content:space-between">
    <span data-attachments></span><span data-page-number>第 1 頁／共 1 頁</span></footer></div></section>`;
}
const paperPercent=new Intl.NumberFormat('en-US',{style:'percent',useGrouping:false,minimumFractionDigits:1,maximumFractionDigits:1});
function dayPaper(ctx,l,lines,actual) {
  const info=ctx.boq.info;
  const summary=[['專業技術士配置',[l.tech,...l.techItems].filter(Boolean).join('／')],['安全衛生',`勤前教育 ${l.safety.brief||'—'}　新進勞工教育 ${l.safety.newWorker||'—'}　防護具 ${l.safety.ppe||'—'}`],
    ['其他安全備註',l.safetyOther],['測試／檢驗',l.tests],['通知事項',l.notify],['備註',l.notes]];
  return paperPage(l.date,`<div class="pp-company">${esc(info.contractor||ctx.store.companyName())}</div><div class="pp-title">施工日誌</div>
    <div class="pp-no" style="display:flex;justify-content:space-between"><span>實際進度　<span data-paper-actual>${actual==null?'—':paperPercent.format(actual)}</span></span>
    <span>${esc(l.date)}　上午 ${esc(l.weather.am||'—')}／下午 ${esc(l.weather.pm||'—')}</span></div>
    ${paperTable('工程資料',['項目','內容'],[['工程名稱',info.title||ctx.store.projectName()],['標案編號',info.no],['施工地點',info.location],['預定進度',l.planPct!==''?l.planPct+'%':'']],true)}
    ${paperTable('出工與機具',['工種','出工人數','機具名稱','數量'],Array.from({length:Math.max(l.labor.length,l.equip.length)},(_,i)=>[l.labor[i]?.name,l.labor[i]?.today,l.equip[i]?.name,l.equip[i]?.today]))}
    ${paperTable('完成數量',['項次','名稱','單位','契約量','今日','累計','備註'],lines)}
    ${paperTable('材料',['名稱','單位','契約量','今日','備註'],l.materials.map(r=>[r.name,r.unit,r.contract,r.today,r.note]))}
    ${paperTable('現場紀錄與備註',['項目','填報內容'],summary,true)}
    <div class="pp-signs" style="justify-content:flex-end">填寫人簽名　${l.sign?`<img alt="填寫人簽名" style="width:42mm;height:12mm;object-fit:contain" src="${esc(l.sign)}">`:'未簽名'}</div>
    `);
}
function paperFits(page) {
  const content=page.firstElementChild;
  // 留一小段餘裕，避免畫面和列印引擎的行高捨入讓內文碰到頁尾。
  return content.firstElementChild.offsetHeight+content.lastElementChild.offsetHeight+4<=content.clientHeight;
}
function appendPaperTable(main,table,after) {
  const source=table.querySelector('tbody');
  const rows=[...source.rows];
  source.replaceChildren();
  const date=main.dataset.paperDay;
  let page,body;
  function nextPage() {
    after.insertAdjacentHTML('afterend',paperPage(date,`<div class="pp-title">施工日誌續頁</div><div class="pp-no">${esc(date)}</div>`));
    after=page=after.nextElementSibling;
    const section=table.cloneNode(true);
    page.querySelector('[data-paper-body]').append(section);
    body=section.querySelector('tbody');
  }
  nextPage();
  for (const row of rows) {
    body.append(row);
    if (paperFits(page)) continue;
    if (body.rows.length>1) {
      nextPage();
      body.append(row);
      if (paperFits(page)) continue;
    }
    // 單列本身超過一頁才拆儲存格文字。以實際換行量出可容納的前段，續頁重印欄名。
    let remaining=Array.from(row.cells,cell=>Array.from(cell.textContent));
    let part=row;
    while (!paperFits(page)) {
      let low=0,high=Math.max(...remaining.map(chars=>chars.length));
      const prefix=count=>remaining.forEach((chars,i)=>{part.cells[i].textContent=chars.slice(0,count).join('');});
      while (low<high) {
        const mid=Math.ceil((low+high)/2);
        prefix(mid);
        if (paperFits(page)) low=mid; else high=mid-1;
      }
      if (!low) throw Error(`${date} 的續頁無法容納一行文字，請重新開啟預覽。`);
      prefix(low);
      remaining=remaining.map((chars,i)=>part.cells[i].tagName==='TH'?chars:chars.slice(low));
      nextPage();
      part=row.cloneNode(true);
      remaining.forEach((chars,i)=>{part.cells[i].textContent=chars.join('');});
      body.append(part);
    }
  }
  return after;
}
function paginateDays(doc) {
  for (const main of [...doc.children]) {
    if (paperFits(main)) continue;
    const tables=[...main.querySelectorAll('[data-paper-table]')];
    const sign=main.querySelector('.pp-signs');
    tables.forEach(table=>table.remove());
    let after=main;
    for (const table of tables) {
      sign.before(table);
      if (paperFits(main)) continue;
      table.remove();
      after=appendPaperTable(main,table,after);
    }
    let count=0;
    for (let page=main;page!==after;page=page.nextElementSibling) count++;
    main.querySelector('[data-attachments]').textContent=`附件 ${count} 張`;
  }
  const pages=[...doc.children];
  pages.forEach((page,i)=>{
    page.classList.toggle('pp-page2',i>0);
    page.querySelector('[data-page-number]').textContent=`第 ${i+1} 頁／共 ${pages.length} 頁`;
  });
  return pages.length;
}
async function downloadDays(doc,name,onPage) {
  if (!window.html2pdf) {
    await new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='js/vendor/html2pdf.bundle.min.js';
      script.onload=resolve;
      script.onerror=()=>{script.remove();reject(Error('無法載入本站的 PDF 元件，請重試或使用列印。'));};
      document.head.append(script);
    });
  }
  const days=[...doc.querySelectorAll('[data-paper-day]')];
  let pdf;
  for (const [index,day] of days.entries()) {
    onPage(index+1,days.length);
    const page=day.cloneNode(true);
    page.classList.remove('pp-page2');
    const worker=window.html2pdf().set({
      margin:[10,10,12,10], jsPDF:{unit:'mm',format:'a4',orientation:'portrait'},
      image:{type:'jpeg',quality:0.95}, pagebreak:{mode:[]}, enableLinks:false,
      html2canvas:{scale:2,backgroundColor:'#ffffff',windowWidth:Math.max(1024,window.innerWidth),scrollX:0,scrollY:0}
    }).from(page).toCanvas();
    const canvas=await worker.get('canvas');
    try {
      // 逐頁檢查畫布，空白頁不送出。
      const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      let ink=false;
      for (let i=0;i<pixels.length;i+=4) {
        if (pixels[i+3] && pixels[i]<220) {ink=true;break;}
      }
      if (!ink) throw Error(`${day.dataset.paperDay} 的 PDF 頁面空白，請重新產生或使用列印。`);
      if (!pdf) pdf=await worker.toPdf().get('pdf');
      else {
        pdf.addPage();
        const width=pdf.internal.pageSize.getWidth()-20;
        pdf.addImage(canvas.toDataURL('image/jpeg',0.95),'JPEG',10,10,width,width*canvas.height/canvas.width);
      }
    } finally {canvas.width=canvas.height=0;}
  }
  return await DLShare.saveBlob(pdf.output('blob'),name);
}
async function preview(ctx,from=ctx.logs.at(-Math.min(5,ctx.logs.length)).date,to=ctx.logs.at(-1).date) {
  if (!from || !to || from>to) throw Error('請選擇有效的起訖日期');
  const reopened=ctx.dialog.open;
  const selected=ctx.logs.filter(l=>l.date>=from && l.date<=to);
  if (!selected.length) throw Error('所選日期區間沒有日誌');
  const full=await Promise.all(selected.map(l=>ctx.store.getLog(l.id)));
  if (!ctx.active() || (reopened&&!ctx.dialog.open)) return;
  const dlg=ctx.dialog, catalog=new Map(ctx.boq.items.map(i=>[i.key,i]));
  const total=quantities(ctx.logs.filter(l=>l.date<from),from);
  const actualByDay=actualProgressByDay(ctx,full);
  const pages=full.map(l=>{
    for (const [k,n] of Object.entries(l.items)) total.set(k,(total.get(k)||0)+n);
    return dayPaper(ctx,l,itemLines(l,catalog,total),actualByDay.get(DLProgress.dayNum(l.date)));
  });
  const workRows=sum(full,l=>Object.keys(l.items).length);
  dlg.className='sk-preview sd-pv';
  dlg.setAttribute('aria-label','施工日誌列印預覽');
  dlg.innerHTML=`<div class="sk-pv-bar">${btn('close','關閉','ghost','close')}<div class="sk-pv-title"><b>施工日誌列印預覽</b><span>正在計算頁數…</span></div>${field('from','起日',from,'date')}${field('to','迄日',to,'date')}${btn('applyRange','套用區間')}${group(btn('print',DLShare.inApp?'列印（App 內不支援，請用 PDF）':'列印','','print')+btn('pdf','下載 PDF','primary','pdf')+btn('excel','匯出 Excel','','excel'))}</div>${msgBox}
    <div class="sk-pv-wrap" style="overflow-x:auto"><div class="sk-paper"><div class="pp-doc">${pages.join('')}</div></div></div>`;
  dlg.oncancel=null;
  if (!dlg.open) dlg.showModal();
  const rangeButton=dlg.querySelector('[data-act=applyRange]');
  rangeButton.onclick=async()=>{
    rangeButton.disabled=true;
    try {await preview(ctx,val(dlg,'from'),val(dlg,'to'));}
    catch(err) {message(dlg,err.message);}
    finally {rangeButton.disabled=false;}
  };
  const outputButtons=dlg.querySelectorAll('[data-act=pdf],[data-act=print],[data-act=excel]');
  outputButtons.forEach(b=>b.disabled=true);
  const paper=dlg.querySelector('.sk-paper'), doc=paper.querySelector('.pp-doc');
  const decoded=await Promise.allSettled([...doc.querySelectorAll('img')].map(img=>img.decode()));
  if (!paper.isConnected) return;
  if (decoded.some(r=>r.status==='rejected')) {message(dlg,'簽名影像讀取失敗，請重新開啟該日日誌確認。');return;}
  await document.fonts.ready;
  if (!ctx.active() || !dlg.open || !paper.isConnected) return;
  const pageCount=paginateDays(doc);
  dlg.querySelector('.sk-pv-title span').textContent=`A4 直式 · ${full.length} 天，完成工項 ${workRows} 列，共 ${pageCount} 頁`;
  outputButtons.forEach(b=>b.disabled=false);
  for (const input of dlg.querySelectorAll('input[type=date]')) input.oninput=()=>{
    outputButtons.forEach(b=>b.disabled=true);
    message(dlg,'日期已變更，請按「套用區間」更新預覽。');
  };
  const wrap=paper.parentElement;
  paper.style.zoom=Math.min(1,(wrap.clientWidth-24)/paper.offsetWidth);
  dlg.querySelector('[data-act=print]').onclick=()=>window.SelfCheckPrint.print(paper);
  const saveOutput=async e=>{
    const b=e.currentTarget, bar=b.closest('.sk-pv-bar');
    const label=b.textContent, content=[...b.childNodes];
    message(dlg,'');bar.inert=true;
    try {
      const result=b.dataset.act==='excel'?await exportExcel(ctx,full,actualByDay):
        await downloadDays(doc,`${filename(ctx,selected)}.pdf`,(i,n)=>{b.textContent=`正在產生 ${i}／${n} 頁…`;});
      if (result==='hint') message(dlg,`若無法儲存檔案，請點右上角「⋯」→「在瀏覽器開啟」，再按「${label}」。`);
    }
    catch (err) {message(dlg,err.message);}
    finally {bar.inert=false;b.replaceChildren(...content);}
  };
  dlg.querySelector('[data-act=pdf]').onclick=saveOutput;
  dlg.querySelector('[data-act=excel]').onclick=saveOutput;
}
window.addEventListener('print-unsupported',()=>{
  const dlg=document.querySelector('[data-daily-log] dialog.sd-pv[open]');
  if (dlg) message(dlg,'此瀏覽器未完成列印。請按「下載 PDF」，或從右上角「⋯」選擇用 Safari／Chrome 開啟後列印。');
});
function statsHTML(ctx) {
  const p=DLProgress.compute(ctx.boq,ctx.logs,ctx.cutoff), t=p.text;
  const stat=(label,value,unit='')=>{
    const suffix=value==='—'?'':unit;
    const wide=String(value).length>=10;
    return `<div class="bk-stat${wide?' bk-stat--pair':''}"><span class="bk-stat__label">${label}</span>
      <span style="white-space:nowrap"><b class="bk-stat__value bk-num">${esc(value)}</b><small class="bk-stat__unit">${suffix}</small></span></div>`;
  };
  const tone={behind:'danger',overrun:'warn',ahead:'ok',onTrack:'ok'}[p.lag.kind];
  return `<div class="bk-stats">
    ${stat('契約金額',t.contract,'元')}${stat('累計完成金額',t.done,'元')}
    ${stat('實際完成',t.actual.replace(/%$/,''),'%')}${stat('預定完成',t.planned.replace(/%$/,''),'%')}
    ${stat('已填天數',p.loggedDays,'天')}
    <div class="bk-stat"><span class="bk-stat__label">進度差異</span>
      <b class="bk-stat__value bk-num"><span${tone?` class="bk-badge bk-badge--${tone}" style="white-space:normal"`:''}>${esc(t.lag).replace(/(\d+) 天/g,'$1&nbsp;天')}</span></b></div></div>`+
    (t.note?`<p class="sd-hint bk-num">${esc(t.note)}</p>`:'')+
    (p.laterLogDays?`<p class="sd-hint bk-num">另有 ${p.laterLogDays}&nbsp;天晚於基準日</p>`:'');
}
function dashboard(ctx) {
  const {boq,logs}=ctx;
  const actions=group((boq?btn('info','工程資料','','edit')+btn('plan','進度項次與排程','','calendar'):'')+
    '<a class="bk-btn bk-btn--ghost" href="#/schedule">看施工進度表</a>');
  const title=`<header class="bk-pagehead"><div><h1 class="bk-pagehead__title">施工日誌</h1>
    <p class="bk-pagehead__meta">${esc(ctx.store.projectName())}・基準日 <time class="bk-num" data-cutoff>${esc(ctx.cutoff)}</time></p></div>
    <div class="bk-pagehead__actions">${actions}</div></header>`;
  const upload='<input type="file" accept=".xlsx,.xls,.csv" data-file hidden>';
  if (!boq) return title+msgBox+`<section class="bk-empty"><h2 class="bk-empty__title">這個工地還沒有標單</h2>
    <p class="bk-empty__hint">匯入 Excel／CSV，或逐列輸入標單項次，即可開始填寫日誌。</p>
    <div class="bk-empty__action">${group(btn('import','匯入標單','primary','excel')+btn('manual','手動建立')+btn('template','下載匯入範本','','excel'))}</div>${upload}</section>`+statsHTML(ctx);
  const add=btn('new','新增日誌','primary','plus');
  const drafts=draftList(ctx).map(({record,key})=>
    `<button type="button" class="bk-btn bk-btn--ghost" data-draft-key="${esc(key)}">續填 ${esc(record.data.date)} 草稿</button>`).join('');
  const rows=logs.slice().reverse().map(l=>`<li style="display:flex;align-items:center;flex-wrap:wrap;gap:var(--s2) var(--s4);padding:var(--s3) 0;border-bottom:1px solid var(--rule)">
    <div style="flex:1 1 10rem"><b><time class="bk-num">${esc(l.date)}</time></b><div class="bk-stat__label">上午 ${esc(l.weather.am||'—')}／下午 ${esc(l.weather.pm||'—')}</div></div>
    <div style="flex:1 1 9rem"><span class="bk-num">出工 ${fmt(sum(l.labor,r=>r.today))}&nbsp;人　完成 ${Object.keys(l.items).length}&nbsp;項</span>
      <div class="bk-stat__label">${l.hasSign?'已簽名':'未簽名'}</div></div>
    ${group(`<button type="button" class="bk-btn bk-btn--ghost" data-edit="${esc(l.id)}" aria-label="編輯 ${esc(l.date)} 日誌">${icon('edit')}編輯</button>
      <button type="button" class="bk-btn bk-btn--danger" data-delete="${esc(l.id)}" aria-label="刪除 ${esc(l.date)} 日誌">${icon('trash')}刪除</button>`)}</li>`).join('');
  const list=rows?`<ul aria-label="日誌清單" style="margin:0;padding:0;list-style:none">${rows}</ul>`:
    `<div class="bk-empty"><h3 class="bk-empty__title">這個工地還沒有日誌</h3><p class="bk-empty__hint">新增第一天的施工紀錄，填寫天氣、出工與完成數量。</p><div class="bk-empty__action">${add}</div></div>`;
  const tools=rows?add+group(btn('preview','列印／PDF','','print')+btn('excel','匯出 Excel','','excel')):'';
  const demo=boq.source?.name==='示範資料';
  return title+msgBox+(demo?`<div class="sd-warn">目前工地使用示範資料。 ${btn('import','重新匯入正式標單')}${upload}</div>`:'')+
    `<section class="bk-panel" aria-label="施工統計"><div class="bk-panel__body"><label>基準日 <input class="bk-num" type="date" name="cutoff" value="${esc(ctx.cutoff)}"></label>
    <div data-stats>${statsHTML(ctx)}</div></div></section>
    <section class="bk-panel"><div class="bk-panel__head" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:var(--s2)"><h2 style="margin:0;font:inherit">日誌清單</h2>${tools?`<div class="bk-btn-group">${tools}</div>`:''}</div>
    <div class="bk-panel__body">${drafts?group(drafts):''}${list}</div></section>`;
}
function mount(el) {
  const root=el.querySelector('[data-daily-log]'), main=root.querySelector('main'), store=window.DL_STORE;
  const project=window.APP_STORE?.current?.();
  const ctx={store,project,main,dialog:root.querySelector('dialog'),boq:null,logs:[],cutoff:today(),active:()=>root.isConnected && project===window.APP_STORE?.current?.(),
    defaults:()=>({title:store.projectName(),contractor:store.companyName()}),
    async refresh(){
      const data=await store.load();
      if (!ctx.active()) return;
      ctx.boq=data.boq;ctx.logs=data.logs;main.innerHTML=dashboard(ctx);
    }};
  ctx.dialog.onclick=e=>{
    const action=e.target.closest('[data-act]')?.dataset.act;
    if (action==='close') ctx.dialog.close();
    if (action==='remove') e.target.closest('[data-row]').remove();
  };
  let busy=false;
  main.onchange=async e=>{
    if (e.target.name==='cutoff') {
      if (!e.target.value) e.target.value=today();
      if (DLProgress.dayNum(e.target.value)==null) {e.target.value=ctx.cutoff;message(main,'請輸入有效的基準日');return;}
      message(main,'');
      ctx.cutoff=e.target.value;main.querySelector('[data-cutoff]').textContent=ctx.cutoff;main.querySelector('[data-stats]').innerHTML=statsHTML(ctx);return;
    }
    const file=e.target.files?.[0];
    if (!file || busy) return;
    busy=true;
    try {
      const data=await importSheet(file);
      if (!ctx.active()) return;
      await store.saveBoq({...data,project:ctx.project,info:ctx.boq?.info||ctx.defaults()});await ctx.refresh();
    } catch (err) {message(main,err.message);}
    finally {e.target.value='';busy=false;}
  };
  main.onclick=async e=>{
    const b=e.target.closest('button');
    if (!b || busy) return;
    busy=true;
    try {
      const action=b.dataset.act;
      if (action==='excel' || action==='template') message(main,'');
      if (action==='import') main.querySelector('[data-file]').click();
      if (action==='template' && await writeBook([['標單',[headers,['001','場地整備','式',1,10000,10000,'A001']],[14,30,10,14,14,16,18]]],'施工標單匯入範本.xlsx')==='hint') message(main,'若無法儲存範本，請在 Safari／Chrome 開啟後再下載一次。');
      if (action==='manual') manual(ctx);
      if (action==='info') projectEditor(ctx);
      if (action==='plan') planEditor(ctx);
      if (action==='new') await openLog(ctx);
      if (b.dataset.draftKey) {
        const candidate=draftList(ctx).find(d=>d.key===b.dataset.draftKey);
        if (candidate) {
          const id=candidate.record.base.id, existing=id && (await store.load()).logs.some(l=>l.id===id);
          await openLog(ctx,existing?await store.getLog(id):{date:candidate.record.data.date},candidate);
        }
      }
      if (action==='preview') await preview(ctx);
      if (action==='excel' && await exportExcel(ctx)==='hint') message(main,'若無法儲存 Excel，請在 Safari／Chrome 開啟後再匯出一次。');
      if (b.dataset.edit) {
        const full=await store.getLog(b.dataset.edit);
        if (ctx.active()) await openLog(ctx,full);
      }
      if (b.dataset.delete) {
        const log=ctx.logs.find(l=>l.id===b.dataset.delete);
        const choice=await choose(ctx,'刪除這一天的日誌？',`${log.date}　完成 ${Object.keys(log.items).length} 項　${log.hasSign?'已簽名':'未簽名'}`,
          [['keep','保留'],['delete','刪除這一天的日誌']],{x:e.clientX,y:e.clientY});
        if (choice==='delete' && ctx.active()) {
          const latest=await store.getLog(log.id);
          if (latest.version!==log.version) {
            await ctx.refresh();throw Error(`這一天已由 v${log.version} 更新為 v${latest.version}，請重新確認。`);
          }
          await store.changeExisting(ctx.project,latest.version,latest.id,null);await ctx.refresh();
        }
      }
    } catch (err) {
      if (ctx.active() && (b.dataset.edit||b.dataset.delete||b.dataset.draftKey)) await ctx.refresh();
      if (ctx.active()) message(ctx.dialog.open?ctx.dialog:main,err.message);
    }
    finally {busy=false;}
  };
  ctx.refresh().then(async()=>{
    if (!ctx.active()) return;
    const saved=sessionStorage.getItem(resumeKey(ctx));
    if (saved) {
      sessionStorage.removeItem(resumeKey(ctx));
      const address=JSON.parse(saved);
      const candidate=draftList(ctx).find(d=>d.key===address.key);
      const exists=ctx.logs.some(l=>l.id===address.id);
      if (candidate) await openLog(ctx,exists?await store.getLog(address.id):{date:address.date},candidate);
    }
  }).catch(err=>message(main,err.message));
}
registerPage('daily-log',{render:()=>`<div class="site-diary" data-daily-log><style>
  #content [data-daily-log] :is(input, select, button, textarea) { font-size:16px !important; }
  [data-daily-log] :is(input:not([type=checkbox]), select) { min-height:44px; min-width:44px; }
  [data-daily-log] label:has(> input[type=checkbox]) { min-width:44px; }
  </style><main>${msgBox}<p class="sk-empty">載入中…</p></main><dialog class="sk-dialog pj-dialog"></dialog></div>`,mount});
})();
