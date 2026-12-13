/* ============================================================
   SMS Panel v3 for Neterbit NWR-940X — paste into the modem panel's
   browser Console (F12 -> Console) while logged in at 192.168.1.1,
   or use the v3 bookmarklet ON THE MODEM TAB.
   v3 changes: requests go through the panel page's own jQuery
   (same transport the panel itself uses), all requests are
   serialized with gaps, a failed send is retried once after 5 s,
   one bad number no longer stops the whole queue, and the panel
   warns if it is run on the wrong page.
   After every verified send, the sent copy is deleted from the
   modem automatically, so the 20-slot storage never fills up.
   ============================================================ */
(() => {
  const old = document.getElementById('debSmsPanel');
  if (old) old.remove();

  const GSM = new Set([..."@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"]);
  const hex16 = t => [...t].map(c => c.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()).join('');
  const encType = t => [...t].every(c => GSM.has(c)) ? 'GSM7_default' : 'UNICODE';
  const pad = n => String(n).padStart(2, '0');
  const smsTime = () => { const d = new Date(); return [String(d.getFullYear()).slice(2), pad(d.getMonth() + 1), pad(d.getDate()), pad(d.getHours()), pad(d.getMinutes()), pad(d.getSeconds())].join(';') + ';+3.5'; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const norm = raw => { let n = raw.replace(/[\s-]/g, ''); if (n.startsWith('+98')) n = '0' + n.slice(3); else if (n.startsWith('98') && n.length === 12) n = '0' + n.slice(2); return n; };

  // ---- transport: the page's own jQuery when available, else raw XHR ----
  const jq = window.jQuery || window.$;
  function rawPost(params) {
    return new Promise((resolve, reject) => {
      if (jq && jq.ajax) {
        jq.ajax({ type: 'POST', url: '/reqproc/proc_post', data: params, dataType: 'text',
          success: t => resolve(t), error: x => reject(new Error('net')) });
      } else {
        const x = new XMLHttpRequest();
        x.open('POST', '/reqproc/proc_post', true);
        x.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');
        x.onload = () => resolve(x.responseText);
        x.onerror = () => reject(new Error('net'));
        x.send(new URLSearchParams(params).toString());
      }
    });
  }
  function rawGet(qs) {
    return new Promise((resolve, reject) => {
      if (jq && jq.ajax) {
        jq.ajax({ type: 'GET', url: '/reqproc/proc_get?' + qs, dataType: 'text',
          success: t => resolve(t), error: x => reject(new Error('net')) });
      } else {
        const x = new XMLHttpRequest();
        x.open('GET', '/reqproc/proc_get?' + qs, true);
        x.onload = () => resolve(x.responseText);
        x.onerror = () => reject(new Error('net'));
        x.send();
      }
    });
  }
  // serialize every request with a small gap — the modem's web server is tiny
  let chain = Promise.resolve();
  function queued(fn) {
    const run = chain.then(() => sleep(350)).then(fn);
    chain = run.then(() => {}, () => {});
    return run;
  }
  const post = p => queued(() => rawPost(p));
  const get = q => queued(() => rawGet(q));

  // ---- SMS storage helpers (API verified on the device 2026-11-22) ----
  function entriesOf(json) {
    if (Array.isArray(json)) return json;
    if (json && typeof json === 'object') {
      for (const k of Object.keys(json)) {
        const v = json[k];
        if (Array.isArray(v) && (!v.length || (v[0] && typeof v[0] === 'object' && 'id' in v[0]))) return v;
      }
    }
    return [];
  }
  async function listStore(store) {
    try {
      const txt = await get('cmd=sms_data_total&page=0&data_per_page=500&mem_store=' + store + '&tags=10&order_by=order+by+id+desc&_=' + Date.now());
      return entriesOf(JSON.parse(txt));
    } catch (e) { return []; }
  }
  const maxId = list => list.reduce((m, e) => Math.max(m, parseInt(e.id, 10) || 0), 0);
  async function snapshotMaxIds() {
    const dev = await listStore(1), sim = await listStore(0);
    return { 1: maxId(dev), 0: maxId(sim) };
  }
  async function newSentEntries(before) {
    const out = [];
    for (const store of [1, 0]) {
      const list = await listStore(store);
      for (const e of list) {
        const id = parseInt(e.id, 10) || 0;
        const tag = parseInt(e.tag, 10);
        if (id > (before[store] || 0) && (tag === 2 || tag === 3)) out.push({ id, tag });
      }
    }
    return out;
  }
  async function deleteIds(ids) {
    if (!ids.length) return;
    await post({ goformId: 'DELETE_SMS', msg_id: ids.join(';') + ';', notCallback: 'true' });
    for (let i = 0; i < 10; i++) {
      await sleep(1000);
      try {
        const r = await get('cmd=sms_cmd_status_info&sms_cmd=6&_=' + Date.now());
        if (/"sms_cmd_status_result"\s*:\s*"?3"?/.test(r)) return;
        if (/"sms_cmd_status_result"\s*:\s*"?2"?/.test(r)) return;
      } catch (e) {}
    }
  }
  async function capacityText() {
    try {
      const j = JSON.parse(await get('cmd=sms_capacity_info&_=' + Date.now()));
      const used = (parseInt(j.sms_nv_rev_total, 10) || 0) + (parseInt(j.sms_nv_send_total, 10) || 0) + (parseInt(j.sms_nv_draftbox_total, 10) || 0);
      return 'حافظه‌ی مودم: ' + used + ' از ' + (j.sms_nv_total || '?') + ' پر';
    } catch (e) { return ''; }
  }
  async function sendSms(n, msg) {
    const params = { goformId: 'SEND_SMS', notCallback: 'true', Number: n, sms_time: smsTime(), MessageBody: hex16(msg), ID: '-1', encode_type: encType(msg) };
    try { return await post(params); }
    catch (e) { await sleep(5000); return await post(params); } // one retry; throws if it fails again
  }

  const doneKey = 'debSmsDone';
  const getDone = () => { try { return new Set(JSON.parse(localStorage.getItem(doneKey) || '[]')); } catch (e) { return new Set(); } };
  const saveDone = s => { try { localStorage.setItem(doneKey, JSON.stringify([...s])); } catch (e) {} };

  const onModem = location.hostname.includes('192.168.1.1');
  const box = document.createElement('div');
  box.id = 'debSmsPanel';
  box.dir = 'rtl';
  box.style.cssText = 'position:fixed;top:10px;left:10px;z-index:999999;width:350px;background:#fff;color:#222;border:2px solid #2b7bbb;border-radius:10px;padding:12px;font-family:tahoma,sans-serif;font-size:13px;box-shadow:0 4px 24px rgba(0,0,0,.35)';
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center">
      <b style="font-size:14px">📩 پنل ارسال پیامک (۳.۱)</b>
      <button id="dspHide" style="cursor:pointer">ــ</button>
    </div>
    ${onModem ? '' : '<div style="background:#c0392b;color:#fff;border-radius:6px;padding:7px;margin-top:8px">⚠️ این پنل روی صفحه‌ی مودم اجرا نشده! برو به تب 192.168.1.1 و اونجا اجراش کن.</div>'}
    <div id="dspBody">
      <div style="margin-top:8px">شماره‌ها (هر خط یکی):</div>
      <textarea id="dspNums" rows="5" dir="ltr" style="width:100%;box-sizing:border-box" placeholder="09123456789"></textarea>
      <div style="margin-top:6px">متن پیام:</div>
      <textarea id="dspMsg" rows="3" style="width:100%;box-sizing:border-box"></textarea>
      <div style="margin-top:6px">فاصله بین پیام‌ها (ثانیه):
        <input id="dspDelay" type="number" value="60" min="30" style="width:60px">
      </div>
      <div style="margin-top:8px;display:flex;gap:6px">
        <button id="dspStart" style="flex:1;cursor:pointer;background:#2b7bbb;color:#fff;border:0;border-radius:6px;padding:7px">▶ شروع ارسال</button>
        <button id="dspStop" style="cursor:pointer;background:#c0392b;color:#fff;border:0;border-radius:6px;padding:7px" disabled>■ توقف</button>
      </div>
      <div id="dspStat" style="margin-top:8px;color:#555"></div>
      <div id="dspLog" dir="ltr" style="margin-top:6px;max-height:150px;overflow:auto;background:#f6f6f6;border:1px solid #ddd;border-radius:6px;padding:6px;font-size:12px;white-space:pre-wrap"></div>
      <button id="dspReset" style="margin-top:6px;cursor:pointer;font-size:11px">پاک کردن حافظه‌ی «ارسال‌شده‌ها»</button>
    </div>`;
  document.body.appendChild(box);

  const $ = id => box.querySelector('#' + id);
  const log = t => { $('dspLog').textContent += t + '\n'; $('dspLog').scrollTop = 1e6; };
  let stopFlag = false;

  $('dspHide').onclick = () => { const b = $('dspBody'); b.style.display = b.style.display === 'none' ? 'block' : 'none'; };
  $('dspReset').onclick = () => { localStorage.removeItem(doneKey); log('حافظه پاک شد.'); };
  $('dspStop').onclick = () => { stopFlag = true; log('توقف توسط شما...'); };

  $('dspStart').onclick = async () => {
    stopFlag = false;
    const nums = [...new Set($('dspNums').value.split(/[\s,;،]+/).map(norm).filter(n => /^09\d{9}$/.test(n)))];
    const msg = $('dspMsg').value.replace(/\n+$/, '');
    const delay = Math.max(30, parseInt($('dspDelay').value || '60', 10));
    if (!nums.length) { alert('هیچ شماره‌ی درستی نیست'); return; }
    if (!msg) { alert('متن پیام خالیه'); return; }
    const done = getDone();
    const todo = nums.filter(n => !done.has(n)).slice(0, 100);
    $('dspStat').textContent = 'شماره‌ها: ' + nums.length + ' | قبلاً ارسال‌شده: ' + (nums.length - todo.length) + ' | در صف: ' + todo.length;
    const cap = await capacityText();
    log(cap || '⚠️ خواندن حافظه ناموفق بود — اتصال به مودم مشکل دارد');
    if (!todo.length) { log('همه قبلاً ارسال شدن.'); return; }
    $('dspStart').disabled = true; $('dspStop').disabled = false;
    let netFails = 0;
    for (let i = 0; i < todo.length; i++) {
      if (stopFlag) { log('متوقف شد.'); break; }
      const n = todo[i];
      try {
        const before = await snapshotMaxIds();
        await sendSms(n, msg);
        let found = [];
        for (let t = 0; t < 8 && !found.length; t++) { await sleep(2000); found = await newSentEntries(before); }
        let result;
        if (!found.length) result = 'نامشخص — رسیدن پیام را دستی چک کن';
        else if (found.some(e => e.tag === 2)) result = 'OK ✅';
        else result = 'FAIL ❌';
        if (found.length) { try { await deleteIds(found.map(e => e.id)); } catch (e) {} }
        log((i + 1) + '/' + todo.length + '  ' + n + '  ->  ' + result + (found.length ? '  (حافظه پاک شد)' : ''));
        netFails = 0;
        if (result.startsWith('OK')) { done.add(n); saveDone(done); }
      } catch (e) {
        netFails++;
        log(n + '  ->  خطای شبکه (دو بار تلاش شد)');
        const probe = await capacityText();
        log(probe ? 'تست اتصال: مودم پاسخ می‌دهد' : 'تست اتصال: مودم پاسخ نمی‌دهد — وای‌فای مودم یا ورود را چک کن');
        if (netFails >= 3) { log('سه خطای شبکه‌ی پشت سر هم — ارسال متوقف شد.'); break; }
      }
      if (i < todo.length - 1 && !stopFlag) {
        for (let s = 0; s < delay && !stopFlag; s++) await sleep(1000);
      }
    }
    $('dspStart').disabled = false; $('dspStop').disabled = true;
    const cap2 = await capacityText(); if (cap2) log(cap2);
    log('پایان این نوبت.');
  };

  log('پنل آماده است. صفحه: ' + location.hostname + (jq ? ' | jQuery موجود' : ' | بدون jQuery'));
  capacityText().then(c => log(c ? ('✅ به مودم وصلم — ' + c) : '❌ از این صفحه به مودم دسترسی نیست — پنل باید روی تب پنل مودم (192.168.1.1) اجرا شود'));
  console.log('SMS panel v3.1 ready.');
})();
