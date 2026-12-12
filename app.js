/* รีโมตเปิด/ปิด GitHub Codespace — ทำงานในเบราว์เซอร์ล้วน ไม่มีเซิร์ฟเวอร์ */
(function () {
  'use strict';

  var API = 'https://api.github.com';
  var TOKEN_KEY = 'csr_token';
  var NAME_KEY = 'csr_name';
  var NAME_RE = /^[A-Za-z0-9-]{1,100}$/;
  var TOKEN_RE = /^[A-Za-z0-9_]{20,255}$/;
  var DOMAIN_RE = /^(?:[a-z0-9-]+\.)*github\.dev$/i;
  var POLL_MS = 5000;
  var POLL_MAX_MS = 5 * 60 * 1000;

  var STATES = {
    Available: { label: 'เปิดอยู่', tone: 'on' },
    Shutdown: { label: 'ปิดอยู่', tone: 'off' },
    Starting: { label: 'กำลังเปิด', tone: 'busy' },
    ShuttingDown: { label: 'กำลังปิด', tone: 'busy' }
  };
  // สถานะที่ยังเปลี่ยนต่อได้เอง ต้อง poll ต่อ
  var TRANSIENT = ['Starting', 'ShuttingDown', 'Queued', 'Provisioning', 'Awaiting',
    'Rebuilding', 'Exporting', 'Updating', 'Created', 'Moved', 'Unknown'];
  var BAD = ['Failed', 'Deleted', 'Archived', 'Unavailable'];

  function stateInfo(state) {
    if (STATES[state]) return STATES[state];
    var s = typeof state === 'string' && state ? state : 'ไม่ทราบสถานะ';
    var tone = TRANSIENT.indexOf(state) >= 0 ? 'busy' : (BAD.indexOf(state) >= 0 ? 'bad' : 'unknown');
    return { label: s, tone: tone };
  }

  function isTransient(state) { return TRANSIENT.indexOf(state) >= 0; }

  function isValidName(name) { return typeof name === 'string' && NAME_RE.test(name); }

  function isValidToken(token) { return typeof token === 'string' && TOKEN_RE.test(token); }

  // จอ VNC เปิดผ่านแผงควบคุม (พอร์ต 8080) ที่ /vnc/ — พอร์ต 6080 ต้องเป็น private เสมอ
  var VNC_PATH = 'vnc/vnc.html?autoconnect=true&resize=scale&reconnect=true&path=vnc/websockify';

  // สร้าง URL พอร์ตที่ forward ออกมา เช่น https://{name}-8080.app.github.dev/ (ต่อท้ายด้วย path ได้)
  function portUrl(cs, port, path) {
    if (!cs || !isValidName(cs.name)) return null;
    var domain = cs.github_codespaces_port_forwarding_domain;
    if (typeof domain !== 'string' || !DOMAIN_RE.test(domain)) domain = 'app.github.dev';
    return 'https://' + cs.name + '-' + port + '.' + domain.toLowerCase() + '/' + (path || '');
  }

  function editorUrl(cs) {
    if (!cs || !isValidName(cs.name)) return null;
    return 'https://' + cs.name + '.github.dev/';
  }

  function ApiError(status, kind) {
    this.status = status;
    this.kind = kind; // 'http' | 'network'
  }

  function errorMessage(err) {
    if (!err || err.kind === 'network') return 'เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่';
    if (err.status === 401) return 'token หมดอายุหรือผิด กดเฟืองเพื่อใส่ token ใหม่';
    if (err.status === 403 || err.status === 404) return 'token ไม่มีสิทธิ์ Codespaces หรือไม่ได้เลือก repo';
    return 'GitHub ตอบกลับผิดปกติ (HTTP ' + err.status + ')';
  }

  // แปลงช่วงเวลาเป็นข้อความคร่าว ๆ เช่น "3 ชั่วโมง"
  function roughDuration(ms) {
    if (!(ms >= 0)) return null;
    var min = Math.floor(ms / 60000);
    if (min < 1) return 'ไม่ถึง 1 นาที';
    if (min < 60) return min + ' นาที';
    var hr = Math.floor(min / 60);
    if (hr < 24) return hr + ' ชั่วโมง' + (min % 60 >= 1 && hr < 6 ? ' ' + (min % 60) + ' นาที' : '');
    var day = Math.floor(hr / 24);
    return day + ' วัน' + (day < 3 && hr % 24 ? ' ' + (hr % 24) + ' ชั่วโมง' : '');
  }

  function sinceText(cs, now) {
    if (!cs || !cs.last_used_at) return '';
    var t = Date.parse(cs.last_used_at);
    if (isNaN(t)) return '';
    var d = roughDuration(Math.max(0, now - t));
    if (cs.state === 'Shutdown') return 'ปิดไปแล้วประมาณ ' + d;
    if (cs.state === 'Available') return 'ใช้งานล่าสุดเมื่อประมาณ ' + d + ' ที่แล้ว';
    return '';
  }

  function formatDate(iso) {
    var t = Date.parse(iso);
    if (isNaN(t)) return '-';
    try {
      return new Date(t).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
    } catch (e) {
      return new Date(t).toLocaleString();
    }
  }

  function apiRequest(path, token, method, fetchImpl) {
    var f = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    var opts = {
      method: method || 'GET',
      headers: {
        'Authorization': 'Bearer ' + token,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      },
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer'
    };
    return Promise.resolve()
      .then(function () { return f(API + path, opts); })
      .catch(function () { throw new ApiError(0, 'network'); })
      .then(function (res) {
        if (!res.ok) throw new ApiError(res.status, 'http');
        if (res.status === 204) return null;
        return res.text().then(function (txt) {
          if (!txt) return null;
          try { return JSON.parse(txt); } catch (e) { return null; }
        });
      });
  }

  function listCodespaces(token, f) {
    return apiRequest('/user/codespaces?per_page=100', token, 'GET', f).then(function (data) {
      var list = data && Array.isArray(data.codespaces) ? data.codespaces : [];
      return list.filter(function (cs) { return cs && isValidName(cs.name); });
    });
  }

  function getCodespace(name, token, f) {
    if (!isValidName(name)) return Promise.reject(new ApiError(400, 'http'));
    return apiRequest('/user/codespaces/' + encodeURIComponent(name), token, 'GET', f);
  }

  function powerCodespace(name, action, token, f) {
    if (!isValidName(name) || (action !== 'start' && action !== 'stop')) {
      return Promise.reject(new ApiError(400, 'http'));
    }
    return apiRequest('/user/codespaces/' + encodeURIComponent(name) + '/' + action, token, 'POST', f);
  }

  // ตัดสินว่าหยุด poll ได้หรือยัง
  function pollDone(state, target, elapsed) {
    if (state === target) return true;
    if (BAD.indexOf(state) >= 0) return true;
    // หลังสั่งใหม่ ๆ สถานะเดิมอาจยังค้างอยู่ จึงรอให้เกิน 30 วิก่อนยอมรับสถานะนิ่งอื่น
    return !isTransient(state) && elapsed > 30000;
  }

  var Core = {
    stateInfo: stateInfo, isTransient: isTransient, isValidName: isValidName,
    isValidToken: isValidToken, portUrl: portUrl, editorUrl: editorUrl,
    errorMessage: errorMessage, roughDuration: roughDuration, sinceText: sinceText,
    apiRequest: apiRequest, listCodespaces: listCodespaces, getCodespace: getCodespace,
    powerCodespace: powerCodespace, pollDone: pollDone, ApiError: ApiError
  };

  if (typeof module === 'object' && module.exports) module.exports = Core;
  if (typeof document === 'undefined') return;

  // ---------------- ส่วน UI ----------------

  function $(id) { return document.getElementById(id); }

  var el = {
    settings: $('btn-settings'), setup: $('view-setup'), main: $('view-main'),
    tokenInput: $('token-input'), save: $('btn-save'), back: $('btn-back'),
    forget: $('btn-forget'), setupMsg: $('setup-msg'),
    pickerWrap: $('picker-wrap'), picker: $('picker'), card: $('card'),
    lamp: $('lamp'), stateLabel: $('state-label'), since: $('since'),
    csName: $('cs-name'), csMachine: $('cs-machine'), csLast: $('cs-last'),
    msg: $('msg'), start: $('btn-start'), stop: $('btn-stop'), refresh: $('btn-refresh'),
    panel: $('link-panel'), vnc: $('link-vnc'), editor: $('link-editor')
  };

  var app = { list: [], current: null, busy: false, pollId: 0 };

  function storageGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function storageSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ไม่มีที่เก็บ */ } }
  function storageDel(k) { try { localStorage.removeItem(k); } catch (e) { /* ไม่มีที่เก็บ */ } }

  function token() { return storageGet(TOKEN_KEY) || ''; }

  function say(node, text, kind) {
    node.textContent = text || '';
    if (kind) node.setAttribute('data-kind', kind); else node.removeAttribute('data-kind');
  }

  function showSetup() {
    app.pollId++;
    el.main.hidden = true;
    el.setup.hidden = false;
    el.settings.hidden = true;
    el.back.hidden = !token();
    el.tokenInput.value = '';
    say(el.setupMsg, token() ? 'มี token บันทึกไว้แล้ว ใส่ใหม่เพื่อแทนที่' : '');
  }

  function showMain() {
    el.setup.hidden = true;
    el.main.hidden = false;
    el.settings.hidden = false;
    loadList();
  }

  function setLink(a, url) {
    if (url) {
      a.href = url;
      a.removeAttribute('aria-disabled');
      a.removeAttribute('tabindex');
    } else {
      a.removeAttribute('href');
      a.setAttribute('aria-disabled', 'true');
      a.setAttribute('tabindex', '-1');
    }
  }

  function render() {
    var cs = app.current;
    el.card.hidden = !cs;
    if (!cs) {
      el.start.disabled = el.stop.disabled = true;
      setLink(el.panel, null); setLink(el.vnc, null); setLink(el.editor, null);
      return;
    }
    var info = stateInfo(cs.state);
    el.lamp.setAttribute('data-tone', info.tone);
    el.stateLabel.textContent = info.label;
    el.since.textContent = sinceText(cs, Date.now());
    el.csName.textContent = cs.display_name || cs.name;
    el.csMachine.textContent = (cs.machine && cs.machine.display_name) || '-';
    el.csLast.textContent = cs.last_used_at ? formatDate(cs.last_used_at) : '-';

    var on = cs.state === 'Available';
    el.start.disabled = app.busy || cs.state !== 'Shutdown';
    el.stop.disabled = app.busy || !on;
    el.refresh.disabled = app.busy;
    el.picker.disabled = app.busy;
    setLink(el.panel, on ? portUrl(cs, 8080) : null);
    setLink(el.vnc, on ? portUrl(cs, 8080, VNC_PATH) : null);
    setLink(el.editor, on ? editorUrl(cs) : null);
  }

  function fillPicker() {
    while (el.picker.firstChild) el.picker.removeChild(el.picker.firstChild);
    app.list.forEach(function (cs) {
      var o = document.createElement('option');
      o.value = cs.name;
      o.textContent = (cs.display_name || cs.name) + ' (' + stateInfo(cs.state).label + ')';
      el.picker.appendChild(o);
    });
    el.pickerWrap.hidden = app.list.length < 2;
    if (app.current) el.picker.value = app.current.name;
  }

  function handleError(err) {
    say(el.msg, errorMessage(err), 'error');
    if (err && err.status === 401) { app.current = null; render(); }
  }

  function loadList() {
    var t = token();
    if (!t) { showSetup(); return; }
    say(el.msg, 'กำลังโหลด...');
    el.refresh.disabled = true;
    listCodespaces(t).then(function (list) {
      app.list = list;
      if (!list.length) {
        app.current = null;
        fillPicker();
        render();
        say(el.msg, 'ยังไม่มี Codespace ในบัญชีนี้ สร้างจากหน้า repo บน GitHub ก่อน');
        return;
      }
      var saved = storageGet(NAME_KEY);
      app.current = list.filter(function (cs) { return cs.name === saved; })[0] || list[0];
      if (list.length === 1) storageSet(NAME_KEY, app.current.name);
      fillPicker();
      render();
      say(el.msg, '');
      if (isTransient(app.current.state)) startPolling(null);
    }).catch(handleError).then(function () { el.refresh.disabled = app.busy; });
  }

  function refreshCurrent() {
    if (!app.current) { loadList(); return Promise.resolve(); }
    return getCodespace(app.current.name, token()).then(function (cs) {
      if (cs && isValidName(cs.name)) app.current = cs;
      render();
      return cs;
    });
  }

  // poll ทุก 5 วิ สูงสุด 5 นาที จนสถานะนิ่ง
  function startPolling(target) {
    var id = ++app.pollId;
    var began = Date.now();
    app.busy = true;
    render();
    function tick() {
      if (id !== app.pollId) return;
      var elapsed = Date.now() - began;
      refreshCurrent().then(function (cs) {
        if (id !== app.pollId) return;
        var state = cs && cs.state;
        var done = target ? pollDone(state, target, elapsed) : !isTransient(state);
        if (done) {
          app.busy = false;
          render();
          say(el.msg, 'สถานะตอนนี้: ' + stateInfo(state).label, state === 'Available' || state === 'Shutdown' ? 'ok' : null);
          return;
        }
        if (elapsed >= POLL_MAX_MS) {
          app.busy = false;
          render();
          say(el.msg, 'รอเกิน 5 นาทีแล้ว สถานะยังไม่นิ่ง กดรีเฟรชเพื่อดูอีกครั้ง', 'error');
          return;
        }
        var sec = Math.round(elapsed / 1000);
        say(el.msg, 'กำลังรอสถานะ... ' + Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'));
        setTimeout(tick, POLL_MS);
      }).catch(function (err) {
        if (id !== app.pollId) return;
        app.busy = false;
        render();
        handleError(err);
      });
    }
    setTimeout(tick, target ? POLL_MS : 0);
  }

  function power(action) {
    var cs = app.current;
    if (!cs || app.busy || !isValidName(cs.name)) return;
    if (action === 'stop' && !window.confirm('ปิดเครื่อง "' + (cs.display_name || cs.name) + '" ใช่ไหม? งานที่ยังไม่บันทึกในเครื่องอาจหาย')) return;
    app.busy = true;
    render();
    say(el.msg, action === 'start' ? 'กำลังสั่งเปิดเครื่อง...' : 'กำลังสั่งปิดเครื่อง...');
    powerCodespace(cs.name, action, token()).then(function (res) {
      if (res && res.name === cs.name && res.state) app.current = res;
      startPolling(action === 'start' ? 'Available' : 'Shutdown');
    }).catch(function (err) {
      app.busy = false;
      render();
      handleError(err);
    });
  }

  el.save.addEventListener('click', function () {
    var v = el.tokenInput.value.trim();
    if (!isValidToken(v)) {
      say(el.setupMsg, 'รูปแบบ token ไม่ถูกต้อง ควรขึ้นต้นด้วย github_pat_', 'error');
      return;
    }
    storageSet(TOKEN_KEY, v);
    el.tokenInput.value = '';
    showMain();
  });
  el.tokenInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') el.save.click(); });
  el.forget.addEventListener('click', function () {
    storageDel(TOKEN_KEY);
    storageDel(NAME_KEY);
    app.list = []; app.current = null; app.busy = false; app.pollId++;
    el.tokenInput.value = '';
    el.back.hidden = true;
    say(el.setupMsg, 'ลบ token ออกจากเครื่องนี้แล้ว', 'ok');
  });
  el.back.addEventListener('click', showMain);
  el.settings.addEventListener('click', showSetup);
  el.refresh.addEventListener('click', function () { if (!app.busy) loadList(); });
  el.start.addEventListener('click', function () { power('start'); });
  el.stop.addEventListener('click', function () { power('stop'); });
  el.picker.addEventListener('change', function () {
    var name = el.picker.value;
    var cs = app.list.filter(function (c) { return c.name === name; })[0];
    if (!cs) return;
    app.current = cs;
    storageSet(NAME_KEY, cs.name);
    say(el.msg, '');
    render();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && !el.main.hidden && !app.busy && token()) loadList();
  });

  if (token()) showMain(); else showSetup();
})();
