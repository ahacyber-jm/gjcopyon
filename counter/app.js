/* =========================================================
   카피온 카운터 보드 (/counter/) — 독립 페이지
   월별 검침 카운터 · 자동 수집(SNMP) 현황 · 대조표 · 수집 토큰 관리
   Cloudflare Workers + D1 · 바닐라 JS · 외부 라이브러리 없음
   ========================================================= */
(function () {
  'use strict';

  var API_BASE = 'https://copyon-portal-api.ahacyber.workers.dev';
  var PAGE_SCOPE = 'counter';
  var TOKEN_KEY = 'copyon_portal_token';          /* 통합 포털과 함께 쓰는 토큰 (통합 비밀번호로 로그인했을 때) */
  var SCOPE_TOKEN_KEY = 'copyon_counter_token';   /* 카운터 보드 전용 비밀번호로 로그인했을 때 */
  var token = '';
  var tokenStore = '';   /* 현재 토큰이 저장된 localStorage 키 */

  function readStoredToken() {
    var own = '', shared = '';
    try {
      own = localStorage.getItem(SCOPE_TOKEN_KEY) || '';
      shared = localStorage.getItem(TOKEN_KEY) || '';
    } catch (e) { /* ignore */ }
    if (own) return { token: own, key: SCOPE_TOKEN_KEY };
    if (shared) return { token: shared, key: TOKEN_KEY };
    return { token: '', key: '' };
  }
  function storeToken(tk, shared) {
    token = tk;
    try {
      if (shared) {
        localStorage.setItem(TOKEN_KEY, tk);
        try { localStorage.removeItem(SCOPE_TOKEN_KEY); } catch (e2) { /* ignore */ }
        tokenStore = TOKEN_KEY;
      } else {
        localStorage.setItem(SCOPE_TOKEN_KEY, tk);
        tokenStore = SCOPE_TOKEN_KEY;
      }
    } catch (e) {
      tokenStore = shared ? TOKEN_KEY : SCOPE_TOKEN_KEY;
    }
  }
  function forgetToken() {
    var key = tokenStore;
    token = '';
    tokenStore = '';
    try { if (key) localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  /* ---------------- 기본 상수 ---------------- */
  var MODELS = {
    'c5550i': { label: 'C5550i', full: 'iR ADV C5550i' },
    'c5560i': { label: 'C5560i', full: 'iR ADV C5560i' },
    'dx-c5750i': { label: 'DX C5750i', full: 'iR ADV DX C5750i' },
    'dx-c5760i': { label: 'DX C5760i', full: 'iR ADV DX C5760i' }
  };

  /* 요금제: 포함 매수. 기본료는 거래처의 base_fee(기종×요금제 표 기준) */
  var PLANS = {
    basic: { name: '기본', bw: 3000, color: 300 },
    popular: { name: '인기', bw: 5000, color: 500 },
    biz: { name: '비즈니스', bw: 7000, color: 1000 }
  };
  var OVER_BW = 10;      /* 흑백 장당 10원 (기본값) */
  var OVER_COLOR = 100;  /* 컬러 장당 100원 (기본값) */
  var TODAY = new Date();

  /* ---------------- 상태 ---------------- */
  var state = {
    month: null,
    status: 'all',
    model: 'all',
    q: '',
    page: 1,
    perPage: 8,
    drawerId: null,
    clients: [],
    clientsById: {},
    counters: {},
    months: [],
    meter: { supported: false, devices: [], logs: [], logs30: [], logs30Loaded: false, logs30Total: 0, now: '', month: '', loadedAt: '' },
    meterIssued: null
  };

  /* ---------------- 유틸 ---------------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function num(n) {
    if (n === null || n === undefined || isNaN(n)) return '–';
    return Number(n).toLocaleString('ko-KR');
  }
  function won(n) { return num(n) + '원'; }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function kstMonth() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1);
  }
  function monthLabel(m) {
    if (!m) return '';
    var p = m.split('-');
    return p[0] + '년 ' + Number(p[1]) + '월';
  }
  function monthClosed(m) { return !!m && m < kstMonth(); }
  function prevMonth(m) {
    var i = state.months.indexOf(m);
    return i > 0 ? state.months[i - 1] : null;
  }
  function daysUntil(dateStr) {
    var d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d.getTime())) return null;
    var a = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate());
    return Math.round((d - a) / 86400000);
  }
  function daysLabel(n) {
    if (n === null) return '';
    if (n < 0) return '만료 ' + Math.abs(n) + '일 지남';
    if (n === 0) return '오늘 만료';
    return 'D-' + n;
  }
  function debounce(fn, ms) {
    var t;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }
  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    el.classList.add('is-on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () {
      el.classList.remove('is-on');
      setTimeout(function () { el.hidden = true; }, 220);
    }, 2600);
  }
  function flashSave(text) {
    var el = $('#saveState');
    if (!el) return;
    el.textContent = text;
    el.classList.add('is-on');
    clearTimeout(flashSave._t);
    flashSave._t = setTimeout(function () { el.classList.remove('is-on'); }, 2200);
  }
  function copyText(text, okMsg) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast(okMsg || '복사했습니다.'); }
      catch (e) { toast('복사가 막혔습니다. 문구를 직접 선택해 주세요.'); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast(okMsg || '복사했습니다.');
      }).catch(fallback);
    } else {
      fallback();
    }
  }

  /* =========================================================
     서버 통신 · 로그인 / 게이트
     ========================================================= */
  function handleUnauthorized() {
    forgetToken();
    try { closeModal(); } catch (e) { /* ignore */ }
    try { closeDrawer(); } catch (e) { /* ignore */ }
    showGate('로그인이 만료되었습니다. 다시 로그인해 주세요.');
  }

  function parseApiResponse(res, path) {
    var ct = res.headers.get('content-type') || '';
    var p = ct.indexOf('json') >= 0
      ? res.json().catch(function () { return {}; })
      : res.text().then(function (t) { return { ok: res.ok, raw: t }; });
    return p.then(function (data) {
      if (!res.ok || data.ok === false) {
        if (res.status === 401 && path !== '/api/login') handleUnauthorized();
        var err = new Error((data && data.error) || ('요청에 실패했습니다 (' + res.status + ')'));
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    });
  }

  function api(method, path, opts) {
    opts = opts || {};
    var headers = {};
    if (opts.headers) Object.keys(opts.headers).forEach(function (k) { headers[k] = opts.headers[k]; });
    /* opts.anon = 로그인 전(토큰 없이) 호출 */
    if (token && !opts.anon) headers['Authorization'] = 'Bearer ' + token;
    var body;
    if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.json);
    } else if (opts.body !== undefined) {
      body = opts.body;
    }
    return fetch(API_BASE + path, { method: method, headers: headers, body: body })
      .then(function (res) { return parseApiResponse(res, path); })
      .catch(function (err) {
        if (!err || !err.status) {
          var e2 = new Error('서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.');
          e2.cause = err;
          throw e2;
        }
        throw err;
      });
  }

  /* 저장된 토큰이 이 페이지(scope=counter)에 유효한지 서버에 확인한다 (401/403 모두 여기서 구분) */
  function checkSession(tk) {
    return fetch(API_BASE + '/api/session?scope=' + PAGE_SCOPE, { headers: { 'Authorization': 'Bearer ' + tk } })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          return { ok: res.ok && !!(data && data.ok), status: res.status, data: data };
        });
      });
  }

  function showGate(msg) {
    $('#app').hidden = true;
    $('#gate').hidden = false;
    $('#gateErr').textContent = msg || '';
    $('#gatePw').value = '';
    var field = $('#gateField');
    field.classList.remove('is-bad');
    if (msg) field.classList.add('is-bad');
    $$('.gate-chip .gs').forEach(function (el) { el.textContent = '대기'; });
    setTimeout(function () { try { $('#gatePw').focus(); } catch (e) { /* ignore */ } }, 30);
  }

  function openApp(fromRestore) {
    $('#gate').hidden = true;
    $('#app').hidden = false;
    document.body.style.overflow = '';
    renderAll();
    window.scrollTo(0, 0);
    $$('.gate-chip .gs').forEach(function (el) { el.textContent = '연결됨'; });
    if (!fromRestore) toast('카운터 보드가 열렸습니다');
  }

  function setGateBusy(busy) {
    var btn = $('#gateForm button[type="submit"]');
    if (!btn) return;
    btn.disabled = !!busy;
    btn.textContent = busy ? '확인 중…' : '카운터 보드 열기';
  }

  function doLogin(pw) {
    var err = $('#gateErr');
    var form = $('#gateForm');
    if (!pw) {
      err.textContent = '비밀번호를 입력해 주세요.';
      $('#gateField').classList.add('is-bad');
      $('#gatePw').focus();
      return;
    }
    setGateBusy(true);
    api('POST', '/api/login', { json: { password: pw, scope: PAGE_SCOPE }, anon: true }).then(function (res) {
      storeToken(res.token, res.shared !== false);
      $('#gatePw').value = '';
      err.textContent = '';
      $('#gateField').classList.remove('is-bad');
      return loadAll().then(function () {
        openApp(false);
      });
    }).catch(function (e) {
      var msg = (e && e.message) || '로그인에 실패했습니다.';
      if (e && e.status === 401) msg = '비밀번호가 맞지 않습니다.';
      if (e && e.status === 403 && e.data && e.data.need_scope) msg = '비밀번호는 맞지만 이 페이지에는 통합 포털 비밀번호로는 들어갈 수 없습니다. 카운터 보드 전용 비밀번호를 넣어 주세요.';
      err.textContent = msg;
      $('#gateField').classList.add('is-bad');
      form.classList.remove('is-shake');
      void form.offsetWidth;
      form.classList.add('is-shake');
      $('#gatePw').focus();
    }).then(function () {
      setGateBusy(false);
    });
  }

  function loadAll() {
    return Promise.all([
      api('GET', '/api/clients'),
      api('GET', '/api/counters'),
      /* 자동 수집 API 가 아직 배포되지 않은 서버에서도 카운터 보드 전체는 정상 동작해야 한다 */
      api('GET', '/api/meter/status').catch(function () { return null; }),
      api('GET', '/api/meter/logs?days=30&limit=1000').catch(function () { return null; })
    ]).then(function (res) {
      applyClients(res[0].clients || []);
      applyCounters(res[1].counters || []);
      applyMeterStatus(res[2]);
      applyMeterHistory(res[3]);
      buildMonths();
    });
  }

  /* ---------------- 데이터 매핑 ---------------- */
  function mapClient(row) {
    return {
      id: row.id,
      name: row.name,
      contact: row.contact || '',
      phone: row.phone || '',
      region: row.area || '',
      model: MODELS[row.model] ? row.model : 'c5560i',
      serial: row.serial_no || '',
      manage_no: row.manage_no || '',
      rent: Number(row.base_fee) || 0,
      base_bw: Number(row.basic_bw) || 0,
      base_color: Number(row.basic_color) || 0,
      over_rate_bw: row.over_bw === null || row.over_bw === undefined ? OVER_BW : Number(row.over_bw),
      over_rate_color: row.over_color === null || row.over_color === undefined ? OVER_COLOR : Number(row.over_color),
      status: row.status || 'active',
      memo: row.memo || '',
      updated_at: row.updated_at || '',
      plan: PLANS[row.plan] ? row.plan : 'basic',
      installed: row.installed_at || '',
      expiry: row.expires_at || '',
      toner: { k: Number(row.toner_k) || 0, drum: Number(row.toner_drum) || 0, waste: Number(row.toner_waste) || 0 },
      service: Number(row.service_cost) || 0,
      start: { bw: Number(row.start_bw) || 0, color: Number(row.start_color) || 0 },
      is_sample: Number(row.is_sample) === 1,
      counterRows: {}
    };
  }

  function applyClients(rows) {
    state.clients = rows.map(mapClient);
    state.clientsById = {};
    state.clients.forEach(function (c) { state.clientsById[c.id] = c; });
  }
  function applyCounters(rows) {
    state.counters = {};
    rows.forEach(function (r) {
      if (!state.counters[r.client_id]) state.counters[r.client_id] = {};
      state.counters[r.client_id][r.month] = r;
    });
    state.clients.forEach(function (c) { c.counterRows = state.counters[c.id] || {}; });
  }
  function clientById(id) { return state.clientsById[id] || null; }

  /* ---------------- 관리번호 (스티커용 · 예: CO-015, CO-015-A) ---------------- */
  function normalizeManageNo(v) {
    return String(v === null || v === undefined ? '' : v).replace(/\s+/g, '').toUpperCase().slice(0, 24);
  }
  function manageBadgeHtml(no, cls) {
    var s = String(no === null || no === undefined ? '' : no).trim();
    if (!s) return '';
    return '<span class="manage-badge' + (cls ? ' ' + cls : '') + '" title="관리번호 ' + esc(s) + '">' + esc(s) + '</span>';
  }
  function meterDevicesOfClient(clientId) {
    return (state.meter.devices || []).filter(function (d) { return d.client_id === clientId; });
  }
  /* 기기 표시 관리번호: 기기 관리번호 → 거래처의 자동 수집 기기가 1대뿐이면 거래처 관리번호 */
  function deviceManageLabel(d) {
    var own = String((d && d.manage_no) || '').trim();
    if (own) return own;
    if (!d || !d.linked || !d.client_id) return '';
    var linked = meterDevicesOfClient(d.client_id);
    if (linked.length === 1) {
      var c = clientById(d.client_id);
      return String((d.client_manage_no || (c && c.manage_no) || '')).trim();
    }
    return '';
  }
  /* 거래처 표시 관리번호: 거래처 관리번호 → 기기가 1대뿐이고 기기에만 적혀 있으면 그 값 */
  function clientManageLabel(c) {
    var own = String((c && c.manage_no) || '').trim();
    if (own) return own;
    var linked = meterDevicesOfClient(c.id);
    if (linked.length === 1) return String(linked[0].manage_no || '').trim();
    return '';
  }
  function clientDeviceManageHay(clientId) {
    return meterDevicesOfClient(clientId).map(function (d) { return d.manage_no || ''; }).filter(Boolean).join(' ');
  }
  function logManageLabel(l) {
    var dev = null;
    (state.meter.devices || []).forEach(function (d) { if (d.id === l.device_id) dev = d; });
    if (dev) return deviceManageLabel(dev);
    var own = String(l.dev_manage_no || '').trim();
    if (own) return own;
    if (l.device_id && l.device_id.indexOf('unauthorized|') === 0) return '';
    return String(l.client_manage_no || '').trim();
  }
  function drawerDevicesHtml(clientId) {
    var devs = meterDevicesOfClient(clientId);
    if (!devs.length) return '';
    return '<section class="drawer-sec"><h4>자동 수집 기기</h4>' +
      devs.map(function (d) {
        var no = deviceManageLabel(d);
        return '<dl class="kv"><dt>기기 ' + esc(d.serial || d.model || '–') + (d.model ? ' · ' + esc(d.model) : '') + '</dt><dd>' +
          (no ? manageBadgeHtml(no) : '<span class="drawer-dev-none">관리번호 미설정</span>') + '</dd></dl>';
      }).join('') +
      '<p class="calc-note">기기별 관리번호는 카운터 탭의 자동 수집 기기 카드에서 설정·수정합니다.</p>' +
      '</section>';
  }

  function buildMonths() {
    var cur = kstMonth();
    var set = {};
    set[cur] = 1;
    Object.keys(state.counters).forEach(function (cid) {
      Object.keys(state.counters[cid]).forEach(function (m) { set[m] = 1; });
    });
    for (var i = 1; i <= 2; i++) {
      var p = new Date(TODAY.getFullYear(), TODAY.getMonth() - i, 1);
      set[p.getFullYear() + '-' + pad(p.getMonth() + 1)] = 1;
    }
    state.months = Object.keys(set).sort();
    if (!state.month || state.months.indexOf(state.month) < 0) state.month = cur;
  }

  /* ---------------- 카운터 계산 ---------------- */
  function currCounter(c, m) {
    var row = c.counterRows ? c.counterRows[m] : null;
    if (row && row.curr_bw !== null && row.curr_bw !== undefined && row.curr_color !== null && row.curr_color !== undefined) {
      return { bw: Number(row.curr_bw), color: Number(row.curr_color) };
    }
    return null;
  }
  function counterBefore(c, m) {
    var row = c.counterRows ? c.counterRows[m] : null;
    if (row && row.prev_bw !== null && row.prev_bw !== undefined && row.prev_color !== null && row.prev_color !== undefined) {
      return { bw: Number(row.prev_bw), color: Number(row.prev_color) };
    }
    var i = state.months.indexOf(m);
    for (var j = i - 1; j >= 0; j--) {
      var r2 = c.counterRows ? c.counterRows[state.months[j]] : null;
      if (r2 && r2.curr_bw !== null && r2.curr_bw !== undefined && r2.curr_color !== null && r2.curr_color !== undefined) {
        return { bw: Number(r2.curr_bw), color: Number(r2.curr_color) };
      }
    }
    return { bw: c.start.bw || 0, color: c.start.color || 0 };
  }
  function usageOf(c, m) {
    var cur = currCounter(c, m);
    if (!cur) return null;
    var prev = counterBefore(c, m);
    return { bw: Math.max(0, cur.bw - prev.bw), color: Math.max(0, cur.color - prev.color) };
  }
  function planOf(c) {
    var p = PLANS[c.plan] || PLANS.basic;
    return { name: p.name, bw: c.base_bw, color: c.base_color };
  }

  function calcRow(c, m) {
    var plan = planOf(c);
    var prevC = counterBefore(c, m);
    var cur = currCounter(c, m);
    var used = usageOf(c, m) || { bw: 0, color: 0 };
    var overBw = Math.max(0, used.bw - plan.bw);
    var overColor = Math.max(0, used.color - plan.color);
    var overFee = overBw * c.over_rate_bw + overColor * c.over_rate_color;
    var total = c.rent + overFee;
    var pm = prevMonth(m);
    var prevUsed = pm ? usageOf(c, pm) : null;
    var delta = null;
    if (cur && prevUsed) {
      var a = prevUsed.bw + prevUsed.color;
      var b = used.bw + used.color;
      if (a > 0) delta = (b - a) / a * 100;
    }
    var days = daysUntil(c.expiry);
    return {
      client: c, base: plan, prevCounter: prevC, counter: cur, used: used,
      overBw: overBw, overColor: overColor, overFee: overFee, total: total,
      done: !!cur, delta: delta, days: days,
      rate: plan.bw ? used.bw / plan.bw * 100 : 0,
      spike: delta !== null && delta >= 25,
      drop: delta !== null && delta <= -25,
      tonerLow: c.toner.k < 15,
      expiring: days !== null && days >= 0 && days <= 45
    };
  }

  function summary(m) {
    var rows = state.clients.map(function (c) { return calcRow(c, m); });
    var done = rows.filter(function (r) { return r.done; });
    var revenue = rows.reduce(function (s, r) { return s + (r.done ? r.total : r.client.rent); }, 0);
    var overRows = rows.filter(function (r) { return r.overFee > 0; });
    return {
      rows: rows,
      total: rows.length,
      done: done.length,
      missing: rows.length - done.length,
      revenue: revenue,
      overCount: overRows.length,
      overFee: overRows.reduce(function (s, r) { return s + r.overFee; }, 0),
      spikeCount: rows.filter(function (r) { return r.spike; }).length,
      tonerCount: rows.filter(function (r) { return r.tonerLow; }).length,
      expCount: rows.filter(function (r) { return r.expiring; }).length
    };
  }

  /* ---------------- 렌더: 월 선택 ---------------- */
  function renderMonthSelect() {
    var sel = $('#monthSelect');
    sel.innerHTML = state.months.slice().reverse().map(function (m) {
      var closed = monthClosed(m);
      return '<option value="' + m + '"' + (m === state.month ? ' selected' : '') + '>' +
        monthLabel(m) + (closed ? ' · 마감' : ' · 진행 중') + '</option>';
    }).join('');
    var ms = $('#monthState');
    var closed = monthClosed(state.month);
    if (closed) {
      ms.textContent = '마감 완료';
      ms.classList.add('is-closed');
    } else {
      var p = state.month.split('-');
      var last = new Date(Number(p[0]), Number(p[1]), 0);
      var left = Math.round((last - new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate())) / 86400000);
      ms.textContent = left >= 0 ? '마감 D-' + left : '마감일 지남';
      ms.classList.remove('is-closed');
    }
  }

  /* ---------------- 렌더: KPI ---------------- */
  function renderKpis() {
    var s = summary(state.month);
    var closed = monthClosed(state.month);
    var pct = s.total ? Math.round(s.done / s.total * 100) : 0;
    var html = '';

    html += '<article class="kpi">' +
      '<div class="kpi-top"><span class="kpi-label">전체 거래처</span><span class="kpi-ico" aria-hidden="true">🏢</span></div>' +
      '<p class="kpi-value">' + num(s.total) + '<small>개소</small></p>' +
      '<p class="kpi-cap">' + monthLabel(state.month) + ' 기준 · 기기 ' + num(s.total) + '대</p>' +
      '<div class="kpi-bar"><i style="width:100%; background:#DCE5F2"></i></div>' +
      '</article>';

    html += '<article class="kpi">' +
      '<div class="kpi-top"><span class="kpi-label">검침 완료</span><span class="kpi-ico" aria-hidden="true">✅</span></div>' +
      '<p class="kpi-value">' + num(s.done) + '<small>/ ' + num(s.total) + '</small></p>' +
      '<p class="kpi-cap">' + (s.missing ? '미입력 <b>' + s.missing + '곳</b> · 미입력은 0원이 아니라 따로 표시' : '모든 거래처 검침 완료') + '</p>' +
      '<div class="kpi-bar"><i style="width:' + pct + '%"></i></div>' +
      (s.missing ? '<button type="button" class="kpi-btn" data-filter="missing">미입력만 보기 →</button>' :
        '<button type="button" class="kpi-btn" data-filter="all">전체 보기 →</button>') +
      '</article>';

    html += '<article class="kpi is-accent">' +
      '<div class="kpi-top"><span class="kpi-label">이번 달 예상 청구액</span><span class="kpi-ico" aria-hidden="true">💰</span></div>' +
      '<p class="kpi-value">' + num(s.revenue) + '<small>원</small></p>' +
      '<p class="kpi-cap">초과요금 포함 · VAT 별도' + (s.missing ? ' · 미입력 ' + s.missing + '곳은 기본료 기준' : '') + '</p>' +
      '<div class="kpi-bar"><i style="width:' + Math.min(100, Math.round(s.revenue / 4000000 * 100)) + '%"></i></div>' +
      '</article>';

    html += '<article class="kpi">' +
      '<div class="kpi-top"><span class="kpi-label">초과 발생 거래처</span><span class="kpi-ico" aria-hidden="true">📈</span></div>' +
      '<p class="kpi-value">' + num(s.overCount) + '<small>곳</small></p>' +
      '<p class="kpi-cap">초과요금 합계 <b>' + won(s.overFee) + '</b></p>' +
      '<div class="kpi-bar"><i style="width:' + Math.min(100, Math.round(s.overCount / Math.max(1, s.total) * 100)) + '%"></i></div>' +
      (s.overCount ? '<button type="button" class="kpi-btn" data-filter="over">초과 거래처만 보기 →</button>' : '') +
      '</article>';

    $('#kpis').innerHTML = html;
    var tn = $('#tabNumCounter');
    if (tn) tn.textContent = s.done + '/' + s.total;
    if (closed) {
      $('#kpis').querySelectorAll('.kpi-cap').forEach(function (p) {
        p.insertAdjacentHTML('beforeend', ' · <b>마감된 월</b>');
      });
    }
  }

  /* ---------------- 렌더: 확인할 일 ---------------- */
  function renderAlerts() {
    var s = summary(state.month);
    var html = '<span class="alerts-title"><i class="adot"></i>이번 달 확인할 일</span>';
    html += '<button type="button" class="alert-chip ' + (s.missing ? 'is-warn' : 'is-ok') + '" data-filter="missing">미입력 <b>' + s.missing + '</b>곳</button>';
    html += '<button type="button" class="alert-chip ' + (s.spikeCount ? 'is-danger' : 'is-ok') + '" data-filter="spike">이상 급증 <b>' + s.spikeCount + '</b>곳</button>';
    html += '<button type="button" class="alert-chip ' + (s.tonerCount ? 'is-warn' : 'is-ok') + '" data-filter="toner">토너 부족 <b>' + s.tonerCount + '</b>곳</button>';
    html += '<button type="button" class="alert-chip ' + (s.expCount ? 'is-danger' : 'is-ok') + '" data-filter="expiring">계약 만료 임박 <b>' + s.expCount + '</b>곳</button>';
    $('#alerts').innerHTML = html;
  }

  /* ---------------- 렌더: 필터 ---------------- */
  function statusCounts() {
    var rows = state.clients.map(function (c) { return calcRow(c, state.month); });
    return {
      all: rows.length,
      missing: rows.filter(function (r) { return !r.done; }).length,
      over: rows.filter(function (r) { return r.overFee > 0; }).length,
      spike: rows.filter(function (r) { return r.spike; }).length,
      toner: rows.filter(function (r) { return r.tonerLow; }).length,
      expiring: rows.filter(function (r) { return r.expiring; }).length
    };
  }
  function renderFilters() {
    var cnt = statusCounts();
    var groups = [
      { key: 'all', label: '전체' },
      { key: 'missing', label: '미입력만' },
      { key: 'over', label: '초과 발생' },
      { key: 'spike', label: '이상 급증' },
      { key: 'toner', label: '토너 부족' }
    ];
    $('#statusFilters').innerHTML = groups.map(function (g) {
      return '<button type="button" class="chip' + (state.status === g.key ? ' is-on' : '') + '" data-status="' + g.key + '" aria-pressed="' + (state.status === g.key) + '">' +
        g.label + ' <em>' + cnt[g.key] + '</em></button>';
    }).join('');

    var models = [{ key: 'all', label: '기종 전체' }].concat(Object.keys(MODELS).map(function (k) {
      var n = state.clients.filter(function (c) { return c.model === k; }).length;
      return { key: k, label: MODELS[k].label + ' ' + n };
    }));
    $('#modelFilters').innerHTML = models.map(function (g) {
      return '<button type="button" class="chip chip--model' + (state.model === g.key ? ' is-on' : '') + '" data-model="' + g.key + '" aria-pressed="' + (state.model === g.key) + '">' +
        g.label + '</button>';
    }).join('');
  }

  /* ---------------- 렌더: 표 ---------------- */
  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    return state.clients.filter(function (c) {
      var r = calcRow(c, state.month);
      if (state.status === 'missing' && r.done) return false;
      if (state.status === 'over' && !(r.overFee > 0)) return false;
      if (state.status === 'spike' && !r.spike) return false;
      if (state.status === 'toner' && !r.tonerLow) return false;
      if (state.status === 'expiring' && !r.expiring) return false;
      if (state.model !== 'all' && c.model !== state.model) return false;
      if (q) {
        var hay = (c.name + ' ' + c.region + ' ' + MODELS[c.model].full + ' ' + c.contact + ' ' +
          c.manage_no + ' ' + c.serial + ' ' + clientManageLabel(c) + ' ' + clientDeviceManageHay(c.id)).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function signalsHtml(r) {
    var out = '';
    if (r.spike) out += '<span class="sig sig-up">급증 ' + (r.delta > 0 ? '+' : '') + r.delta.toFixed(0) + '%</span>';
    if (r.drop) out += '<span class="sig sig-down">급감 ' + r.delta.toFixed(0) + '%</span>';
    if (r.tonerLow) out += '<span class="sig sig-toner">토너 ' + r.client.toner.k + '%</span>';
    if (r.expiring) out += '<span class="sig sig-exp">만료 ' + daysLabel(r.days) + '</span>';
    if (r.done && r.rate >= 90) out += '<span class="sig sig-rate">상향 검토</span>';
    if (r.done && r.rate > 0 && r.rate <= 50) out += '<span class="sig sig-rate">하향 검토</span>';
    var rowNow = r.client.counterRows ? r.client.counterRows[state.month] : null;
    if (rowNow && rowNow.source === 'meter') out += '<span class="sig sig-auto">자동 수집</span>';
    if (r.client.is_sample) out += '<span class="sig sig-sample">예시</span>';
    return out ? '<div class="signals">' + out + '</div>' : '';
  }

  function rowHtml(c) {
    var r = calcRow(c, state.month);
    var closed = monthClosed(state.month);
    var base = r.base;
    var cur = currCounter(c, state.month);
    var badBw = cur && cur.bw < r.prevCounter.bw;
    var badColor = cur && cur.color < r.prevCounter.color;

    var curCell;
    if (closed) {
      curCell = '<span class="cur-lock">' + (cur ? num(cur.bw) + ' / ' + num(cur.color) : '–') + '</span>';
    } else {
      curCell = '<div class="cur-inputs">' +
        '<input class="cur-in' + (badBw ? ' is-bad' : '') + '" type="number" min="0" step="1" inputmode="numeric" ' +
        'data-id="' + c.id + '" data-f="bw" value="' + (cur ? cur.bw : '') + '" placeholder="흑백" ' +
        'aria-label="' + esc(c.name) + ' 당월 흑백 카운터"' + (badBw ? ' title="전월 카운터보다 작습니다"' : '') + '>' +
        '<input class="cur-in' + (badColor ? ' is-bad' : '') + '" type="number" min="0" step="1" inputmode="numeric" ' +
        'data-id="' + c.id + '" data-f="color" value="' + (cur ? cur.color : '') + '" placeholder="컬러" ' +
        'aria-label="' + esc(c.name) + ' 당월 컬러 카운터"' + (badColor ? ' title="전월 카운터보다 작습니다"' : '') + '>' +
        '</div>';
    }

    var usedSub = r.delta === null ? '' :
      '<span class="sub"><span class="delta ' + (r.delta > 0 ? 'up' : r.delta < 0 ? 'down' : 'flat') + '">' +
      (r.delta > 0 ? '▲' : r.delta < 0 ? '▼' : '–') + ' ' + Math.abs(r.delta).toFixed(0) + '% 전월 대비</span></span>';

    var overSub = r.overFee > 0 ?
      '<span class="sub">흑 ' + num(r.overBw) + ' · 컬러 ' + num(r.overColor) + '</span>' : '';

    var stateCell = closed ? '<span class="state state-closed">마감</span>' :
      (r.done ? '<span class="state state-done">완료</span>' : '<span class="state state-miss">미입력</span>');

    return '<tr data-id="' + c.id + '"' + (!r.done && !closed ? ' class="is-missing"' : '') + '>' +
      '<td><div class="client-cell">' +
      '<div class="client-line">' +
      '<button type="button" class="client-name" data-drawer="' + c.id + '">' + esc(c.name) +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>' +
      manageBadgeHtml(clientManageLabel(c)) +
      '</div>' +
      '<span class="client-meta">' + esc(c.region) + '</span>' +
      signalsHtml(r) +
      '</div></td>' +
      '<td><span class="model-badge">' + MODELS[c.model].label + '</span></td>' +
      '<td class="num">' + num(c.rent) + '</td>' +
      '<td class="num"><span class="num-cell">' + num(base.bw) + '<span class="u">/</span>' + num(base.color) + '</span></td>' +
      '<td class="num"><span class="num-cell">' + num(r.prevCounter.bw) + '<span class="u">/</span>' + num(r.prevCounter.color) + '</span></td>' +
      '<td class="num">' + curCell + '</td>' +
      '<td class="num" data-cell="used"><span class="num-cell">' + num(r.used.bw) + '<span class="u">/</span>' + num(r.used.color) + usedSub + '</span></td>' +
      '<td class="num" data-cell="over"><span class="num-cell"><span class="over-amt' + (r.overFee ? '' : ' zero') + '">' + (r.overFee ? num(r.overFee) : '–') + '</span>' + overSub + '</span></td>' +
      '<td class="num" data-cell="total"><span class="total-amt">' + num(r.total) + '</span></td>' +
      '<td class="num" data-cell="state">' + stateCell + '</td>' +
      '</tr>';
  }

  function renderTable() {
    var list = filteredRows();
    var pages = Math.max(1, Math.ceil(list.length / state.perPage));
    if (state.page > pages) state.page = pages;
    if (state.page < 1) state.page = 1;
    var start = (state.page - 1) * state.perPage;
    var pageRows = list.slice(start, start + state.perPage);

    $('#counterBody').innerHTML = pageRows.map(rowHtml).join('');
    $('#counterCards').innerHTML = pageRows.map(cardHtml).join('');
    $('#tableEmpty').hidden = list.length > 0;
    $('#cardsEmpty').hidden = list.length > 0;
    $('#counterTableWrap').setAttribute('aria-busy', 'false');

    var from = list.length ? start + 1 : 0;
    var to = Math.min(start + state.perPage, list.length);
    $('#tableCount').innerHTML = '전체 <b>' + num(state.clients.length) + '</b>곳 중 <b>' + num(from) + '–' + num(to) + '</b> 표시' +
      (list.length !== state.clients.length ? ' · 필터 <b>' + num(list.length) + '</b>곳' : '') +
      ' · ' + monthLabel(state.month);

    renderPager(pages);
  }

  function renderPager(pages) {
    var html = '';
    html += '<button type="button" class="pg pg-arrow" data-page="' + (state.page - 1) + '" aria-label="이전 페이지"' + (state.page === 1 ? ' disabled' : '') + '>' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg></button>';
    for (var i = 1; i <= pages; i++) {
      html += '<button type="button" class="pg' + (i === state.page ? ' is-on' : '') + '" data-page="' + i + '"' +
        (i === state.page ? ' aria-current="page"' : '') + '>' + i + '</button>';
    }
    html += '<button type="button" class="pg pg-arrow" data-page="' + (state.page + 1) + '" aria-label="다음 페이지"' + (state.page === pages ? ' disabled' : '') + '>' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>';
    $('#pager').innerHTML = pages > 1 ? html : '';
  }

  function updateChips() {
    var cnt = statusCounts();
    $$('#statusFilters .chip').forEach(function (chip) {
      var k = chip.getAttribute('data-status');
      var em = chip.querySelector('em');
      if (em) em.textContent = cnt[k];
    });
    var s = summary(state.month);
    var tn = $('#tabNumCounter');
    if (tn) tn.textContent = s.done + '/' + s.total;
  }

  function rowEl(id) { return $('#counterBody tr[data-id="' + id + '"]'); }

  function deltaHtml(r, label) {
    if (r.delta === null) return '';
    var cls = r.delta > 0 ? 'up' : r.delta < 0 ? 'down' : 'flat';
    var arrow = r.delta > 0 ? '▲' : r.delta < 0 ? '▼' : '–';
    return '<span class="delta ' + cls + '">' + arrow + ' ' + Math.abs(r.delta).toFixed(0) + '%' + (label ? ' 전월 대비' : '') + '</span>';
  }
  function stateChip(r, closed) {
    if (closed) return '<span class="state state-closed">마감</span>';
    return r.done ? '<span class="state state-done">완료</span>' : '<span class="state state-miss">미입력</span>';
  }

  /* ---------- 모바일 카드 ---------- */
  function cardHtml(c) {
    var r = calcRow(c, state.month);
    var closed = monthClosed(state.month);
    var plan = r.base;
    var cur = currCounter(c, state.month);
    var prev = r.prevCounter;

    var inputs = '';
    if (closed) {
      inputs = '<span class="c-prev">' + (cur ? num(cur.bw) + ' / ' + num(cur.color) : '–') + '</span>';
    } else {
      inputs = '<div class="cur-inputs">' +
        '<input class="cur-in' + (cur && cur.bw < prev.bw ? ' is-bad' : '') + '" type="number" min="0" step="1" inputmode="numeric" data-id="' + c.id + '" data-f="bw" value="' + (cur ? cur.bw : '') + '" placeholder="흑백" aria-label="' + esc(c.name) + ' 당월 흑백 카운터">' +
        '<input class="cur-in' + (cur && cur.color < prev.color ? ' is-bad' : '') + '" type="number" min="0" step="1" inputmode="numeric" data-id="' + c.id + '" data-f="color" value="' + (cur ? cur.color : '') + '" placeholder="컬러" aria-label="' + esc(c.name) + ' 당월 컬러 카운터">' +
        '</div>';
    }

    return '<article class="c-card' + (!r.done && !closed ? ' is-missing' : '') + '" data-id="' + c.id + '">' +
      '<div class="c-head">' +
      '<button type="button" class="c-name" data-drawer="' + c.id + '">' + esc(c.name) +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>' +
      manageBadgeHtml(clientManageLabel(c)) +
      stateChip(r, closed) +
      '</div>' +
      '<p class="c-meta"><span class="model-badge">' + MODELS[c.model].label + '</span>' +
      '<span>기본 ' + num(plan.bw) + ' / ' + num(plan.color) + '</span><span>· 기본료 ' + num(c.rent) + '원</span></p>' +
      (signalsHtml(r) || '') +
      '<div class="c-rows">' +
      '<span class="c-lbl">전월 카운터</span><span class="c-prev">' + num(prev.bw) + ' / ' + num(prev.color) + '</span>' +
      '<span class="c-lbl">당월 카운터</span>' + inputs +
      '</div>' +
      '<dl class="c-calc">' +
      '<div><dt>사용매수</dt><dd data-cell="used">' + num(r.used.bw) + ' / ' + num(r.used.color) + deltaHtml(r, true) + '</dd></div>' +
      '<div><dt>초과요금</dt><dd data-cell="over" class="' + (r.overFee ? 'c-over' : '') + '">' + (r.overFee ? num(r.overFee) + '원' : '–') + '</dd></div>' +
      '<div><dt>청구합계</dt><dd data-cell="total" class="c-total">' + num(r.total) + '원</dd></div>' +
      '</dl></article>';
  }

  function updateMobileCard(c) {
    var el = $('#counterCards [data-id="' + c.id + '"]');
    if (!el) return;
    var r = calcRow(c, state.month);
    var used = el.querySelector('[data-cell="used"]');
    if (used) used.innerHTML = num(r.used.bw) + ' / ' + num(r.used.color) + deltaHtml(r, true);
    var over = el.querySelector('[data-cell="over"]');
    if (over) {
      over.textContent = r.overFee ? num(r.overFee) + '원' : '–';
      over.classList.toggle('c-over', !!r.overFee);
    }
    var tot = el.querySelector('[data-cell="total"]');
    if (tot) tot.textContent = num(r.total) + '원';
    var st = el.querySelector('.c-head .state');
    if (st) st.outerHTML = stateChip(r, monthClosed(state.month));
    el.classList.toggle('is-missing', !r.done && !monthClosed(state.month));
    var cur = currCounter(c, state.month);
    var prev = counterBefore(c, state.month);
    $$('.cur-in', el).forEach(function (inp) {
      var isBw = inp.getAttribute('data-f') === 'bw';
      inp.classList.toggle('is-bad', !!cur && (isBw ? cur.bw < prev.bw : cur.color < prev.color));
    });
    var sigBox = el.querySelector('.signals');
    if (sigBox) sigBox.outerHTML = signalsHtml(r) || '';
    else if (signalsHtml(r)) {
      var meta = el.querySelector('.c-meta');
      if (meta) meta.insertAdjacentHTML('afterend', signalsHtml(r));
    }
  }

  function updateRowVisual(c) {
    var tr = rowEl(c.id);
    if (!tr) return;
    var r = calcRow(c, state.month);
    var usedCell = tr.querySelector('[data-cell="used"]');
    if (usedCell) {
      var sub = r.delta === null ? '' :
        '<span class="sub"><span class="delta ' + (r.delta > 0 ? 'up' : r.delta < 0 ? 'down' : 'flat') + '">' +
        (r.delta > 0 ? '▲' : r.delta < 0 ? '▼' : '–') + ' ' + Math.abs(r.delta).toFixed(0) + '% 전월 대비</span></span>';
      usedCell.innerHTML = '<span class="num-cell">' + num(r.used.bw) + '<span class="u">/</span>' + num(r.used.color) + sub + '</span>';
    }
    var overCell = tr.querySelector('[data-cell="over"]');
    if (overCell) {
      overCell.innerHTML = '<span class="num-cell"><span class="over-amt' + (r.overFee ? '' : ' zero') + '">' +
        (r.overFee ? num(r.overFee) : '–') + '</span>' +
        (r.overFee > 0 ? '<span class="sub">흑 ' + num(r.overBw) + ' · 컬러 ' + num(r.overColor) + '</span>' : '') + '</span>';
    }
    var totalCell = tr.querySelector('[data-cell="total"]');
    if (totalCell) totalCell.innerHTML = '<span class="total-amt">' + num(r.total) + '</span>';
    var stateCell = tr.querySelector('[data-cell="state"]');
    if (stateCell) {
      stateCell.innerHTML = r.done ? '<span class="state state-done">완료</span>' : '<span class="state state-miss">미입력</span>';
    }
    tr.classList.toggle('is-missing', !r.done);

    var inputs = tr.querySelectorAll('.cur-in');
    if (inputs.length === 2) {
      var cur = currCounter(c, state.month);
      var prev = counterBefore(c, state.month);
      inputs[0].classList.toggle('is-bad', !!cur && cur.bw < prev.bw);
      inputs[1].classList.toggle('is-bad', !!cur && cur.color < prev.color);
      inputs[0].title = cur && cur.bw < prev.bw ? '전월 카운터보다 작습니다' : '';
      inputs[1].title = cur && cur.color < prev.color ? '전월 카운터보다 작습니다' : '';
    }
  }

  /* ---------- 카운터 입력 → D1 저장 ---------- */
  function setLocalCounter(c, m, bwRaw, colorRaw) {
    var prev = counterBefore(c, m);
    var row = c.counterRows[m];
    if (!row) {
      row = {
        id: null, client_id: c.id, month: m,
        prev_bw: prev.bw, prev_color: prev.color,
        curr_bw: null, curr_color: null,
        extra_fee: 0, total_fee: c.rent, billed: 0, note: '', updated_at: ''
      };
    } else {
      row.prev_bw = prev.bw;
      row.prev_color = prev.color;
    }
    if (bwRaw === '' && colorRaw === '') {
      row.curr_bw = null;
      row.curr_color = null;
      row.extra_fee = 0;
      row.total_fee = c.rent;
    } else {
      var bw = Math.max(0, parseInt(bwRaw, 10) || 0);
      var color = Math.max(0, parseInt(colorRaw, 10) || 0);
      var used = { bw: Math.max(0, bw - prev.bw), color: Math.max(0, color - prev.color) };
      var plan = planOf(c);
      var ob = Math.max(0, used.bw - plan.bw);
      var oc = Math.max(0, used.color - plan.color);
      row.curr_bw = bw;
      row.curr_color = color;
      row.extra_fee = ob * c.over_rate_bw + oc * c.over_rate_color;
      row.total_fee = c.rent + row.extra_fee;
    }
    c.counterRows[m] = row;
    if (!state.counters[c.id]) state.counters[c.id] = {};
    state.counters[c.id][m] = row;
    return row;
  }

  var saveTimers = {};
  function saveCounterSoon(c) {
    var m = state.month;
    var key = c.id + '|' + m;
    clearTimeout(saveTimers[key]);
    flashSave('저장 중…');
    saveTimers[key] = setTimeout(function () {
      var row = c.counterRows[m];
      if (!row) return;
      var payload = { curr_bw: row.curr_bw, curr_color: row.curr_color };
      api('PUT', '/api/counters/' + encodeURIComponent(c.id) + '/' + m, { json: payload })
        .then(function (res) {
          if (res && res.counter) {
            c.counterRows[m] = res.counter;
            if (!state.counters[c.id]) state.counters[c.id] = {};
            state.counters[c.id][m] = res.counter;
          }
          flashSave('저장됨 ✓');
          updateChips();
          if (state.status === 'missing') renderTable();
          if (state.meter.supported) renderMeter();
          if (state.drawerId === c.id) renderDrawer(c.id);
        })
        .catch(function (err) {
          flashSave('저장 실패');
          toast('카운터 저장 실패: ' + err.message);
        });
    }, 550);
  }

  function onCounterInput(ev) {
    var inp = ev.target;
    if (!inp.classList || !inp.classList.contains('cur-in')) return;
    var c = clientById(inp.getAttribute('data-id'));
    if (!c) return;
    var wrap = inp.closest('.cur-inputs');
    if (!wrap) return;
    var inputs = wrap.querySelectorAll('.cur-in');
    var bwRaw = inputs[0].value.trim();
    var colorRaw = inputs[1].value.trim();
    setLocalCounter(c, state.month, bwRaw, colorRaw);
    updateRowVisual(c);
    updateMobileCard(c);
    renderKpis();
    renderAlerts();
    updateChips();
    if (state.drawerId === c.id) renderDrawer(c.id);
    saveCounterSoon(c);
  }

  /* =========================================================
     자동 수집 (SNMP 수집기 → D1) 현황 · 반영 · 토큰
     ========================================================= */
  function applyMeterStatus(res) {
    if (!res || res.ok === false) return;   /* 미배포 Worker(404) 등에서는 조용히 숨김 */
    state.meter.supported = true;
    state.meter.devices = res.devices || [];
    state.meter.logs = res.logs || [];
    state.meter.now = res.now || '';
    state.meter.month = res.month || kstMonth();
    state.meter.loadedAt = new Date().toISOString();
  }

  function loadMeterStatus() {
    return api('GET', '/api/meter/status').then(function (res) {
      applyMeterStatus(res);
      return res;
    }).catch(function () { return null; });
  }

  function meterDeviceState(d) {
    if (!d.linked) return 'unlinked';
    if (d.status !== 'ok') return 'fail';
    if (d.stale_48h) return 'stale';
    if (d.alert_level === 'danger') return 'alert';
    if (d.toner_low) return 'toner';
    return 'ok';
  }
  var METER_STATE_LABEL = {
    ok: '정상', fail: '수집 실패', stale: '48시간 미수집', alert: '에러·경보', toner: '토너 부족', unlinked: '연결 대기'
  };
  function meterAgeText(value) {
    if (!value) return '기록 없음';
    var t = new Date(value).getTime();
    if (isNaN(t)) return '–';
    var diffMin = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (diffMin < 1) return '방금 전';
    if (diffMin < 60) return diffMin + '분 전';
    if (diffMin < 60 * 24) return Math.round(diffMin / 60) + '시간 전';
    return Math.round(diffMin / 60 / 24) + '일 전';
  }
  function meterTimeText(value) {
    if (!value) return '–';
    var d = new Date(value);
    if (isNaN(d.getTime())) return '–';
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function meterTonerHtml(d) {
    var pct = d.toner_pct || {};
    var html = '<div class="meter-toner" aria-label="토너 잔량">';
    ['K', 'C', 'M', 'Y'].forEach(function (k) {
      var v = pct[k];
      var has = v !== null && v !== undefined && !isNaN(Number(v));
      var n = has ? Math.max(0, Math.min(100, Number(v))) : null;
      var cls = n === null ? '' : n <= 10 ? ' is-crit' : n <= 15 ? ' is-low' : '';
      html += '<span class="mt-item' + cls + '"><b>' + k + '</b>' +
        '<span class="mt-bar"><i style="width:' + (n === null ? 0 : n) + '%"></i></span>' +
        '<em>' + (n === null ? '–' : n + '%') + '</em></span>';
    });
    html += '</div>';
    return html;
  }
  function meterCardHtml(d) {
    var st = meterDeviceState(d);
    var title = d.linked ? (d.client_name || d.site || '거래처') : (d.site || '연결 대기 기기');
    var subBits = [];
    if (d.model) subBits.push(d.model);
    if (d.serial) subBits.push(d.serial);
    else if (d.ip) subBits.push(d.ip);
    var devMonth = d.month || state.meter.month || kstMonth();
    var appliedRow = (d.linked && state.counters[d.client_id]) ? state.counters[d.client_id][devMonth] : null;
    var applied = !!(appliedRow && appliedRow.source === 'meter' &&
      Number(appliedRow.curr_bw) === Number(d.mono) && Number(appliedRow.curr_color) === Number(d.color));
    var monthLab = monthLabel(devMonth);
    var btn;
    if (d.linked) {
      btn = applied ? '<span class="mc-applied">✓ ' + monthLab + ' 반영됨</span>'
        : '<button type="button" class="btn btn-primary btn-sm" data-meter-apply="' + esc(d.id) + '">수집값 반영 (' + monthLab + ')</button>';
    } else {
      btn = '<span class="mc-note">토큰의 거래처에 연결되지 않은 기기입니다</span>';
    }
    var alertLine = '';
    if (d.alert_summary) alertLine = '<p class="mc-alert">⚠ ' + esc(d.alert_summary) + '</p>';
    else if (d.status !== 'ok' && (d.last_error || d.printer_status)) alertLine = '<p class="mc-alert">⚠ ' + esc(d.last_error || d.printer_status) + '</p>';
    var warnLine = (d.warnings && d.warnings.length) ? '<p class="mc-warn">' + esc(d.warnings.join(' / ')) + '</p>' : '';
    return '<article class="meter-card is-' + st + '" data-meter-id="' + esc(d.id) + '">' +
      '<div class="mc-head">' +
        '<div class="mc-title"><div class="mc-name-line"><b>' + esc(title) + '</b>' +
          manageBadgeHtml(deviceManageLabel(d)) + '</div>' +
          '<span class="mc-model">' + esc(subBits.join(' · ')) + '</span></div>' +
        '<span class="meter-badge is-' + st + '">' + METER_STATE_LABEL[st] + '</span>' +
      '</div>' +
      '<p class="mc-meta">마지막 수집 ' + meterTimeText(d.last_ok_at || d.last_at) +
        ' (' + meterAgeText(d.last_ok_at || d.last_at) + ')' +
        (d.printer_status ? ' · 기기 상태 ' + esc(d.printer_status) : '') +
        (d.agent_version ? ' · v' + esc(d.agent_version) : '') + '</p>' +
      '<div class="mc-counters">' +
        '<span><em>총</em><b>' + num(d.total) + '</b></span>' +
        '<span><em>흑백</em><b>' + num(d.mono) + '</b></span>' +
        '<span><em>컬러</em><b>' + num(d.color) + '</b></span>' +
        '<small>A3=2매 환산 (102/109/106)</small>' +
      '</div>' +
      meterTonerHtml(d) + alertLine + warnLine +
      '<div class="mc-actions">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-meter-manage="' + esc(d.id) + '">' +
          (d.manage_no ? '관리번호 수정' : '관리번호 설정') + '</button>' + btn + '</div>' +
    '</article>';
  }

  function renderMeter() {
    var board = $('#meterBoard');
    if (!board) return;
    if (!state.meter.supported) { board.hidden = true; return; }
    board.hidden = false;
    var devices = state.meter.devices || [];
    var counts = { ok: 0, fail: 0, stale: 0, alert: 0, toner: 0, unlinked: 0 };
    devices.forEach(function (d) { counts[meterDeviceState(d)]++; });
    var chips = '';
    chips += '<span class="alert-chip is-ok">정상 <b>' + counts.ok + '</b></span>';
    chips += '<span class="alert-chip ' + (counts.fail ? 'is-danger' : 'is-ok') + '">수집 실패 <b>' + counts.fail + '</b></span>';
    chips += '<span class="alert-chip ' + (counts.stale ? 'is-warn' : 'is-ok') + '">48시간 미수집 <b>' + counts.stale + '</b></span>';
    chips += '<span class="alert-chip ' + (counts.alert ? 'is-danger' : 'is-ok') + '">에러·경보 <b>' + counts.alert + '</b></span>';
    chips += '<span class="alert-chip ' + (counts.toner ? 'is-warn' : 'is-ok') + '">토너 부족 <b>' + counts.toner + '</b></span>';
    if (counts.unlinked) chips += '<span class="alert-chip is-warn">연결 대기 <b>' + counts.unlinked + '</b></span>';
    $('#meterChips').innerHTML = chips;
    var upd = $('#meterUpdated');
    if (upd) {
      upd.innerHTML = '기기에서 자동으로 올라온 카운터·토너·경보입니다. 검토 후 <b>수집값 반영</b>을 누르면 이 달 카운터 표에 들어갑니다.' +
        (state.meter.loadedAt ? ' <span class="meter-stamp">불러온 시각 ' + meterTimeText(state.meter.loadedAt) + '</span>' : '');
    }
    var list = devices.slice();
    list.sort(function (a, b) {
      var la = a.linked ? 0 : 1, lb = b.linked ? 0 : 1;
      if (la !== lb) return la - lb;
      return String(b.last_at || '').localeCompare(String(a.last_at || ''));
    });
    $('#meterList').innerHTML = list.map(meterCardHtml).join('');
    $('#meterEmpty').hidden = list.length > 0;
    var logs = state.meter.logs || [];
    var logsBox = $('#meterLogs');
    if (logsBox) {
      logsBox.hidden = logs.length === 0;
      $('#meterLogCount').textContent = '(' + logs.length + '건)';
      $('#meterLogList').innerHTML = logs.slice(0, 12).map(function (l) {
        var ok = l.status === 'ok';
        return '<li><span class="ml-time">' + meterTimeText(l.at) + '</span>' +
          '<span class="ml-badge ' + (ok ? 'is-ok' : 'is-danger') + '">' + (ok ? '정상' : esc(l.status)) + '</span>' +
          manageBadgeHtml(logManageLabel(l), 'manage-badge--sm') +
          '<span class="ml-body">총 ' + num(l.total) + ' · 흑 ' + num(l.mono) + ' · 컬러 ' + num(l.color) +
          (l.alert_summary ? ' · ' + esc(l.alert_summary) : '') + '</span></li>';
      }).join('');
    }
  }

  function refreshMeter() {
    var btn = $('#meterRefreshBtn');
    if (btn) btn.disabled = true;
    return loadMeterStatus().then(function (res) {
      if (!res) {
        if (btn) btn.disabled = false;
        toast('자동 수집 현황을 불러오지 못했습니다.');
        return;
      }
      return loadMeterHistory().then(function () {
        if (btn) btn.disabled = false;
        clearLogCache();
        if (counterView === 'logs') loadLogView(logView.days, true);
        renderMeter();
        renderCounterViews();
        toast('자동 수집 현황을 새로 불러왔습니다.');
      });
    });
  }

  function applyMeterDevice(deviceId, force) {
    var dev = null;
    (state.meter.devices || []).forEach(function (d) { if (d.id === deviceId) dev = d; });
    if (!dev) { toast('기기 정보를 찾지 못했습니다.'); return; }
    var month = dev.month || state.meter.month || kstMonth();
    var payload = { client_id: dev.client_id, device_id: dev.id, month: month, force: !!force };
    api('POST', '/api/meter/apply', { json: payload }).then(function (res) {
      if (res && res.counter) {
        if (!state.counters[dev.client_id]) state.counters[dev.client_id] = {};
        state.counters[dev.client_id][month] = res.counter;
        var c = clientById(dev.client_id);
        if (c) c.counterRows = state.counters[dev.client_id];
      }
      return loadMeterStatus().then(function () {
        renderAll();
        if (state.drawerId === dev.client_id) renderDrawer(dev.client_id);
        toast((dev.client_name || dev.name || '거래처') + ' ' + monthLabel(month) + ' 카운터에 수집값을 반영했습니다.');
      });
    }).catch(function (err) {
      var data = (err && err.data) || {};
      if (err && err.status === 409 && data.needs_force) {
        var lines = (data.warnings && data.warnings.length ? data.warnings : [err.message]).map(function (m) { return '· ' + esc(m); }).join('<br>');
        var msg = '<b>' + esc(dev.client_name || dev.site || '거래처') + '</b> ' + monthLabel(month) + ' 카운터에<br>' +
          '수집값 <b>흑 ' + num(dev.mono) + ' / 컬러 ' + num(dev.color) + '</b>을 반영합니다.<br><br>' + lines +
          '<br><br>기존 값을 덮어써도 될까요?';
        confirmModal('자동 수집값 반영 확인', msg, '덮어쓰기 반영', function () {
          closeModal();
          applyMeterDevice(deviceId, true);
        });
        return;
      }
      toast('수집값 반영 실패: ' + ((data && data.error) || err.message));
    });
  }

  function openMeterConfig() {
    api('GET', '/api/meter/tokens').then(function (res) {
      state.meterIssued = null;
      renderMeterConfigModal(res.tokens || []);
    }).catch(function (err) {
      toast('수집 토큰 목록을 불러오지 못했습니다: ' + err.message);
    });
  }

  function renderMeterConfigModal(tokens, issued) {
    var active = tokens.filter(function (t) { return t.active; });
    var defaultClient = state.clients[0] ? state.clients[0].id : '';
    var body = '' +
      '<div class="meter-cfg-note">거래처 PC의 수집기(<b>설치하기.bat</b>)에 넣을 수집 토큰을 발급합니다. ' +
      '토큰은 <b>한 번만 표시</b>되며, 재발급하면 이전 토큰은 바로 폐기됩니다.</div>' +
      '<div class="mrow">' +
        '<div class="mfield"><label for="mcClient">거래처</label><select id="mcClient">' +
          state.clients.map(function (c) {
            return '<option value="' + esc(c.id) + '"' + (c.id === defaultClient ? ' selected' : '') + '>' + esc(c.name) + ' · ' + MODELS[c.model].label + '</option>';
          }).join('') +
        '</select></div>' +
        '<div class="mfield meter-cfg-btn-field"><label>&nbsp;</label><button type="button" class="btn btn-primary" id="mcIssueBtn">토큰 발급 · 재발급</button></div>' +
      '</div>' +
      '<div class="meter-cfg-issued" id="mcIssued">' +
        (issued ? (
          '<p class="mc-issued-title">새 수집 토큰이 발급되었습니다 <em>— 지금만 표시됩니다</em></p>' +
          '<dl class="kv"><dt>전송 주소</dt><dd><code>' + esc(issued.webhook_url) + '</code></dd></dl>' +
          '<dl class="kv"><dt>거래처 이름</dt><dd>' + esc(issued.client_name) + '</dd></dl>' +
          '<dl class="kv"><dt>거래처 ID</dt><dd><code>' + esc(issued.client_id) + '</code></dd></dl>' +
          '<dl class="kv"><dt>수집 토큰</dt><dd><code class="mc-token">' + esc(issued.token) + '</code></dd></dl>' +
          '<div class="mc-issued-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" data-meter-copy-token>토큰 복사</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-meter-copy-config>설정값 복사</button>' +
          '</div>'
        ) : '') +
      '</div>' +
      '<h4 class="meter-cfg-sub">등록된 수집 토큰 <span>' + active.length + '개 사용 중</span></h4>' +
      '<ul class="meter-token-list">' +
        (tokens.length ? tokens.map(function (t) {
          return '<li class="' + (t.active ? '' : 'is-off') + '">' +
            '<span class="mt-client">' + esc(t.client_name || '(거래처 없음)') + '</span>' +
            '<code>' + esc(t.token_prefix) + '</code>' +
            '<span class="mt-state">' + (t.active ? '사용 중' : '폐기됨') + '</span>' +
            '<span class="mt-used">' + (t.last_used_at ? '마지막 사용 ' + meterTimeText(t.last_used_at) : '사용 기록 없음') + '</span>' +
            (t.active ? '<button type="button" class="text-btn" data-meter-revoke="' + esc(t.token_id) + '" data-client-name="' + esc(t.client_name || '') + '">폐기</button>' : '') +
          '</li>';
        }).join('') : '<li class="empty">아직 발급된 수집 토큰이 없습니다.</li>') +
      '</ul>' +
      '<p class="meter-cfg-steps"><b>현장 설치 순서</b> ① 위 토큰 복사 → ② 거래처 PC에서 <code>설치하기.bat</code> 실행 → ③ 거래처 이름 · 토큰 · 복사기 IP 입력 → ④ 카운터 보드 <b>자동 수집 현황</b>에 표시 확인</p>';

    openModal({
      title: '기기 연결 정보 · 수집 토큰',
      body: body,
      foot: '<span class="m-note">수집기는 SNMP 읽기 전용 · HTTPS 전송만 합니다.</span><button type="button" class="btn btn-ghost" data-close>닫기</button>',
      onMount: function () {
        if (issued) state.meterIssued = issued;
        var issueBtn = $('#mcIssueBtn');
        if (issueBtn) issueBtn.addEventListener('click', function () {
          var clientId = $('#mcClient').value;
          if (!clientId) return;
          var btn = this;
          btn.disabled = true;
          btn.textContent = '발급 중…';
          api('POST', '/api/meter/tokens', { json: { client_id: clientId } }).then(function (res) {
            return api('GET', '/api/meter/tokens').then(function (list) {
              renderMeterConfigModal(list.tokens || [], res);
            });
          }).catch(function (err) {
            btn.disabled = false;
            btn.textContent = '토큰 발급 · 재발급';
            toast('토큰 발급 실패: ' + err.message);
          });
        });
      }
    });
  }

  function revokeMeterToken(tokenId, clientName) {
    confirmModal('수집 토큰 폐기', '<b>' + esc(clientName || '이 거래처') + '</b>의 수집 토큰을 폐기합니다. 이 토큰을 쓰는 수집기는 다음 전송부터 거부됩니다.', '폐기', function () {
      api('DELETE', '/api/meter/tokens/' + encodeURIComponent(tokenId)).then(function () {
        return api('GET', '/api/meter/tokens').then(function (list) {
          state.meterIssued = null;
          renderMeterConfigModal(list.tokens || []);
          toast('수집 토큰을 폐기했습니다.');
        });
      }).catch(function (err) { toast('토큰 폐기 실패: ' + err.message); });
    });
  }


  /* 기기별 관리번호 설정/수정 — 1거래처 다대수(CO-015-A, CO-015-B) 대응 */
  function openDeviceManageModal(deviceId) {
    var dev = null;
    (state.meter.devices || []).forEach(function (d) { if (d.id === deviceId) dev = d; });
    if (!dev) { toast('기기 정보를 찾지 못했습니다.'); return; }
    var title = dev.linked ? (dev.client_name || dev.site || '거래처') : (dev.site || '연결 대기 기기');
    var sub = [dev.model, dev.serial || dev.ip].filter(Boolean).join(' · ');
    var client = dev.linked ? clientById(dev.client_id) : null;
    var body =
      '<p class="confirm-msg"><b>' + esc(title) + '</b> <span class="device-sub">' + esc(sub) + '</span></p>' +
      '<p class="meter-cfg-note">이 기기에만 붙는 관리번호입니다. 한 거래처에 기기가 여러 대면 <b>CO-015-A</b>, <b>CO-015-B</b>처럼 뒤에 -A, -B를 붙여 주세요.' +
        (client && client.manage_no ? ' 거래처 관리번호는 <b>' + esc(client.manage_no) + '</b>입니다.' : '') + '</p>' +
      '<div class="mfield"><label for="dmManageNo">관리번호</label>' +
      '<input id="dmManageNo" type="text" maxlength="24" autocomplete="off" spellcheck="false" value="' + esc(dev.manage_no || '') + '" placeholder="예: CO-015-A">' +
      '<span class="hint">비워 두고 저장하면 이 기기의 관리번호 배지를 숨깁니다.</span></div>' +
      '<p class="m-error" id="dmErr"></p>';
    openModal({
      title: '기기 관리번호 설정',
      body: body,
      foot: '<button type="button" class="btn btn-ghost" data-close>취소</button>' +
        '<button type="button" class="btn btn-primary" id="dmSave">저장</button>',
      onMount: function () {
        var inp = $('#dmManageNo');
        inp.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); $('#dmSave').click(); }
        });
        $('#dmSave').addEventListener('click', function () {
          var btn = this;
          var val = normalizeManageNo(inp.value);
          btn.disabled = true;
          api('PATCH', '/api/meter/devices/' + encodeURIComponent(dev.id), { json: { manage_no: val } }).then(function (res) {
            var saved = (res && res.device && typeof res.device.manage_no === 'string') ? res.device.manage_no : val;
            (state.meter.devices || []).forEach(function (d) {
              if (d.id === dev.id) { d.manage_no = saved; d.client_manage_no = (client && client.manage_no) || d.client_manage_no || ''; }
            });
            closeModal();
            renderAll();
            if (state.drawerId) renderDrawer(state.drawerId);
            toast('기기 관리번호를 ' + (saved ? saved + '로 ' : '') + '저장했습니다');
          }).catch(function (err) {
            btn.disabled = false;
            var e2 = $('#dmErr');
            if (e2) e2.textContent = (err && err.message) || '저장에 실패했습니다.';
          });
        });
      }
    });
  }

  /* =========================================================
     카운터 보드 보강 — 보기 탭(검침 표 · 토너 보급 · 수집 로그 · 월별 요약)
     토너 예상 소진(D-n) · 수집 로그 · 월별 요약 (D1 meter_logs / counters / clients)
     ========================================================= */
  var TONER_WINDOW_DAYS = 30;
  var TONER_LOW_PCT = 20;
  var TONER_SOON_DAYS = 14;
  var LOG_DELAY_HOURS = 30;
  var TONER_COLORS = [
    { key: 'K', label: '흑백' },
    { key: 'C', label: '청록' },
    { key: 'M', label: '자홍' },
    { key: 'Y', label: '노랑' }
  ];
  var LOG_FILTERS = [
    { key: 'all', label: '전체' },
    { key: 'alert', label: '경고·오류' },
    { key: 'delay', label: '지연' },
    { key: 'ok', label: '정상' }
  ];
  var counterView = 'sheet';
  var logView = {
    days: 30, filter: 'all', q: '', device: 'all', page: 1, perPage: 15,
    logs: [], total: 0, loaded: false, loading: false, error: '', cache: {}
  };

  function pctValue(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = Number(v);
    if (!isFinite(n)) return null;
    return Math.max(0, Math.min(100, n));
  }
  function logTonerVal(log, key) { return pctValue(log['toner_' + key.toLowerCase()]); }
  function logTimeMs(l) { var t = new Date(l.at).getTime(); return isFinite(t) ? t : 0; }
  function logDateLabel(at) {
    var d = new Date(at);
    if (isNaN(d.getTime())) return '날짜 없음';
    var wd = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' (' + wd + ')';
  }
  function meterUnsupportedMessage() {
    if (state.meter.needCounterPage) {
      return '카운터 보드 전용 비밀번호가 설정되어 있어 자동 수집 자료는 <a href="../counter/" style="color:var(--navy); font-weight:700; text-decoration:underline">카운터 보드(/counter/)</a>에서 볼 수 있습니다.';
    }
    return '자동 수집 API가 연결되지 않아 표시할 자료가 없습니다.';
  }

  function applyMeterHistory(res) {
    if (!res || res.ok === false) {
      state.meter.logs30 = [];
      state.meter.logs30Total = 0;
      state.meter.logs30Loaded = false;
      return;
    }
    state.meter.logs30 = res.logs || [];
    state.meter.logs30Total = Number(res.total) || state.meter.logs30.length;
    state.meter.logs30Loaded = true;
  }
  function loadMeterHistory() {
    return api('GET', '/api/meter/logs?days=' + TONER_WINDOW_DAYS + '&limit=1000').then(function (res) {
      applyMeterHistory(res);
      return res;
    }).catch(function () {
      state.meter.logs30 = [];
      state.meter.logs30Loaded = false;
      return null;
    });
  }

  /* ---------------- 보기 탭 전환 ---------------- */
  function setCounterView(name) {
    if (['sheet', 'toner', 'logs', 'monthly', 'close'].indexOf(name) < 0) name = 'sheet';
    counterView = name;
    $$('.cview').forEach(function (btn) {
      var on = btn.getAttribute('data-cview') === name;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $$('[data-cview-pane]').forEach(function (pane) {
      pane.hidden = pane.getAttribute('data-cview-pane') !== name;
    });
    if (name === 'logs' && state.meter.supported && !logView.loaded && !logView.loading) {
      loadLogView(logView.days);
      return;
    }
    renderCounterViews();
  }
  function resetCounterViews() {
    counterView = 'sheet';
    logView.days = 30; logView.filter = 'all'; logView.q = ''; logView.device = 'all';
    logView.page = 1; logView.logs = []; logView.total = 0; logView.loaded = false;
    logView.loading = false; logView.error = ''; logView.cache = {};
    var lp = $('#logPeriod'); if (lp) lp.value = '30';
    var ls = $('#logSearch'); if (ls) ls.value = '';
    $$('.cview').forEach(function (btn) {
      var on = btn.getAttribute('data-cview') === 'sheet';
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $$('[data-cview-pane]').forEach(function (pane) {
      pane.hidden = pane.getAttribute('data-cview-pane') !== 'sheet';
    });
  }
  function renderCounterViews() {
    updateTonerBadge();
    if (counterView === 'toner') renderTonerView();
    else if (counterView === 'logs') renderLogsView();
    else if (counterView === 'monthly') renderMonthlyView();
    else if (counterView === 'close') {
      if (!closeView.loading && (!closeView.loaded || closeView.month !== closeMonth())) loadSnapshots(false);
      else renderCloseView();
    }
  }

  /* ---------------- 토너 보급 · 예상 소진 D-n ---------------- */
  function analyzeTonerDevices(devices, logs) {
    var byDev = {};
    (logs || []).forEach(function (l) {
      if (l.status !== 'ok') return;
      var hasAny = false;
      TONER_COLORS.forEach(function (c) { if (logTonerVal(l, c.key) !== null) hasAny = true; });
      if (!hasAny) return;
      if (!byDev[l.device_id]) byDev[l.device_id] = [];
      byDev[l.device_id].push(l);
    });
    Object.keys(byDev).forEach(function (id) {
      byDev[id].sort(function (a, b) { return (logTimeMs(a) - logTimeMs(b)) || ((a.id || 0) - (b.id || 0)); });
    });
    var list = (devices || []).map(function (d) {
      var rows = byDev[d.id] || [];
      var colorInfo = {};
      var ratedCount = 0;
      var minDn = null, minDnColor = null, minPct = null, lowPct = false, critPct = false;
      TONER_COLORS.forEach(function (c) {
        var pts = [];
        rows.forEach(function (l) {
          var v = logTonerVal(l, c.key);
          var t = logTimeMs(l);
          if (v === null || !t) return;
          pts.push({ t: t, v: v });
        });
        var curPct = pctValue(d.toner_pct ? d.toner_pct[c.key] : null);
        if (curPct === null && pts.length) curPct = pts[pts.length - 1].v;
        var info = {
          key: c.key, label: c.label, pct: curPct, state: 'collecting', dn: null, daysLeft: null,
          rate: null, spanDays: 0, readings: pts.length, delta: 0
        };
        if (curPct === null) { info.state = 'na'; colorInfo[c.key] = info; return; }
        if (pts.length >= 2 && rows.length >= 3) {
          /* 마지막 토너 교체(잔량 증가) 이후 구간만 일평균 계산에 쓴다 */
          var start = 0;
          for (var i = 1; i < pts.length; i++) {
            if (pts[i].v > pts[i - 1].v + 2) start = i;
          }
          var seg = pts.slice(start);
          if (seg.length >= 2) {
            var spanDays = (seg[seg.length - 1].t - seg[0].t) / 86400000;
            info.spanDays = spanDays;
            var lastPct = seg[seg.length - 1].v;
            info.pct = lastPct;
            if (spanDays >= 0.5) {
              var delta = seg[0].v - lastPct;
              if (delta > 0) {
                var rate = delta / spanDays;
                var ageDays = Math.max(0, (Date.now() - seg[seg.length - 1].t) / 86400000);
                var daysLeft = rate > 0 ? lastPct / rate - ageDays : null;
                if (daysLeft !== null && daysLeft < 0) daysLeft = 0;
                info.state = 'rated';
                info.rate = rate;
                info.delta = delta;
                info.daysLeft = daysLeft;
                info.dn = daysLeft === null ? null : Math.max(0, Math.floor(daysLeft + 1e-9));
                ratedCount++;
              } else {
                info.state = 'stable';
                info.rate = 0;
              }
            }
          }
        }
        colorInfo[c.key] = info;
        if (info.state === 'rated' && info.dn !== null && (minDn === null || info.dn < minDn)) {
          minDn = info.dn; minDnColor = c.key;
        }
        if (info.pct !== null) {
          if (minPct === null || info.pct < minPct) minPct = info.pct;
          if (info.pct <= TONER_LOW_PCT) lowPct = true;
          if (info.pct <= 10) critPct = true;
        }
      });
      var urgent = lowPct || critPct || (minDn !== null && minDn <= TONER_SOON_DAYS);
      var level = 'collecting';
      if (rows.length === 0) level = 'nodata';
      else if (urgent) level = (critPct || (minDn !== null && minDn <= 3)) ? 'crit' : 'soon';
      else if (ratedCount > 0) level = 'ok';
      var headline = '';
      if (urgent) {
        var urgentColor = null, urgentDn = null;
        TONER_COLORS.forEach(function (c) {
          var ci = colorInfo[c.key];
          if (ci.dn !== null && (urgentDn === null || ci.dn < urgentDn)) { urgentDn = ci.dn; urgentColor = c.key; }
        });
        if (urgentColor !== null) headline = urgentColor + ' D-' + urgentDn;
        else if (minPct !== null) headline = '잔량 ' + Math.round(minPct) + '%';
      } else if (minDn !== null) {
        headline = minDnColor + ' D-' + minDn;
      }
      return {
        device: d, rows: rows, readings: rows.length, colors: colorInfo, ratedCount: ratedCount,
        minDn: minDn, minDnColor: minDnColor, minPct: minPct, lowPct: lowPct, critPct: critPct,
        urgent: urgent, level: level, headline: headline
      };
    });
    list.sort(function (a, b) {
      if (a.urgent !== b.urgent) return a.urgent ? -1 : 1;
      if (a.urgent) {
        var ad = a.minDn === null ? 999 : a.minDn, bd = b.minDn === null ? 999 : b.minDn;
        if (ad !== bd) return ad - bd;
        return (a.minPct === null ? 999 : a.minPct) - (b.minPct === null ? 999 : b.minPct);
      }
      var ar = a.ratedCount > 0 ? 0 : 1, br = b.ratedCount > 0 ? 0 : 1;
      if (ar !== br) return ar - br;
      return String(a.device.client_name || a.device.site || '').localeCompare(String(b.device.client_name || b.device.site || ''));
    });
    return list;
  }

  function updateTonerBadge() {
    var badge = $('#cviewTonerBadge');
    if (!badge) return;
    if (!state.meter.supported) { badge.hidden = true; return; }
    var analysis = analyzeTonerDevices(state.meter.devices, state.meter.logs30);
    var urgent = analysis.filter(function (a) { return a.urgent; }).length;
    if (urgent > 0) {
      badge.hidden = false;
      badge.textContent = String(urgent);
      badge.classList.toggle('is-warn', !analysis.some(function (a) { return a.level === 'crit'; }));
    } else {
      badge.hidden = true;
    }
  }

  function tonerRateText(ci, readings) {
    if (ci.state === 'rated' && ci.dn !== null) {
      return '일평균 ' + ci.rate.toFixed(1) + '% 소모 · ' + (Math.round(ci.spanDays * 10) / 10) + '일간 ' + Math.round(ci.delta) + '% 감소';
    }
    if (ci.state === 'stable') return '최근 30일 잔량 변화 없음(소모 미감지)';
    if (ci.state === 'na') return '잔량 자료 없음';
    if (readings === 0) return '정상 수집 기록 없음 — 현재 잔량만 표시';
    if (readings < 3) return '이력 수집 중(' + readings + '건) — 일평균 계산 전';
    return '수집 기간이 짧아 일평균 계산 전';
  }

  function tonerCardHtml(a) {
    var d = a.device;
    var title = d.linked ? (d.client_name || d.site || '거래처') : (d.site || '연결 대기 기기');
    var sub = [d.model, d.serial || d.ip].filter(Boolean).join(' · ');
    var badgeCls, badgeText;
    if (a.level === 'crit') { badgeCls = 'is-danger'; badgeText = '소진 임박'; }
    else if (a.level === 'soon') { badgeCls = 'is-warn'; badgeText = (a.minDn !== null && a.minDn <= TONER_SOON_DAYS) ? '보급 임박' : '잔량 주의'; }
    else if (a.level === 'ok') { badgeCls = 'is-ok'; badgeText = '여유'; }
    else if (a.level === 'nodata') { badgeCls = 'is-muted'; badgeText = '이력 없음'; }
    else { badgeCls = 'is-muted'; badgeText = '이력 수집 중'; }

    var colorsHtml = TONER_COLORS.map(function (c) {
      var ci = a.colors[c.key];
      var pct = ci.pct;
      var lowCls = pct === null ? '' : (pct <= 10 ? ' is-crit' : (pct <= TONER_LOW_PCT ? ' is-low' : ''));
      var dnHtml = '–', dnCls = '';
      if (ci.state === 'rated' && ci.dn !== null) {
        dnHtml = 'D-' + ci.dn;
        if (ci.dn <= 3 || (pct !== null && pct <= 10)) dnCls = ' is-crit';
        else if (ci.dn <= TONER_SOON_DAYS || (pct !== null && pct <= TONER_LOW_PCT)) dnCls = ' is-soon';
      }
      return '<div class="tv-color tv-' + c.key.toLowerCase() + lowCls + '">' +
        '<span class="tc-name"><b>' + c.key + '</b>' + esc(c.label) + '</span>' +
        '<span class="tc-bar"><i style="width:' + (pct === null ? 0 : pct) + '%"></i></span>' +
        '<span class="tc-pct">' + (pct === null ? '–' : Math.round(pct) + '%') + '</span>' +
        '<span class="tc-dn' + dnCls + '">' + dnHtml + '</span>' +
        '<span class="tc-rate">' + esc(tonerRateText(ci, a.readings)) + '</span>' +
      '</div>';
    }).join('');

    var lastAt = d.last_ok_at || d.last_at;
    var metaBits = [(d.last_ok_at ? '마지막 정상 수집 ' : '마지막 수집 ') + meterTimeText(lastAt) + ' (' + meterAgeText(lastAt) + ')'];
    if (a.readings) metaBits.push('최근 30일 정상 수집 ' + a.readings + '건');
    if (a.headline) metaBits.push((a.urgent ? '가장 급한 색 ' : '예상 소진 ') + a.headline);

    var note;
    if (a.level === 'nodata') {
      var anyPct = TONER_COLORS.some(function (c) { return a.colors[c.key].pct !== null; });
      note = '최근 30일 정상 수집 기록이 없어 예상 소진일을 계산하지 않았습니다. ' +
        (anyPct ? '현재 잔량만 표시합니다.' : '정상 수집이 들어오면 잔량과 예상 소진일을 보여 드립니다.');
    } else if (a.readings < 3) {
      note = '이력 수집 중(' + a.readings + '건) — 일평균 소모량을 계산하려면 정상 수집이 3건 이상(12시간 이상 간격) 필요합니다. 현재 잔량만 정확히 표시합니다.';
    } else if (a.ratedCount === 0 && !a.urgent) {
      note = '최근 30일 잔량 감소가 감지되지 않아 예상 소진일을 계산하지 않았습니다.';
    } else if (a.ratedCount > 0) {
      note = '최근 30일 정상 수집 ' + a.readings + '건 기준 · 토너 교체(잔량 증가) 이후 구간만 계산했습니다.';
    } else {
      note = '최근 30일 정상 수집 ' + a.readings + '건 · 잔량 20% 이하라 소진일 계산 전에도 보급 대상으로 표시합니다.';
    }
    var cardCls = a.level === 'crit' ? ' is-urgent' : (a.level === 'soon' ? ' is-soon' : (a.level === 'ok' ? ' is-ok' : ''));
    return '<article class="tv-card' + cardCls + '" data-toner-device="' + esc(d.id) + '">' +
      '<div class="tv-card-head">' +
        '<div class="tv-title"><div class="tv-name-line"><b>' + esc(title) + '</b>' + manageBadgeHtml(deviceManageLabel(d)) + '</div><span class="tv-model">' + esc(sub) + '</span></div>' +
        '<span class="tv-badge ' + badgeCls + '">' + badgeText + '</span>' +
      '</div>' +
      '<p class="tv-meta">' + esc(metaBits.join(' · ')) + '</p>' +
      '<div class="tv-colors">' + colorsHtml + '</div>' +
      '<p class="tv-note">' + esc(note) + '</p>' +
    '</article>';
  }

  function renderTonerView() {
    var listEl = $('#tonerList');
    if (!listEl) return;
    var chipsEl = $('#tonerChips');
    var emptyEl = $('#tonerEmpty');
    var noticeEl = $('#tonerNotice');
    if (!state.meter.supported) {
      chipsEl.innerHTML = '';
      listEl.innerHTML = '';
      if (noticeEl) { noticeEl.hidden = true; noticeEl.innerHTML = ''; }
      emptyEl.hidden = false;
      emptyEl.innerHTML = meterUnsupportedMessage();
      return;
    }
    var analysis = analyzeTonerDevices(state.meter.devices, state.meter.logs30);
    var counts = { urgent: 0, low: 0, collecting: 0, total: analysis.length };
    analysis.forEach(function (a) {
      if (a.urgent) counts.urgent++;
      if (a.lowPct) counts.low++;
      if (a.level === 'collecting' || a.level === 'nodata') counts.collecting++;
    });
    chipsEl.innerHTML =
      '<span class="alert-chip ' + (counts.urgent ? 'is-danger' : 'is-ok') + '">보급 임박(20%↓·14일 내) <b>' + counts.urgent + '</b></span>' +
      '<span class="alert-chip ' + (counts.low ? 'is-warn' : 'is-ok') + '">잔량 20% 이하 <b>' + counts.low + '</b></span>' +
      '<span class="alert-chip is-ok">이력 수집 중 <b>' + counts.collecting + '</b></span>' +
      '<span class="alert-chip is-ok">전체 기기 <b>' + counts.total + '</b></span>' +
      (state.meter.loadedAt ? '<span class="meter-stamp">불러온 시각 ' + meterTimeText(state.meter.loadedAt) + '</span>' : '');
    if (noticeEl) {
      if (!state.meter.logs30Loaded && analysis.length > 0) {
        noticeEl.hidden = false;
        noticeEl.textContent = '최근 30일 수집 이력(/api/meter/logs)을 불러오지 못했습니다. 현재 잔량만 표시합니다.';
      } else {
        noticeEl.hidden = true;
        noticeEl.textContent = '';
      }
    }
    listEl.innerHTML = analysis.map(tonerCardHtml).join('');
    emptyEl.hidden = analysis.length > 0;
    emptyEl.textContent = '아직 토너 잔량을 수집한 기기가 없습니다. 자동 수집이 시작되면 여기에 표시됩니다.';
  }

  /* ---------------- 수집 로그 ---------------- */
  function logStateInfo(l) {
    var raw = String(l.status || '');
    var alertLevel = String(l.alert_level || 'ok');
    var hasMsg = !!String(l.alert_summary || '').trim();
    if (raw === 'ok') {
      if (alertLevel === 'danger' || alertLevel === 'warn' || hasMsg) {
        return { kind: 'warn', label: '경고', statusText: '정상 수집 · 경고', alert: true, cls: 'is-warn' };
      }
      return { kind: 'ok', label: '정상', statusText: '정상', alert: false, cls: 'is-ok' };
    }
    var label = raw === 'unreachable' ? '접속 불가' : raw === 'unauthorized' ? '토큰 불일치' : raw === 'error' ? '수집 오류' : (raw || '오류');
    return { kind: 'error', label: label, statusText: label, alert: true, cls: 'is-danger' };
  }
  function annotateLogDelays(logs) {
    var byDev = {};
    (logs || []).forEach(function (l) {
      if (!byDev[l.device_id]) byDev[l.device_id] = [];
      byDev[l.device_id].push(l);
    });
    Object.keys(byDev).forEach(function (id) {
      var arr = byDev[id].sort(function (a, b) { return (logTimeMs(a) - logTimeMs(b)) || ((a.id || 0) - (b.id || 0)); });
      for (var i = 1; i < arr.length; i++) {
        var gapH = (logTimeMs(arr[i]) - logTimeMs(arr[i - 1])) / 3600000;
        arr[i]._prevGapH = gapH;
        if (gapH >= LOG_DELAY_HOURS) arr[i]._delayH = gapH;
      }
    });
  }
  function clearLogCache() {
    logView.cache = {};
    logView.logs = [];
    logView.total = 0;
    logView.loaded = false;
    logView.loading = false;
    logView.error = '';
  }
  function loadLogView(days, force) {
    days = Number(days);
    if (isNaN(days)) days = 30;
    var lv = logView;
    if (!force && lv.cache[days]) {
      lv.logs = lv.cache[days].logs;
      lv.total = lv.cache[days].total;
      lv.loaded = true; lv.loading = false; lv.error = '';
      renderCounterViews();
      return Promise.resolve(lv.logs);
    }
    lv.loading = true; lv.loaded = false; lv.error = '';
    renderCounterViews();
    return api('GET', '/api/meter/logs?days=' + days + '&limit=1000').then(function (res) {
      var logs = (res && res.logs) || [];
      annotateLogDelays(logs);
      lv.cache[days] = { logs: logs, total: Number(res && res.total) || logs.length };
      lv.logs = logs;
      lv.total = Number(res && res.total) || logs.length;
      lv.loading = false; lv.loaded = true;
      renderCounterViews();
      return logs;
    }).catch(function (err) {
      lv.loading = false; lv.loaded = true; lv.logs = []; lv.total = 0;
      lv.error = (err && err.message) || '수집 로그를 불러오지 못했습니다.';
      renderCounterViews();
      return [];
    });
  }
  function syncLogDeviceOptions() {
    var sel = $('#logDevice');
    if (!sel) return;
    var lv = logView;
    var devMap = {};
    (state.meter.devices || []).forEach(function (d) {
      devMap[d.id] = { name: d.client_name || d.site || '연결 대기 기기', sub: [deviceManageLabel(d), d.serial || d.model].filter(Boolean).join(' · ') };
    });
    (lv.logs || []).forEach(function (l) {
      if (!devMap[l.device_id]) {
        var nm = l.client_name || l.dev_site || (l.device_id.indexOf('unauthorized|') === 0 ? '권한 없음 기기' : '연결 대기 기기');
        devMap[l.device_id] = { name: nm, sub: l.dev_serial || l.dev_model || '' };
      }
    });
    var ids = Object.keys(devMap).sort(function (a, b) {
      return String(devMap[a].name).localeCompare(String(devMap[b].name)) || String(a).localeCompare(String(b));
    });
    var sig = ids.join('|');
    if (sel.getAttribute('data-sig') === sig) {
      if (ids.indexOf(lv.device) < 0) lv.device = 'all';
      sel.value = lv.device;
      return;
    }
    sel.setAttribute('data-sig', sig);
    if (ids.indexOf(lv.device) < 0) lv.device = 'all';
    sel.innerHTML = '<option value="all">전체 기기</option>' + ids.map(function (id) {
      var dv = devMap[id];
      return '<option value="' + esc(id) + '"' + (lv.device === id ? ' selected' : '') + '>' +
        esc(dv.name + (dv.sub ? ' · ' + dv.sub : '')) + '</option>';
    }).join('');
    sel.value = lv.device;
  }
  function logSearchHay(l) {
    var info = logStateInfo(l);
    return [l.client_name, l.dev_site, l.dev_name, l.dev_serial, l.dev_model, l.device_id, l.host,
      l.agent_version, l.alert_summary, l.note, info.label, l.status,
      l.dev_manage_no, l.client_manage_no, logManageLabel(l)].join(' ').toLowerCase();
  }
  function logScopeLogs() {
    var q = String(logView.q || '').trim().toLowerCase();
    return (logView.logs || []).filter(function (l) {
      if (logView.device !== 'all' && l.device_id !== logView.device) return false;
      if (q && logSearchHay(l).indexOf(q) < 0) return false;
      return true;
    });
  }
  function logMatchesFilter(l, key) {
    var alert = logStateInfo(l).alert;
    var delayed = l._delayH >= LOG_DELAY_HOURS;
    if (key === 'alert') return alert;
    if (key === 'delay') return delayed;
    if (key === 'ok') return !alert && !delayed;
    return true;
  }
  function logTonerPills(l) {
    return '<div class="log-toners">' + TONER_COLORS.map(function (c) {
      var v = pctValue(l['toner_' + c.key.toLowerCase()]);
      if (v === null) return '<span class="is-na">' + c.key + ' –</span>';
      var cls = v <= 10 ? 'is-crit' : (v <= TONER_LOW_PCT ? 'is-low' : '');
      return '<span' + (cls ? ' class="' + cls + '"' : '') + '>' + c.key + ' ' + Math.round(v) + '%</span>';
    }).join('') + '</div>';
  }
  function logBadgesHtml(l) {
    var info = logStateInfo(l);
    var html = '<span class="log-badge ' + info.cls + '">' + esc(info.label) + '</span>';
    if (l._delayH >= LOG_DELAY_HOURS) html += ' <span class="log-badge is-delay">지연 +' + Math.round(l._delayH) + 'h</span>';
    return html;
  }
  function logRowHtml(l) {
    var devTitle = l.client_name || l.dev_site || (l.device_id.indexOf('unauthorized|') === 0 ? '권한 없음 기기' : '연결 대기 기기');
    var devSub = [l.dev_model || l.dev_name, l.dev_serial || l.device_id].filter(Boolean).join(' · ');
    var alertLine = l.alert_summary ? '<span class="log-alert">⚠ ' + esc(l.alert_summary) + '</span>' : '';
    var noteLine = (l.note && l.note !== l.alert_summary) ? '<span class="log-note">' + esc(l.note) + '</span>' : '';
    return '<tr>' +
      '<td><span class="log-main">' + meterTimeText(l.at) + '</span></td>' +
      '<td><span class="log-main">' + esc(devTitle) + manageBadgeHtml(logManageLabel(l), 'manage-badge--sm') + '</span><span class="log-sub">' + esc(devSub) + '</span></td>' +
      '<td>' + logBadgesHtml(l) + alertLine + noteLine + '</td>' +
      '<td class="num">' + num(l.mono) + '</td>' +
      '<td class="num">' + num(l.color) + '</td>' +
      '<td class="num"><b>' + num(l.total) + '</b></td>' +
      '<td>' + logTonerPills(l) + '</td>' +
      '<td><span class="log-agent">' + (l.agent_version ? 'v' + esc(l.agent_version) : '–') +
        (l.host ? '<span class="log-sub">' + esc(l.host) + '</span>' : '') + '</span></td>' +
      '<td><button type="button" class="btn btn-danger-ghost btn-sm log-del-btn" data-log-del="' + esc(String(l.id)) + '" aria-label="이 수집 로그 삭제">삭제</button></td>' +
    '</tr>';
  }
  function logCardHtml(l) {
    var devTitle = l.client_name || l.dev_site || (l.device_id.indexOf('unauthorized|') === 0 ? '권한 없음 기기' : '연결 대기 기기');
    var devSub = [l.dev_model || l.dev_name, l.dev_serial].filter(Boolean).join(' · ');
    var alertLine = l.alert_summary ? '<p class="log-alert" style="max-width:none">⚠ ' + esc(l.alert_summary) + '</p>' : '';
    var noteLine = (l.note && l.note !== l.alert_summary) ? '<p class="log-note" style="max-width:none">' + esc(l.note) + '</p>' : '';
    return '<article class="log-card">' +
      '<div class="log-card-top">' +
        '<div class="log-card-title"><div class="log-card-name"><b>' + esc(devTitle) + '</b>' + manageBadgeHtml(logManageLabel(l), 'manage-badge--sm') + '</div><span>' + esc(devSub) + '</span></div>' +
        '<span class="log-card-time">' + meterTimeText(l.at) + '</span>' +
      '</div>' +
      '<div style="margin-top:5px">' + logBadgesHtml(l) + '</div>' +
      alertLine + noteLine +
      '<div class="log-card-counters"><span>흑백 <b>' + num(l.mono) + '</b></span><span>컬러 <b>' + num(l.color) + '</b></span><span>합계 <b>' + num(l.total) + '</b></span>' +
        '<span>에이전트 <b>' + (l.agent_version ? 'v' + esc(l.agent_version) : '–') + '</b></span></div>' +
      '<div class="log-card-foot">' + logTonerPills(l) +
        '<button type="button" class="btn btn-danger-ghost btn-sm log-del-btn" data-log-del="' + esc(String(l.id)) + '" aria-label="이 수집 로그 삭제">삭제</button></div>' +
    '</article>';
  }
  function renderLogsPager(pages) {
    var html = '';
    html += '<button type="button" class="pg pg-arrow" data-logpage="' + (logView.page - 1) + '" aria-label="이전 페이지"' + (logView.page === 1 ? ' disabled' : '') + '>' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg></button>';
    for (var i = 1; i <= pages; i++) {
      html += '<button type="button" class="pg' + (i === logView.page ? ' is-on' : '') + '" data-logpage="' + i + '"' +
        (i === logView.page ? ' aria-current="page"' : '') + '>' + i + '</button>';
    }
    html += '<button type="button" class="pg pg-arrow" data-logpage="' + (logView.page + 1) + '" aria-label="다음 페이지"' + (logView.page === pages ? ' disabled' : '') + '>' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>';
    $('#logsPager').innerHTML = pages > 1 ? html : '';
  }
  function renderLogsView() {
    var body = $('#logsBody');
    if (!body) return;
    var lv = logView;
    var empty = $('#logsEmpty');
    var cards = $('#logsCards');
    var note = $('#logCountNote');
    var filtersBox = $('#logFilters');
    var countEl = $('#logsCount');
    if (!state.meter.supported) {
      filtersBox.innerHTML = '';
      body.innerHTML = '';
      cards.innerHTML = '';
      var sel0 = $('#logDevice');
      if (sel0) { sel0.innerHTML = '<option value="all">전체 기기</option>'; sel0.value = 'all'; }
      empty.hidden = false;
      empty.innerHTML = meterUnsupportedMessage();
      countEl.textContent = '';
      $('#logsPager').innerHTML = '';
      if (note) note.textContent = '';
      return;
    }
    syncLogDeviceOptions();
    var scope = logScopeLogs();
    var counts = { all: scope.length, alert: 0, delay: 0, ok: 0 };
    scope.forEach(function (l) {
      var a = logStateInfo(l).alert;
      var d = l._delayH >= LOG_DELAY_HOURS;
      if (a) counts.alert++;
      if (d) counts.delay++;
      if (!a && !d) counts.ok++;
    });
    filtersBox.innerHTML = LOG_FILTERS.map(function (f) {
      return '<button type="button" class="chip' + (lv.filter === f.key ? ' is-on' : '') + '" data-logfilter="' + f.key + '" aria-pressed="' + (lv.filter === f.key) + '">' +
        f.label + ' <em>' + counts[f.key] + '</em></button>';
    }).join('');

    if (lv.loading) {
      body.innerHTML = '';
      cards.innerHTML = '';
      empty.hidden = false;
      empty.textContent = '수집 로그를 불러오는 중…';
      countEl.textContent = '';
      $('#logsPager').innerHTML = '';
      if (note) note.textContent = '';
      return;
    }
    if (lv.error) {
      body.innerHTML = '';
      cards.innerHTML = '';
      empty.hidden = false;
      empty.textContent = lv.error;
      countEl.textContent = '';
      $('#logsPager').innerHTML = '';
      if (note) note.textContent = '';
      return;
    }
    var list = scope.filter(function (l) { return logMatchesFilter(l, lv.filter); });
    var pages = Math.max(1, Math.ceil(list.length / lv.perPage));
    if (lv.page > pages) lv.page = pages;
    if (lv.page < 1) lv.page = 1;
    var start = (lv.page - 1) * lv.perPage;
    var pageRows = list.slice(start, start + lv.perPage);

    empty.hidden = list.length > 0;
    empty.textContent = '조건에 맞는 수집 기록이 없습니다. 기간·기기·검색어를 바꿔 보세요.';
    var html = '';
    var cardsHtml = '';
    var lastDate = '';
    pageRows.forEach(function (l) {
      var d = new Date(l.at);
      var key = isNaN(d.getTime()) ? '–' : (d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()));
      if (key !== lastDate) {
        lastDate = key;
        var dayCount = pageRows.filter(function (x) {
          var d2 = new Date(x.at);
          return !isNaN(d2.getTime()) && (d2.getFullYear() + '-' + pad(d2.getMonth() + 1) + '-' + pad(d2.getDate())) === key;
        }).length;
        html += '<tr class="log-date-row"><td colspan="9">' + logDateLabel(l.at) + ' · ' + dayCount + '건</td></tr>';
      }
      html += logRowHtml(l);
      cardsHtml += logCardHtml(l);
    });
    body.innerHTML = html;
    cards.innerHTML = cardsHtml;
    var from = list.length ? start + 1 : 0;
    var to = Math.min(start + lv.perPage, list.length);
    countEl.innerHTML = '수집 기록 <b>' + num(list.length) + '</b>건 중 <b>' + num(from) + '–' + num(to) + '</b> 표시' +
      (lv.total > lv.logs.length ? ' · 최근 ' + num(lv.logs.length) + '건만 불러옴' : '') +
      ' · ' + (lv.days === 0 ? '전체 기간' : '최근 ' + lv.days + '일');
    renderLogsPager(pages);
    if (note) note.textContent = '지연 = 같은 기기 이전 수집과 ' + LOG_DELAY_HOURS + '시간 이상 간격';
  }

  /* ---------------- 월별 요약 ---------------- */
  function monthlySummaryList() {
    var cur = kstMonth();
    var months = state.months.slice().sort();
    var withData = months.filter(function (m) {
      if (m === cur) return true;
      return state.clients.some(function (c) {
        var row = c.counterRows ? c.counterRows[m] : null;
        return !!(row && ((row.curr_bw !== null && row.curr_bw !== undefined) || (row.curr_color !== null && row.curr_color !== undefined)));
      });
    });
    if (!withData.length) withData = [cur];
    return withData.map(function (m) {
      var rows = state.clients.map(function (c) { return calcRow(c, m); });
      var done = rows.filter(function (r) { return r.done; });
      var bw = 0, color = 0, overFee = 0, overCount = 0, revenue = 0;
      done.forEach(function (r) { bw += r.used.bw; color += r.used.color; });
      rows.forEach(function (r) {
        overFee += r.overFee || 0;
        if (r.overFee > 0) overCount++;
        revenue += r.done ? r.total : r.client.rent;
      });
      return {
        month: m, total: rows.length, done: done.length, missing: rows.length - done.length,
        bw: bw, color: color, sum: bw + color, overFee: overFee, overCount: overCount, revenue: revenue
      };
    });
  }
  function monthlyDeltaHtml(s, prevS) {
    if (!prevS || prevS.sum <= 0 || s.done === 0) return '<span class="delta flat">–</span>';
    var pct = Math.round((s.sum - prevS.sum) / prevS.sum * 1000) / 10;
    var cls = pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat';
    var arrow = pct > 0 ? '▲' : pct < 0 ? '▼' : '–';
    return '<span class="delta ' + cls + '">' + arrow + ' ' + Math.abs(pct).toFixed(0) + '%</span>';
  }
  function renderMonthlyView() {
    var kp = $('#monthlyKpis');
    if (!kp) return;
    var stats = monthlySummaryList();
    var latest = stats[stats.length - 1];
    var revNote = latest.missing ? '미입력 ' + latest.missing + '곳은 기본료 기준' : '모든 거래처 검침 완료';
    kp.innerHTML =
      '<div class="ms-kpi"><span>총 사용매수 · ' + monthLabel(latest.month) + '</span><b>' + num(latest.sum) + '<small>매</small></b>' +
        '<small>흑백 ' + num(latest.bw) + ' · 컬러 ' + num(latest.color) + ' (검침 완료 ' + latest.done + '/' + latest.total + ')</small></div>' +
      '<div class="ms-kpi is-accent"><span>청구합계 (예상)</span><b>' + num(latest.revenue) + '<small>원</small></b>' +
        '<small>VAT 별도 · ' + esc(revNote) + '</small></div>' +
      '<div class="ms-kpi"><span>초과요금</span><b>' + num(latest.overFee) + '<small>원</small></b>' +
        '<small>초과 발생 ' + latest.overCount + '곳</small></div>' +
      '<div class="ms-kpi"><span>검침 완료</span><b>' + latest.done + '<small>/ ' + latest.total + '곳</small></b>' +
        '<small>' + (latest.missing ? '미입력 ' + latest.missing + '곳' : '모두 완료') + '</small></div>';

    var chartStats = stats.slice(-6);
    var maxSum = Math.max.apply(null, chartStats.map(function (s) { return s.sum; }).concat([1]));
    $('#monthlyChart').innerHTML = chartStats.map(function (s) {
      var h = Math.max(4, Math.round(s.sum / maxSum * 110));
      return '<div class="ms-col' + (s.month === state.month ? ' is-now' : '') + (s.done ? '' : ' is-empty') + '">' +
        '<span class="ms-val">' + num(s.sum) + '매</span>' +
        '<span class="ms-bar-wrap"><span class="ms-bar" style="height:' + h + 'px"></span></span>' +
        '<span class="ms-lab">' + Number(s.month.split('-')[1]) + '월</span>' +
        '<span class="ms-sub">' + num(s.revenue) + '원</span></div>';
    }).join('');

    var rows = stats.slice().reverse();
    var bodyHtml = '';
    var cardsHtml = '';
    rows.forEach(function (s, idx) {
      var prevS = rows[idx + 1] || null;
      var dHtml = monthlyDeltaHtml(s, prevS);
      var closed = monthClosed(s.month);
      var isNow = s.month === state.month;
      bodyHtml += '<tr' + (isNow ? ' class="is-now"' : '') + '>' +
        '<td><div class="ms-month"><b>' + monthLabel(s.month) + '</b><small>' + (closed ? '마감' : '진행 중') + '</small></div></td>' +
        '<td>' + s.done + ' / ' + s.total + (s.missing ? '<span class="log-sub">미입력 ' + s.missing + '곳</span>' : '') + '</td>' +
        '<td class="num">' + num(s.bw) + '</td>' +
        '<td class="num">' + num(s.color) + '</td>' +
        '<td class="num"><b>' + num(s.sum) + '</b></td>' +
        '<td class="num">' + (s.overFee ? num(s.overFee) : '–') + '</td>' +
        '<td class="num"><span class="total-amt">' + num(s.revenue) + '</span></td>' +
        '<td class="num">' + dHtml + '</td></tr>';
      cardsHtml += '<article class="ms-card' + (isNow ? ' is-now' : '') + '">' +
        '<div class="ms-card-top"><b>' + monthLabel(s.month) + '</b><span class="delta ' + (closed ? 'flat' : 'up') + '">' + (closed ? '마감' : '진행 중') + '</span></div>' +
        '<div class="ms-card-grid">' +
          '<span>사용매수 <b>' + num(s.sum) + '매</b> (흑 ' + num(s.bw) + ' / 컬러 ' + num(s.color) + ')</span>' +
          '<span>검침 <b>' + s.done + ' / ' + s.total + '</b></span>' +
          '<span>초과요금 <b>' + (s.overFee ? num(s.overFee) + '원' : '–') + '</b></span>' +
          '<span>청구합계 <b>' + num(s.revenue) + '원</b> ' + (prevS ? dHtml : '') + '</span>' +
        '</div></article>';
    });
    $('#monthlyBody').innerHTML = bodyHtml;
    $('#monthlyCards').innerHTML = cardsHtml;
    $('#monthlyNote').innerHTML = '사용매수는 검침을 마친 거래처의 합계이고 미입력 거래처는 사용매수에서 제외했습니다. ' +
      '청구합계는 검침 완료 거래처는 계산값, 미입력 거래처는 기본료로 잡은 예상 금액입니다(VAT 별도).';
  }

  /* =========================================================
     월 마감 스냅샷 · 시트 연동 · 수집 로그 정리 (D1 마이그레이션 004)
     - 거래처명·시트 ID·탭 이름·열 문자·정산일·단가·웹훅 URL·비밀값은 코드에 없다.
       모두 서버(D1 설정·매핑)와 사용자가 입력한 값만 사용한다.
     ========================================================= */
  var CLOSE_STATUS_LABEL = { draft: '초안', closed: '마감', billed: '청구', paid: '입금완료' };
  var PUSH_STATUS_LABEL = { not_pushed: '미전송', pending_config: '설정 필요', pushed: '전송 완료', failed: '전송 실패' };
  var closeView = { month: '', loaded: false, loading: false, error: '', snapshots: [], stats: null };
  var closeDraft = { preview: null, selectedLogId: null, forceOverwrite: false, key: '' };
  var purgeState = { days: 180, preview: null };
  var sheetModalState = { settings: null, mappings: [], mode: 'main', editing: null };

  function closeMonth() { return state.month || kstMonth(); }
  function findSnapshot(id) {
    var hit = null;
    (closeView.snapshots || []).forEach(function (s) { if (s.id === id) hit = s; });
    return hit;
  }
  function pushStatusBadge(st) {
    var cls = st === 'pushed' ? 'is-ok' : st === 'failed' ? 'is-danger' : st === 'pending_config' ? 'is-warn' : 'is-delay';
    return '<span class="log-badge ' + cls + '">' + esc(PUSH_STATUS_LABEL[st] || st || '미전송') + '</span>';
  }
  function closeStatusOptions(cur) {
    return ['draft', 'closed', 'billed', 'paid'].map(function (k) {
      return '<option value="' + k + '"' + (cur === k ? ' selected' : '') + '>' + CLOSE_STATUS_LABEL[k] + '</option>';
    }).join('');
  }
  function loadSnapshots(force) {
    var m = closeMonth();
    if (!force && closeView.loaded && closeView.month === m) { renderCloseView(); return Promise.resolve(closeView); }
    if (closeView.loading && closeView.month === m) { renderCloseView(); return Promise.resolve(closeView); }
    closeView.month = m; closeView.loading = true; closeView.loaded = false; closeView.error = '';
    renderCloseView();
    return api('GET', '/api/meter/snapshots?month=' + encodeURIComponent(m)).then(function (res) {
      closeView.snapshots = res.snapshots || [];
      closeView.stats = res.stats || null;
      closeView.loading = false; closeView.loaded = true; closeView.error = '';
      if (closeMonth() === m) renderCloseView();
      return closeView;
    }).catch(function (err) {
      closeView.loading = false; closeView.loaded = true; closeView.snapshots = []; closeView.stats = null;
      closeView.error = (err && err.message) || '월 마감 자료를 불러오지 못했습니다.';
      if (closeMonth() === m) renderCloseView();
      return closeView;
    });
  }
  function closeRowHtml(s) {
    var nameHtml = '<div class="client-line"><b class="client-name">' + esc(s.client_name || '거래처') + '</b>' +
      manageBadgeHtml(s.dev_manage_no || s.manage_no || s.client_manage_no, 'manage-badge--sm') + '</div>' +
      '<span class="log-sub">' + esc([s.dev_model, s.dev_serial].filter(Boolean).join(' · ') || '수동 마감') + '</span>';
    var pushHtml = pushStatusBadge(s.sheet_push_status) +
      (s.sheet_target_ref && s.sheet_push_status === 'pushed' ? '<span class="log-sub">' + esc(s.sheet_target_ref) + '</span>' : '') +
      (s.sheet_last_error && s.sheet_push_status !== 'pushed' ? '<span class="log-note">' + esc(s.sheet_last_error) + '</span>' : '');
    return '<tr data-snap="' + esc(s.id) + '">' +
      '<td>' + nameHtml + '</td>' +
      '<td><span class="log-main">' + esc(s.basis_date || '–') + '</span>' + (s.source_log_at ? '<span class="log-sub">로그 ' + esc(meterTimeText(s.source_log_at)) + '</span>' : '<span class="log-sub">직접 입력</span>') + '</td>' +
      '<td class="num"><span class="mc-flow">' + num(s.prev_bw) + ' → ' + num(s.curr_bw) + '</span><span class="log-sub">사용 ' + num(s.used_bw) + '</span></td>' +
      '<td class="num"><span class="mc-flow">' + num(s.prev_color) + ' → ' + num(s.curr_color) + '</span><span class="log-sub">사용 ' + num(s.used_color) + '</span></td>' +
      '<td class="num">' + (s.extra_fee ? num(s.extra_fee) + '원' : '–') + '</td>' +
      '<td class="num"><b class="total-amt">' + num(s.total_fee) + '원</b>' + (s.vat_included ? '<span class="log-sub">VAT 포함</span>' : '<span class="log-sub">VAT 별도</span>') + '</td>' +
      '<td><select class="mc-status-sel" data-close-status="' + esc(s.id) + '" aria-label="청구 상태">' + closeStatusOptions(s.billed_status) + '</select>' +
        (s.paid_at ? '<span class="log-sub">입금 ' + esc(String(s.paid_at).slice(0, 10)) + '</span>' : '') + '</td>' +
      '<td>' + pushHtml + '</td>' +
      '<td><div class="mc-actions"><button type="button" class="btn btn-ghost btn-sm" data-close-push="' + esc(s.id) + '">시트로 보내기</button>' +
        '<button type="button" class="btn btn-danger-ghost btn-sm" data-close-del="' + esc(s.id) + '">삭제</button></div></td>' +
    '</tr>';
  }
  function closeCardHtml(s) {
    var pushHtml = pushStatusBadge(s.sheet_push_status) +
      (s.sheet_target_ref && s.sheet_push_status === 'pushed' ? ' <span class="log-sub">' + esc(s.sheet_target_ref) + '</span>' : '') +
      (s.sheet_last_error && s.sheet_push_status !== 'pushed' ? '<p class="log-note" style="max-width:none">' + esc(s.sheet_last_error) + '</p>' : '');
    return '<article class="mc-card" data-snap="' + esc(s.id) + '">' +
      '<div class="mc-card-top"><div class="mc-card-title"><b>' + esc(s.client_name || '거래처') + '</b>' + manageBadgeHtml(s.dev_manage_no || s.manage_no || s.client_manage_no, 'manage-badge--sm') +
        '<span>' + esc([s.dev_model, s.dev_serial].filter(Boolean).join(' · ') || '수동 마감') + '</span></div><span class="log-card-time">기준 ' + esc(s.basis_date || '–') + '</span></div>' +
      '<div class="mc-card-grid">' +
        '<span>흑백 <b>' + num(s.prev_bw) + ' → ' + num(s.curr_bw) + '</b> (사용 ' + num(s.used_bw) + ')</span>' +
        '<span>컬러 <b>' + num(s.prev_color) + ' → ' + num(s.curr_color) + '</b> (사용 ' + num(s.used_color) + ')</span>' +
        '<span>초과요금 <b>' + (s.extra_fee ? num(s.extra_fee) + '원' : '–') + '</b></span>' +
        '<span>청구합계 <b>' + num(s.total_fee) + '원</b> ' + (s.vat_included ? 'VAT 포함' : 'VAT 별도') + '</span>' +
      '</div>' +
      '<div class="mc-card-row"><label class="sr-only" for="mcSt_' + esc(s.id) + '">청구 상태</label>' +
        '<select id="mcSt_' + esc(s.id) + '" class="mc-status-sel" data-close-status="' + esc(s.id) + '" aria-label="청구 상태">' + closeStatusOptions(s.billed_status) + '</select>' +
        '<div class="mc-actions"><button type="button" class="btn btn-ghost btn-sm" data-close-push="' + esc(s.id) + '">시트로 보내기</button>' +
        '<button type="button" class="btn btn-danger-ghost btn-sm" data-close-del="' + esc(s.id) + '">삭제</button></div></div>' +
      '<div class="mc-card-push">' + pushHtml + '</div>' +
    '</article>';
  }
  function renderCloseView() {
    var kp = $('#closeStats');
    if (!kp) return;
    var m = closeMonth();
    var labelEl = $('#closeMonthLabel');
    if (labelEl) labelEl.textContent = monthLabel(m) + ' 마감 현황';
    var hintEl = $('#closeMonthHint');
    if (hintEl) hintEl.textContent = '위의 [검침 월]을 바꾸면 그 달의 마감 현황을 봅니다. · 기록을 만들 때 기준 날짜는 직접 지정합니다.';
    var body = $('#closeBody'), cards = $('#closeCards'), empty = $('#closeEmpty'), note = $('#closeNote');
    if (!body) return;
    if (closeView.loading) {
      kp.innerHTML = '';
      body.innerHTML = ''; cards.innerHTML = '';
      empty.hidden = false; empty.textContent = '월 마감 자료를 불러오는 중…';
      if (note) note.textContent = '';
      return;
    }
    if (closeView.error) {
      kp.innerHTML = '';
      body.innerHTML = ''; cards.innerHTML = '';
      empty.hidden = false; empty.textContent = closeView.error;
      if (note) note.textContent = '';
      return;
    }
    var st = closeView.stats || { count: 0, total_fee: 0, extra_fee: 0, used_bw: 0, used_color: 0, used_total: 0, bw_ratio: null, color_ratio: null, paid_count: 0, unpaid_count: 0, amount_unpaid: 0, status_counts: {}, push_counts: {} };
    var pc = st.push_counts || {};
    var sc = st.status_counts || {};
    var ratioHtml = st.used_total > 0
      ? '<div class="mc-ratio" aria-hidden="true"><span class="mc-ratio-bw" style="width:' + (st.bw_ratio || 0) + '%"></span><span class="mc-ratio-color" style="width:' + (st.color_ratio || 0) + '%"></span></div>'
      : '';
    kp.innerHTML =
      '<div class="ms-kpi is-accent"><span>총 청구액 · ' + monthLabel(m) + '</span><b>' + num(st.total_fee) + '<small>원</small></b>' +
        '<small>입금 완료 ' + num(st.paid_count) + '건 · 미수 ' + num(st.unpaid_count) + '건 (미수 ' + num(st.amount_unpaid || 0) + '원)</small></div>' +
      '<div class="ms-kpi"><span>흑백 사용</span><b>' + num(st.used_bw) + '<small>매</small></b>' +
        '<small>비중 ' + (st.bw_ratio === null ? '–' : st.bw_ratio.toFixed(1) + '%') + '</small></div>' +
      '<div class="ms-kpi"><span>컬러 사용</span><b>' + num(st.used_color) + '<small>매</small></b>' +
        '<small>비중 ' + (st.color_ratio === null ? '–' : st.color_ratio.toFixed(1) + '%') + '</small>' + ratioHtml + '</div>' +
      '<div class="ms-kpi"><span>초과요금 합계</span><b>' + num(st.extra_fee) + '<small>원</small></b>' +
        '<small>스냅샷 ' + num(st.count) + '건 · 마감 ' + num(sc.closed || 0) + ' · 청구 ' + num(sc.billed || 0) + '</small></div>' +
      '<div class="ms-kpi"><span>시트 전송</span><b>' + num(pc.pushed || 0) + '<small> / ' + num(st.count) + '건</small></b>' +
        '<small>미전송 ' + num(pc.not_pushed || 0) + ' · 설정 필요 ' + num(pc.pending_config || 0) + ' · 실패 ' + num(pc.failed || 0) + '</small></div>';
    var list = closeView.snapshots || [];
    empty.hidden = list.length > 0;
    if (!list.length) empty.textContent = '이 달의 월 마감 스냅샷이 없습니다. ＋ 월 마감 스냅샷으로 그 달 마감을 저장해 보세요.';
    body.innerHTML = list.map(closeRowHtml).join('');
    cards.innerHTML = list.map(closeCardHtml).join('');
    if (note) note.innerHTML = '월 마감 스냅샷은 수집 로그와 별도로 보관되므로 <b>수집 로그를 삭제하거나 오래된 로그를 정리해도 그대로 남습니다.</b> 청구합계·초과요금은 거래처의 기본료·기본매수·초과단가로 계산했고, 스냅샷을 만들 때 수정할 수 있습니다.';
  }
  function pushSnapshot(id) {
    var snap = findSnapshot(id);
    if (!snap) { toast('스냅샷을 찾지 못했습니다.'); return; }
    api('POST', '/api/sheet-sync/push', { json: { snapshot_id: id } }).then(function (res) {
      if (res.pending_config) toast('스냅샷은 그대로 있습니다. ' + (res.message || '시트 연동 설정(웹훅 URL·공유 시크릿)을 먼저 저장해 주세요.'));
      else if (res.pushed) toast('시트로 보냈습니다' + (res.range ? ' (' + res.range + ')' : ''));
      else toast('시트 전송 결과를 확인해 주세요');
      return loadSnapshots(true);
    }).catch(function (err) {
      toast('시트 전송 실패: ' + err.message);
      loadSnapshots(true);
    });
  }
  function updateSnapshotStatus(id, status) {
    var snap = findSnapshot(id);
    var prev = snap ? snap.billed_status : '';
    api('PATCH', '/api/meter/snapshots/' + encodeURIComponent(id), { json: { billed_status: status } }).then(function () {
      toast('청구 상태를 ' + (CLOSE_STATUS_LABEL[status] || status) + '(으)로 바꿨습니다');
      return loadSnapshots(true);
    }).catch(function (err) {
      toast('상태 변경 실패: ' + err.message);
      if (snap) snap.billed_status = prev;
      renderCloseView();
    });
  }
  function deleteSnapshot(id) {
    var snap = findSnapshot(id);
    if (!snap) return;
    var locked = snap.billed_status === 'billed' || snap.billed_status === 'paid';
    confirmModal('월 마감 스냅샷 삭제', '<b>' + esc(snap.client_name || '거래처') + '</b> · ' + esc(monthLabel(snap.billing_month)) + ' 스냅샷을 삭제합니다.' +
      (locked ? '<br><b>청구·입금완료</b> 상태의 스냅샷입니다. 정말 삭제합니다.' : '') +
      '<br>수집 로그 원본은 삭제되지 않습니다.', '삭제', function () {
      var q = locked ? '?force=1' : '';
      api('DELETE', '/api/meter/snapshots/' + encodeURIComponent(id) + q).then(function () {
        closeModal();
        toast('스냅샷을 삭제했습니다');
        loadSnapshots(true);
      }).catch(function (err) { toast('삭제 실패: ' + err.message); });
    });
  }

  /* ---------------- 월 마감 스냅샷 만들기 모달 ---------------- */
  function kstTodayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function lastDateOfMonth(m) {
    var p = String(m).split('-');
    var d = new Date(Number(p[0]), Number(p[1]), 0).getDate();
    return m + '-' + pad(d);
  }
  function closeClientOptions() {
    var list = state.clients.slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    return list.map(function (c) {
      var no = clientManageLabel(c);
      return '<option value="' + esc(c.id) + '">' + esc(c.name + (no ? ' (' + no + ')' : '')) + '</option>';
    }).join('');
  }
  function closeDeviceOptions(clientId) {
    var devs = meterDevicesOfClient(clientId);
    if (!devs.length) return '<option value="">자동 수집 기기 없음 (수동 마감)</option>';
    var c = clientById(clientId);
    var sn = c ? String(c.serial || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() : '';
    devs = devs.slice().sort(function (a, b) {
      var am = sn && String(a.serial || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() === sn ? 0 : 1;
      var bm = sn && String(b.serial || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() === sn ? 0 : 1;
      return am - bm;
    });
    return devs.map(function (d) {
      var sub = [deviceManageLabel(d), d.model, d.serial].filter(Boolean).join(' · ');
      return '<option value="' + esc(d.id) + '">' + esc(sub || d.id) + '</option>';
    }).join('');
  }
  function closeDraftKey() {
    return [$('#cmClient').value, $('#cmDevice').value, $('#cmMonth').value, $('#cmDate').value].join('|');
  }
  function openCloseModal(preset) {
    preset = preset || {};
    if (!state.clients.length) { toast('거래처가 없습니다.'); return; }
    var defaultClient = preset.client_id || state.clients[0].id;
    var defaultMonth = preset.month || closeMonth();
    var defaultDate = defaultMonth === kstMonth() ? kstTodayStr() : lastDateOfMonth(defaultMonth);
    closeDraft = { preview: null, selectedLogId: null, forceOverwrite: false, key: '' };
    var body =
      '<div class="mrow">' +
        '<div class="mfield"><label for="cmClient">거래처 <em>*</em></label><select id="cmClient">' + closeClientOptions() + '</select></div>' +
        '<div class="mfield"><label for="cmDevice">기기</label><select id="cmDevice">' + closeDeviceOptions(defaultClient) + '</select></div>' +
      '</div>' +
      '<div class="mrow">' +
        '<div class="mfield"><label for="cmMonth">귀속 월 <em>*</em></label><input id="cmMonth" type="month" value="' + esc(defaultMonth) + '"></div>' +
        '<div class="mfield"><label for="cmDate">기준 날짜 <em>*</em></label><input id="cmDate" type="date" value="' + esc(defaultDate) + '"></div>' +
      '</div>' +
      '<p class="mc-hint">기준 날짜에 가까운 <b>정상 수집 로그</b>에서 카운터를 가져옵니다. <b>후보 조회</b>를 누르면 그 날짜·인접 날짜 로그와 전월값, 계산 결과를 보여 드립니다.</p>' +
      '<div class="mc-preview" id="cmPreview" hidden></div>' +
      '<p class="m-error" id="cmErr"></p>';
    openModal({
      title: '월 마감 스냅샷 만들기',
      body: body,
      foot: '<button type="button" class="btn btn-ghost" data-close>취소</button>' +
        '<button type="button" class="btn btn-ghost" id="cmPreviewBtn">후보 조회</button>' +
        '<button type="button" class="btn btn-primary" id="cmSaveBtn">스냅샷 저장만</button>' +
        '<button type="button" class="btn btn-primary" id="cmPushBtn">저장 + 시트로 보내기</button>',
      onMount: function () {
        var clientSel = $('#cmClient'), devSel = $('#cmDevice');
        clientSel.value = defaultClient;
        devSel.innerHTML = closeDeviceOptions(defaultClient);
        function invalidate() {
          if (closeDraft.key && closeDraft.key !== closeDraftKey()) {
            closeDraft.preview = null; closeDraft.selectedLogId = null; closeDraft.forceOverwrite = false;
            var pv = $('#cmPreview'); if (pv) { pv.hidden = true; pv.innerHTML = ''; }
          }
        }
        clientSel.addEventListener('change', function () { devSel.innerHTML = closeDeviceOptions(clientSel.value); invalidate(); });
        ['cmDevice', 'cmMonth', 'cmDate'].forEach(function (id) {
          var el = $('#' + id); if (el) el.addEventListener('change', invalidate);
        });
        $('#cmPreviewBtn').addEventListener('click', function () { runClosePreview(); });
        $('#cmSaveBtn').addEventListener('click', function () { saveCloseFromModal(false, this); });
        $('#cmPushBtn').addEventListener('click', function () { saveCloseFromModal(true, this); });
        var pv = $('#cmPreview');
        pv.addEventListener('input', function (e) {
          if (e.target && ['cmCurrBw', 'cmCurrColor', 'cmPrevBw', 'cmPrevColor'].indexOf(e.target.id) >= 0) updateCloseCalc();
        });
        pv.addEventListener('click', function (e) {
          var b = e.target.closest ? e.target.closest('[data-cm-log]') : null;
          if (b) selectCloseCandidate(Number(b.getAttribute('data-cm-log')));
        });
      }
    });
  }
  function closePreviewQuery() {
    var qs = 'client_id=' + encodeURIComponent($('#cmClient').value) +
      '&month=' + encodeURIComponent($('#cmMonth').value) +
      '&date=' + encodeURIComponent($('#cmDate').value);
    var dev = $('#cmDevice').value;
    if (dev) qs += '&device_id=' + encodeURIComponent(dev);
    return qs;
  }
  function runClosePreview() {
    var errEl = $('#cmErr');
    if (errEl) errEl.textContent = '';
    var clientId = $('#cmClient').value, month = $('#cmMonth').value, date = $('#cmDate').value;
    if (!clientId) { if (errEl) errEl.textContent = '거래처를 선택해 주세요.'; return Promise.resolve(null); }
    if (!/^\d{4}-\d{2}$/.test(month)) { if (errEl) errEl.textContent = '귀속 월을 선택해 주세요.'; return Promise.resolve(null); }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { if (errEl) errEl.textContent = '기준 날짜를 선택해 주세요.'; return Promise.resolve(null); }
    var btn = $('#cmPreviewBtn');
    if (btn) { btn.disabled = true; btn.textContent = '조회 중…'; }
    return api('GET', '/api/meter/snapshots/preview?' + closePreviewQuery()).then(function (res) {
      if (btn) { btn.disabled = false; btn.textContent = '후보 조회'; }
      closeDraft.preview = res;
      closeDraft.key = closeDraftKey();
      closeDraft.forceOverwrite = false;
      closeDraft.selectedLogId = res.candidate ? res.candidate.id : null;
      renderClosePreview();
      return res;
    }).catch(function (err) {
      if (btn) { btn.disabled = false; btn.textContent = '후보 조회'; }
      if (errEl) errEl.textContent = (err && err.message) || '후보 조회에 실패했습니다.';
      var pv = $('#cmPreview'); if (pv) { pv.hidden = true; pv.innerHTML = ''; }
      closeDraft.preview = null;
      return null;
    });
  }
  function closePrevSourceLabel(src) {
    if (src === 'snapshot') return '직전 월 스냅샷';
    if (src === 'counter') return '전월 카운터(counters)';
    if (src === 'client_start') return '거래처 시작 카운터';
    return '자동 없음(직접 입력)';
  }
  function renderClosePreview() {
    var pv = $('#cmPreview');
    var p = closeDraft.preview;
    if (!pv || !p) return;
    var notePrev = $('#cmNote') ? $('#cmNote').value : '';
    var cand = null;
    (p.candidates || []).forEach(function (c) { if (c.id === closeDraft.selectedLogId) cand = c; });
    if (!cand && p.candidate && p.candidate.id === closeDraft.selectedLogId) cand = p.candidate;
    var warnHtml = '';
    var seen = {};
    (p.warnings || []).concat(cand ? (cand.warnings || []) : []).forEach(function (w) {
      if (!w || seen[w.code + w.message]) return; seen[w.code + w.message] = 1;
      var cls = (w.code === 'nearest_log' || w.code === 'log_outside_month') ? 'is-info' : 'is-warn';
      warnHtml += '<li class="' + cls + '">' + esc(w.message) + '</li>';
    });
    var prevBwVal = p.prev.prev_bw !== null ? p.prev.prev_bw : 0;
    var prevColorVal = p.prev.prev_color !== null ? p.prev.prev_color : 0;
    var currBwVal = cand ? cand.mono : '';
    var currColorVal = cand ? cand.color : '';
    var fee = p.fees || {};
    var html = '';
    if (warnHtml) html += '<ul class="mc-warn-list">' + warnHtml + '</ul>';
    if (p.existing) html += '<p class="mc-existing">이 달 스냅샷이 이미 있습니다(' + esc(CLOSE_STATUS_LABEL[p.existing.billed_status] || p.existing.billed_status) + ' · ' + num(p.existing.total_fee) + '원). 저장하면 기존 스냅샷을 덮어씁니다.</p>';
    html += '<div class="mc-cand-head"><b>후보 로그</b>' + (cand ? ('<span class="log-badge ' + (cand.ok ? 'is-ok' : 'is-warn') + '">' + (cand.ok ? '정상' : '주의') + '</span>') : '<span class="log-badge is-warn">후보 없음</span>') + '</div>';
    if (p.candidates && p.candidates.length) {
      html += '<div class="mc-cands" role="listbox" aria-label="후보 로그 선택">' + p.candidates.map(function (c) {
        var on = cand && c.id === cand.id;
        var tags = [];
        if (c.is_exact) tags.push('기준일');
        if (!c.ok) tags.push('주의');
        return '<button type="button" role="option" aria-selected="' + (on ? 'true' : 'false') + '" class="mc-cand' + (on ? ' is-on' : '') + '" data-cm-log="' + c.id + '">' +
          '<b>' + esc(c.kst_date) + '</b><span>흑 ' + num(c.mono) + ' · 컬러 ' + num(c.color) + '</span>' +
          '<small>' + esc(c.status || '') + (tags.length ? ' · ' + tags.join(' · ') : '') + (c.distance_days ? ' · ' + (c.distance_days > 0 ? '+' : '') + c.distance_days + '일' : '') + '</small></button>';
      }).join('') + '</div>';
    }
    html += '<div class="mc-edit-grid">' +
      '<div class="mfield"><label for="cmPrevBw">전월 흑백</label><input id="cmPrevBw" type="number" min="0" step="1" inputmode="numeric" value="' + esc(prevBwVal) + '"></div>' +
      '<div class="mfield"><label for="cmCurrBw">당월 흑백</label><input id="cmCurrBw" type="number" min="0" step="1" inputmode="numeric" value="' + esc(currBwVal) + '"></div>' +
      '<div class="mfield"><label for="cmPrevColor">전월 컬러</label><input id="cmPrevColor" type="number" min="0" step="1" inputmode="numeric" value="' + esc(prevColorVal) + '"></div>' +
      '<div class="mfield"><label for="cmCurrColor">당월 컬러</label><input id="cmCurrColor" type="number" min="0" step="1" inputmode="numeric" value="' + esc(currColorVal) + '"></div>' +
      '</div>' +
      '<p class="mc-hint">전월값 출처: <b>' + esc(closePrevSourceLabel(p.prev.source_bw)) + '</b>' + (p.prev.source_month ? ' (' + esc(p.prev.source_month) + ')' : '') +
        ' · 기본료 ' + num(fee.base_fee) + '원 · 기본매수 흑 ' + num(fee.basic_bw) + ' / 컬러 ' + num(fee.basic_color) +
        ' · 초과단가 흑 ' + num(fee.over_bw) + '원 / 컬러 ' + num(fee.over_color) + '원</p>' +
      '<div class="mc-calc" id="cmCalc"></div>' +
      '<div class="mfield"><label for="cmNote">메모 (선택)</label><input id="cmNote" type="text" maxlength="500" placeholder="예: 이번 달 검침 마감" value="' + esc(notePrev) + '"></div>';
    pv.innerHTML = html;
    pv.hidden = false;
    updateCloseCalc();
  }
  function updateCloseCalc() {
    var el = $('#cmCalc');
    var p = closeDraft.preview;
    if (!el || !p) return;
    var fee = p.fees || {};
    var pv = function (id) { var e = $(id); return e && e.value !== '' ? Number(e.value) : NaN; };
    var pb = pv('#cmPrevBw'), cb = pv('#cmCurrBw'), pc = pv('#cmPrevColor'), cc = pv('#cmCurrColor');
    if (isNaN(pb) || isNaN(cb) || isNaN(pc) || isNaN(cc)) {
      el.innerHTML = '<span class="mc-calc-empty">전월·당월 카운터를 숫자로 입력해 주세요.</span>';
      return;
    }
    var usedBw = Math.max(0, cb - pb), usedColor = Math.max(0, cc - pc);
    var extraBw = Math.max(0, usedBw - (fee.basic_bw || 0)) * (fee.over_bw || 0);
    var extraColor = Math.max(0, usedColor - (fee.basic_color || 0)) * (fee.over_color || 0);
    var extra = extraBw + extraColor;
    var total = (fee.base_fee || 0) + extra;
    el.innerHTML = '<span>사용 <b>흑 ' + num(usedBw) + ' · 컬러 ' + num(usedColor) + '</b></span>' +
      '<span>초과요금 <b>' + num(extra) + '원</b></span>' +
      '<span>청구합계 <b>' + num(total) + '원</b></span>' +
      '<small>' + (p.vat_included ? 'VAT 포함 설정' : 'VAT 별도') + (cb < pb || cc < pc ? ' · 당월이 전월보다 작습니다' : '') + '</small>';
  }
  function selectCloseCandidate(id) {
    var p = closeDraft.preview;
    if (!p) return;
    var hit = null;
    (p.candidates || []).forEach(function (c) { if (c.id === id) hit = c; });
    if (!hit) return;
    closeDraft.selectedLogId = id;
    closeDraft.forceOverwrite = false;
    var cb = $('#cmCurrBw'), cc = $('#cmCurrColor');
    if (cb) cb.value = hit.mono;
    if (cc) cc.value = hit.color;
    renderClosePreview();
  }
  function saveCloseFromModal(thenPush, btn) {
    var errEl = $('#cmErr');
    if (errEl) errEl.textContent = '';
    var ensure = (closeDraft.preview && closeDraft.key === closeDraftKey()) ? Promise.resolve(closeDraft.preview) : runClosePreview();
    ensure.then(function (p) {
      if (!p) return;
      var cand = null;
      (p.candidates || []).forEach(function (c) { if (c.id === closeDraft.selectedLogId) cand = c; });
      if (!cand && p.candidate && p.candidate.id === closeDraft.selectedLogId) cand = p.candidate;
      var numVal = function (id) { var e = $(id); if (!e || e.value === '') return undefined; var n = Number(e.value); return isFinite(n) ? n : undefined; };
      var body = {
        client_id: $('#cmClient').value,
        device_id: $('#cmDevice').value || '',
        billing_month: $('#cmMonth').value,
        basis_date: $('#cmDate').value,
        prev_bw: numVal('#cmPrevBw') !== undefined ? numVal('#cmPrevBw') : 0,
        prev_color: numVal('#cmPrevColor') !== undefined ? numVal('#cmPrevColor') : 0,
        note: $('#cmNote') ? $('#cmNote').value : '',
        overwrite: !!(p.existing || closeDraft.forceOverwrite)
      };
      var cbw = numVal('#cmCurrBw'), ccol = numVal('#cmCurrColor');
      if (cbw !== undefined) body.curr_bw = cbw;
      if (ccol !== undefined) body.curr_color = ccol;
      if (cand) body.source_log_id = cand.id;
      var btnSave = $('#cmSaveBtn'), btnPush = $('#cmPushBtn');
      var reEnable = function () {
        if (btnSave) { btnSave.disabled = false; btnSave.textContent = '스냅샷 저장만'; }
        if (btnPush) { btnPush.disabled = false; btnPush.textContent = '저장 + 시트로 보내기'; }
      };
      if (btnSave) { btnSave.disabled = true; if (!thenPush) btnSave.textContent = '저장 중…'; }
      if (btnPush) { btnPush.disabled = true; if (thenPush) btnPush.textContent = '저장·전송 중…'; }
      api('POST', '/api/meter/snapshots', { json: body }).then(function (saved) {
        if (!thenPush) return { saved: saved, push: null };
        return api('POST', '/api/sheet-sync/push', { json: { snapshot_id: saved.snapshot.id } }).then(function (pr) { return { saved: saved, push: pr }; });
      }).then(function (out) {
        reEnable();
        closeModal();
        setCounterView('close');
        loadSnapshots(true);
        if (!thenPush) {
          toast(out.saved.overwritten ? '월 마감 스냅샷을 덮어썼습니다' : '월 마감 스냅샷을 저장했습니다');
          return;
        }
        var pr = out.push || {};
        if (pr.pending_config) toast('스냅샷은 저장되었습니다. ' + (pr.message || '시트 연동 설정(웹훅 URL·공유 시크릿)을 먼저 저장해 주세요.'));
        else if (pr.pushed) toast('스냅샷 저장 + 시트로 보냈습니다' + (pr.range ? ' (' + pr.range + ')' : ''));
        else toast('스냅샷은 저장했지만 시트 전송 결과를 확인해 주세요');
      }).catch(function (err) {
        reEnable();
        if (err && err.status === 409 && err.data && err.data.code === 'snapshot_exists') {
          closeDraft.forceOverwrite = true;
          if (errEl) errEl.textContent = '이 달 스냅샷이 이미 있습니다. 한 번 더 누르면 덮어씁니다.';
          return;
        }
        if (err && err.status === 502) {
          closeModal();
          setCounterView('close');
          loadSnapshots(true);
          toast('스냅샷은 저장했지만 시트 전송 실패: ' + err.message);
          return;
        }
        if (errEl) errEl.textContent = (err && err.message) || '저장에 실패했습니다.';
      });
    });
  }

  /* ---------------- 시트 연동 설정 모달 ---------------- */
  function loadSheetModalData() {
    return Promise.all([
      api('GET', '/api/sheet-sync/settings'),
      api('GET', '/api/sheet-sync/mappings')
    ]).then(function (res) {
      sheetModalState.settings = (res[0] && res[0].settings) || {};
      sheetModalState.mappings = (res[1] && res[1].mappings) || [];
      return sheetModalState;
    });
  }
  function openSheetSyncModal(mode, mapping) {
    loadSheetModalData().then(function () {
      sheetModalState.mode = mode || 'main';
      sheetModalState.editing = mapping || null;
      renderSheetSyncModal();
    }).catch(function (err) { toast('시트 연동 설정을 불러오지 못했습니다: ' + err.message); });
  }
/* ==== SHEET SYNC UPGRADE v2 UI ==== */
  function mappingColsText(m) {
    return [m.date_col, m.bw_col, m.color_col, m.total_col].filter(Boolean).join(' / ');
  }
  function mappingRowModeText(m) {
    var base = m.row_mode === 'match_nearest_date' ? '같은 달 날짜 행 갱신' : '맨 아래 새 줄 추가';
    if (m.skip_request_rows) base += ' · 요청 줄 건너뜀' + (m.request_keyword ? ' (' + m.request_keyword + ')' : '');
    return base;
  }
  function mappingExtrasText(m) {
    var parts = [];
    var toner = [];
    if (m.toner_k_col) toner.push('K ' + m.toner_k_col);
    if (m.toner_y_col) toner.push('Y ' + m.toner_y_col);
    if (m.toner_m_col) toner.push('M ' + m.toner_m_col);
    if (m.toner_c_col) toner.push('C ' + m.toner_c_col);
    if (toner.length) parts.push('토너잔량 ' + toner.join(' · '));
    var usage = [];
    if (m.usage_bw_col) usage.push('흑백 ' + m.usage_bw_col);
    if (m.usage_color_col) usage.push('컬러 ' + m.usage_color_col);
    if (usage.length) parts.push('1달사용 수식 ' + usage.join(' · ') + (m.data_start_row ? ' · 시작 ' + m.data_start_row + '행' : ''));
    parts.push(mappingRowModeText(m) + (m.type_col ? ' · 구분 ' + m.type_col : ''));
    return parts.join(' · ');
  }
  function renderSheetSyncModal() {
    if (sheetModalState.mode === 'edit') { renderMappingEditModal(); return; }
    var s = sheetModalState.settings || {};
    var maps = sheetModalState.mappings || [];
    var mapRows = maps.map(function (m) {
      return '<tr>' +
        '<td><b>' + esc(m.client_name || '') + '</b>' + manageBadgeHtml(m.dev_manage_no || m.client_manage_no, 'manage-badge--sm') +
          '<span class="log-sub">' + esc([m.dev_serial, m.dev_model].filter(Boolean).join(' · ') || '기본(기기 없음)') + '</span></td>' +
        '<td><b>' + esc(m.tab_name) + '</b><span class="log-sub">' + esc(m.spreadsheet_id || '기본 스프레드시트') + '</span></td>' +
        '<td>' + (m.billing_day ? m.billing_day + '일' : '–') + '</td>' +
        '<td>' + esc(mappingColsText(m)) + '<span class="log-sub">헤더 ' + esc(String(m.header_row)) + '행' + (m.month_format ? ' · ' + esc(m.month_format) : '') + '</span>' +
          '<span class="log-sub ss-extras">' + esc(mappingExtrasText(m)) + '</span></td>' +
        '<td>' + (m.enabled ? '<span class="log-badge is-ok">사용</span>' : '<span class="log-badge is-delay">꺼짐</span>') + '</td>' +
        '<td><div class="mc-actions"><button type="button" class="btn btn-ghost btn-sm" data-map-edit="' + esc(m.id) + '">수정</button>' +
          '<button type="button" class="btn btn-danger-ghost btn-sm" data-map-del="' + esc(m.id) + '">삭제</button></div></td>' +
      '</tr>';
    }).join('');
    var body =
      '<section class="ss-sec"><h4>전역 설정</h4>' +
        '<div class="mfield"><label for="ssWebhook">웹훅 URL (Apps Script 웹 앱 URL)</label>' +
          '<input id="ssWebhook" type="url" inputmode="url" placeholder="https://script.google.com/macros/s/…/exec" value="' + esc(s.webhook_url || '') + '">' +
          '<span class="hint">https:// 로 시작하는 주소만 저장됩니다. 비워 두면 시트 전송 시 &quot;설정 필요&quot;로 저장만 됩니다.</span></div>' +
        '<div class="mrow">' +
          '<div class="mfield"><label for="ssSecret">공유 시크릿 ' + (s.webhook_secret_configured ? '<span class="ss-on">저장됨</span>' : '<span class="ss-off">미설정</span>') + '</label>' +
            '<input id="ssSecret" type="password" autocomplete="new-password" placeholder="' + (s.webhook_secret_configured ? '바꾸려면 새 값 입력 (비워 두면 유지)' : '8자 이상 · Apps Script WEBHOOK_SECRET 과 같은 값') + '">' +
            '<span class="hint">암호화(AES-GCM)해서 저장하고 화면·응답에는 다시 보여 주지 않습니다.</span></div>' +
          '<div class="mfield"><label for="ssSheetId">기본 스프레드시트 ID</label>' +
            '<input id="ssSheetId" type="text" autocomplete="off" spellcheck="false" placeholder="매핑에 ID가 없을 때 쓰는 기본 값" value="' + esc(s.default_spreadsheet_id || '') + '"></div>' +
        '</div>' +
        '<div class="mrow">' +
          '<div class="mfield"><label for="ssPushMode">기본 전송 방식</label><select id="ssPushMode">' +
            '<option value="manual"' + (s.default_push_mode !== 'auto' ? ' selected' : '') + '>수동 (포털에서 버튼으로 보내기)</option>' +
            '<option value="auto"' + (s.default_push_mode === 'auto' ? ' selected' : '') + '>자동 (월 1회 예약 호출로 일괄 마감·전송)</option>' +
          '</select><span class="hint">자동은 예약 호출(API 자동 모드)의 기본값입니다.</span></div>' +
          '<div class="mfield"><label>부가세 표시</label><label class="ss-check"><input id="ssVat" type="checkbox"' + (s.vat_included ? ' checked' : '') + '> 스냅샷 금액에 VAT 포함으로 표시</label></div>' +
        '</div>' +
        '<div class="ss-actions"><button type="button" class="btn btn-ghost btn-sm" id="ssClearSecretBtn"' + (s.webhook_secret_configured ? '' : ' hidden') + '>저장된 시크릿 지우기</button>' +
          '<button type="button" class="btn btn-primary btn-sm" id="ssSaveBtn">전역 설정 저장</button></div>' +
        '<p class="m-error" id="ssErr"></p>' +
      '</section>' +
      '<section class="ss-sec"><div class="ss-sec-head"><h4>거래처 · 기기별 시트 매핑</h4><button type="button" class="btn btn-ghost btn-sm" id="mapAddBtn">＋ 매핑 추가</button></div>' +
        (maps.length
          ? '<div class="table-wrap ss-table-wrap"><table class="sheet-table ss-table"><thead><tr><th>거래처 · 기기</th><th>탭</th><th>기준일</th><th>열 · 기록 방식</th><th>사용</th><th>관리</th></tr></thead><tbody>' + mapRows + '</tbody></table></div>'
          : '<p class="ss-empty">아직 등록된 시트 매핑이 없습니다. <b>＋ 매핑 추가</b>로 거래처·기기의 탭 이름과 열 문자를 지정해 주세요.</p>') +
        '<p class="mc-hint">탭 이름·열 문자·정산 기준일은 모두 여기서 저장한 값만 사용합니다(코드에 고정된 값 없음).</p>' +
      '</section>';
    openModal({
      title: '시트 연동 설정',
      wide: true,
      body: body,
      foot: '<button type="button" class="btn btn-ghost" data-close>닫기</button>',
      onMount: bindSheetSyncModalMain
    });
  }
  function bindSheetSyncModalMain() {
    var saveBtn = $('#ssSaveBtn');
    if (saveBtn) saveBtn.addEventListener('click', function () {
      var errEl = $('#ssErr');
      if (errEl) errEl.textContent = '';
      var payload = {
        webhook_url: $('#ssWebhook').value.trim(),
        default_spreadsheet_id: $('#ssSheetId').value.trim(),
        default_push_mode: $('#ssPushMode').value,
        vat_included: !!$('#ssVat').checked
      };
      var sec = $('#ssSecret').value.trim();
      if (sec) payload.webhook_secret = sec;
      saveBtn.disabled = true; saveBtn.textContent = '저장 중…';
      api('PUT', '/api/sheet-sync/settings', { json: payload }).then(function (res) {
        sheetModalState.settings = res.settings || {};
        toast('시트 연동 설정을 저장했습니다');
        renderSheetSyncModal();
      }).catch(function (err) {
        saveBtn.disabled = false; saveBtn.textContent = '전역 설정 저장';
        if (errEl) errEl.textContent = (err && err.message) || '저장에 실패했습니다.';
      });
    });
    var clearBtn = $('#ssClearSecretBtn');
    if (clearBtn) clearBtn.addEventListener('click', function () {
      api('PUT', '/api/sheet-sync/settings', { json: { clear_webhook_secret: true } }).then(function (res) {
        sheetModalState.settings = res.settings || {};
        toast('저장된 공유 시크릿을 지웠습니다');
        renderSheetSyncModal();
      }).catch(function (err) { toast('시크릿 삭제 실패: ' + err.message); });
    });
    var addBtn = $('#mapAddBtn');
    if (addBtn) addBtn.addEventListener('click', function () { sheetModalState.mode = 'edit'; sheetModalState.editing = null; renderSheetSyncModal(); });
    $$('[data-map-edit]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-map-edit');
        var m = null;
        (sheetModalState.mappings || []).forEach(function (x) { if (x.id === id) m = x; });
        sheetModalState.mode = 'edit'; sheetModalState.editing = m; renderSheetSyncModal();
      });
    });
    $$('[data-map-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-map-del');
        var m = null;
        (sheetModalState.mappings || []).forEach(function (x) { if (x.id === id) m = x; });
        confirmModal('시트 매핑 삭제', '<b>' + esc(m ? m.client_name : '') + '</b>' + (m && m.tab_name ? ' · ' + esc(m.tab_name) : '') + ' 매핑을 삭제합니다. 이미 보낸 시트 값은 그대로 남습니다.', '삭제', function () {
          api('DELETE', '/api/sheet-sync/mappings/' + encodeURIComponent(id)).then(function () {
            closeModal();
            toast('매핑을 삭제했습니다');
            openSheetSyncModal('main');
          }).catch(function (err) { toast('매핑 삭제 실패: ' + err.message); });
        });
      });
    });
  }
  function renderMappingEditModal() {
    var m = sheetModalState.editing || {};
    var clientId = m.client_id || (state.clients.length ? state.clients[0].id : '');
    var rowMode = m.row_mode === 'match_nearest_date' ? 'match_nearest_date' : 'append_always';
    var skipReq = m.id ? !!m.skip_request_rows : false;
    var reqKw = m.id ? (m.request_keyword === undefined || m.request_keyword === null ? '요청' : m.request_keyword) : '';
    var body =
      '<section class="ss-sec">' +
        '<h4>거래처 · 탭</h4>' +
        '<div class="mrow">' +
          '<div class="mfield"><label for="mpClient">거래처 <em>*</em></label><select id="mpClient">' + closeClientOptions() + '</select></div>' +
          '<div class="mfield"><label for="mpDevice">기기</label><select id="mpDevice">' + closeDeviceOptions(clientId) + '</select></div>' +
        '</div>' +
        '<div class="mrow">' +
          '<div class="mfield"><label for="mpTab">시트 탭 이름 <em>*</em></label><input id="mpTab" type="text" maxlength="100" placeholder="거래처 탭 이름" value="' + esc(m.tab_name || '') + '"></div>' +
          '<div class="mfield"><label for="mpSheet">스프레드시트 ID (선택)</label><input id="mpSheet" type="text" maxlength="120" autocomplete="off" spellcheck="false" placeholder="비우면 기본 스프레드시트 ID 사용" value="' + esc(m.spreadsheet_id || '') + '"></div>' +
        '</div>' +
      '</section>' +
      '<section class="ss-sec">' +
        '<h4>카운터 · 토너잔량 열</h4>' +
        '<div class="mrow mc-col-row">' +
          '<div class="mfield"><label for="mpDateCol">날짜 열 <em>*</em></label><input id="mpDateCol" type="text" maxlength="3" autocomplete="off" spellcheck="false" placeholder="열 문자" value="' + esc(m.date_col || '') + '"></div>' +
          '<div class="mfield"><label for="mpBwCol">흑백 카운터 열 <em>*</em></label><input id="mpBwCol" type="text" maxlength="3" autocomplete="off" spellcheck="false" placeholder="열 문자" value="' + esc(m.bw_col || '') + '"></div>' +
          '<div class="mfield"><label for="mpColorCol">컬러 카운터 열 <em>*</em></label><input id="mpColorCol" type="text" maxlength="3" autocomplete="off" spellcheck="false" placeholder="열 문자" value="' + esc(m.color_col || '') + '"></div>' +
          '<div class="mfield"><label for="mpTotalCol">합계 열 (선택)</label><input id="mpTotalCol" type="text" maxlength="3" autocomplete="off" spellcheck="false" placeholder="비워도 됨" value="' + esc(m.total_col || '') + '"></div>' +
        '</div>' +
        '<div class="mrow mc-col-row">' +
          '<div class="mfield"><label for="mpTonerK">토너잔량 K 열 (선택)</label><input id="mpTonerK" type="text" maxlength="3" autocomplete="off" spellcheck="false" placeholder="비워도 됨" value="' + esc(m.toner_k_col || '') + '"></div>' +
          '<div class="mfield"><label for="mpTonerY">토너잔량 Y 열 (선택)</label><input id="mpTonerY" type="text" maxlength="3" autocomplete="off" spellcheck="false" placeholder="비워도 됨" value="' + esc(m.toner_y_col || '') + '"></div>' +
          '<div class="mfield"><label for="mpTonerM">토너잔량 M 열 (선택)</label><input id="mpTonerM" type="text" maxlength="3" autocomplete="off" spellcheck="false" placeholder="비워도 됨" value="' + esc(m.toner_m_col || '') + '"></div>' +
          '<div class="mfield"><label for="mpTonerC">토너잔량 C 열 (선택)</label><input id="mpTonerC" type="text" maxlength="3" autocomplete="off" spellcheck="false" placeholder="비워도 됨" value="' + esc(m.toner_c_col || '') + '"></div>' +
        '</div>' +
        '<p class="mc-hint">카운터 열에는 누적 카운터를, 토너잔량 열에는 K·Y·M·C 잔량 %를 기록합니다. 시트에 합계 수식이 있으면 합계 열은 비워 두세요(수식 보존). 토너 열을 비우거나 그 시점 잔량이 없으면 그 칸은 건드리지 않습니다.</p>' +
      '</section>' +
      '<section class="ss-sec">' +
        '<h4>1달사용 자동 참조 수식</h4>' +
        '<div class="mrow mc-3-row">' +
          '<div class="mfield"><label for="mpUsageBw">흑백 사용량 수식 열 (선택)</label><input id="mpUsageBw" type="text" maxlength="3" autocomplete="off" spellcheck="false" placeholder="비워도 됨" value="' + esc(m.usage_bw_col || '') + '"></div>' +
          '<div class="mfield"><label for="mpUsageColor">컬러 사용량 수식 열 (선택)</label><input id="mpUsageColor" type="text" maxlength="3" autocomplete="off" spellcheck="false" placeholder="비워도 됨" value="' + esc(m.usage_color_col || '') + '"></div>' +
          '<div class="mfield"><label for="mpDataStart">데이터 시작 행 (선택)</label><input id="mpDataStart" type="number" min="1" max="10000" step="1" inputmode="numeric" placeholder="비우면 헤더 행 + 1" value="' + esc(m.data_start_row ? m.data_start_row : '') + '"></div>' +
        '</div>' +
        '<p class="mc-hint">이 열에 <b>직전 숫자 행을 자동으로 찾아 빼는 수식(IFERROR 포함)</b>을 기록합니다. 중간에 요청 줄이 몇 줄 끼어 바로 위 칸이 비어 있어도 그 위의 가장 가까운 숫자 행을 참조해 계산이 튀지 않습니다. 비우면 수식을 넣지 않습니다.</p>' +
      '</section>' +
      '<section class="ss-sec">' +
        '<h4>행 선택 · 요청 줄 보호</h4>' +
        '<div class="mrow">' +
          '<div class="mfield"><label for="mpRowMode">행 선택 모드</label><select id="mpRowMode">' +
            '<option value="append_always"' + (rowMode === 'append_always' ? ' selected' : '') + '>맨 아래 새 줄 추가 (안전 · 기존 줄을 덮어쓰지 않음)</option>' +
            '<option value="match_nearest_date"' + (rowMode === 'match_nearest_date' ? ' selected' : '') + '>같은 달 날짜 행 갱신 (요청 줄은 건너뜀)</option>' +
          '</select><span class="hint">맨 아래 새 줄 추가: 내용이 있는 마지막 줄 다음에 새 행을 만듭니다. 같은 기준일을 다시 보내면 맨 아래의 같은 날짜 행만 갱신합니다.</span></div>' +
          '<div class="mfield"><label for="mpTypeCol">구분 열 (선택)</label><input id="mpTypeCol" type="text" maxlength="3" autocomplete="off" spellcheck="false" placeholder="요청·정기 등이 적힌 열" value="' + esc(m.type_col || '') + '"><span class="hint">요청 줄 건너뛰기를 쓰려면 구분 열과 요청 키워드가 필요합니다.</span></div>' +
        '</div>' +
        '<div class="mrow">' +
          '<div class="mfield"><label for="mpReqKeyword">요청 키워드</label><input id="mpReqKeyword" type="text" maxlength="30" placeholder="요청" value="' + esc(reqKw) + '"><span class="hint">구분 열 값에 이 말이 있으면 요청 줄로 보고 건드리지 않습니다.</span></div>' +
          '<div class="mfield"><label>요청 줄 건너뛰기</label><label class="ss-check"><input id="mpSkipReq" type="checkbox"' + (skipReq ? ' checked' : '') + '> 구분 열에 요청 키워드가 있는 행은 건너뛰기</label></div>' +
        '</div>' +
      '</section>' +
      '<section class="ss-sec">' +
        '<h4>헤더 · 날짜 표기</h4>' +
        '<div class="mrow mc-3-row">' +
          '<div class="mfield"><label for="mpHeaderRow">헤더 행 <em>*</em></label><input id="mpHeaderRow" type="number" min="1" max="200" step="1" inputmode="numeric" value="' + esc(m.header_row || 5) + '"></div>' +
          '<div class="mfield"><label for="mpDay">정산 기준일 (선택)</label><input id="mpDay" type="number" min="1" max="31" step="1" inputmode="numeric" placeholder="1~31" value="' + esc(m.billing_day === null || m.billing_day === undefined ? '' : m.billing_day) + '"></div>' +
          '<div class="mfield"><label for="mpFormat">새 행 날짜 표기 형식 (선택)</label><input id="mpFormat" type="text" maxlength="60" placeholder="비우면 실제 날짜 값" value="' + esc(m.month_format || '') + '"></div>' +
        '</div>' +
        '<label class="ss-check"><input id="mpEnabled" type="checkbox"' + (m.enabled === false ? '' : ' checked') + '> 이 매핑 사용 (자동 모드·전송 대상에 포함)</label>' +
        '<p class="mc-hint">열 문자는 A~ZZZ. 표기 형식 토큰: YYYY·YY(연도), MM·M(월), DD·D(일), ddd(요일: 월·화…). 같은 달 행이 없거나 새 줄을 추가할 때 이 형식으로 날짜를 적습니다.</p>' +
        '<p class="m-error" id="mpErr"></p>' +
      '</section>';
    openModal({
      title: m && m.id ? '시트 매핑 수정' : '시트 매핑 추가',
      wide: true,
      body: body,
      foot: '<button type="button" class="btn btn-ghost" id="mpBackBtn">← 목록으로</button>' +
        '<button type="button" class="btn btn-primary" id="mpSaveBtn">매핑 저장</button>',
      onMount: function () {
        var cs = $('#mpClient'), ds = $('#mpDevice');
        cs.value = clientId;
        ds.innerHTML = closeDeviceOptions(clientId);
        if (m.device_id) {
          var has = false;
          Array.prototype.forEach.call(ds.options, function (o) { if (o.value === m.device_id) has = true; });
          if (has) ds.value = m.device_id;
          else {
            ds.insertAdjacentHTML('beforeend', '<option value="' + esc(m.device_id) + '">' + esc(m.device_id) + ' (기존 값)</option>');
            ds.value = m.device_id;
          }
        }
        cs.addEventListener('change', function () { ds.innerHTML = closeDeviceOptions(cs.value); });
        var rmSel = $('#mpRowMode'), skipEl = $('#mpSkipReq');
        if (rmSel && skipEl) {
          rmSel.addEventListener('change', function () {
            if (rmSel.value === 'match_nearest_date') skipEl.checked = true;
          });
        }
        $('#mpBackBtn').addEventListener('click', function () {
          sheetModalState.mode = 'main'; sheetModalState.editing = null; renderSheetSyncModal();
        });
        $('#mpSaveBtn').addEventListener('click', function () {
          var btn = this;
          var errEl = $('#mpErr');
          if (errEl) errEl.textContent = '';
          var payload = {
            client_id: cs.value,
            device_id: ds.value || '',
            spreadsheet_id: $('#mpSheet').value.trim(),
            tab_name: $('#mpTab').value.trim(),
            billing_day: $('#mpDay').value === '' ? null : Number($('#mpDay').value),
            date_col: $('#mpDateCol').value.trim().toUpperCase(),
            bw_col: $('#mpBwCol').value.trim().toUpperCase(),
            color_col: $('#mpColorCol').value.trim().toUpperCase(),
            total_col: $('#mpTotalCol').value.trim().toUpperCase(),
            toner_k_col: $('#mpTonerK').value.trim().toUpperCase(),
            toner_y_col: $('#mpTonerY').value.trim().toUpperCase(),
            toner_m_col: $('#mpTonerM').value.trim().toUpperCase(),
            toner_c_col: $('#mpTonerC').value.trim().toUpperCase(),
            usage_bw_col: $('#mpUsageBw').value.trim().toUpperCase(),
            usage_color_col: $('#mpUsageColor').value.trim().toUpperCase(),
            data_start_row: $('#mpDataStart').value === '' ? 0 : Number($('#mpDataStart').value),
            row_mode: $('#mpRowMode').value,
            type_col: $('#mpTypeCol').value.trim().toUpperCase(),
            skip_request_rows: !!$('#mpSkipReq').checked,
            request_keyword: $('#mpReqKeyword').value.trim(),
            header_row: Number($('#mpHeaderRow').value),
            month_format: $('#mpFormat').value.trim(),
            enabled: !!$('#mpEnabled').checked
          };
          if (m && m.id) payload.id = m.id;
          var colRe = /^[A-Z]{1,3}$/;
          var optCols = [['합계 열', payload.total_col], ['토너잔량 K 열', payload.toner_k_col], ['토너잔량 Y 열', payload.toner_y_col], ['토너잔량 M 열', payload.toner_m_col], ['토너잔량 C 열', payload.toner_c_col], ['흑백 사용량 수식 열', payload.usage_bw_col], ['컬러 사용량 수식 열', payload.usage_color_col], ['구분 열', payload.type_col]];
          if (!payload.tab_name) { if (errEl) errEl.textContent = '시트 탭 이름을 입력해 주세요.'; return; }
          if (!colRe.test(payload.date_col) || !colRe.test(payload.bw_col) || !colRe.test(payload.color_col)) {
            if (errEl) errEl.textContent = '날짜·흑백·컬러 열은 A~ZZZ 형식의 열 문자로 입력해 주세요.'; return;
          }
          for (var oc = 0; oc < optCols.length; oc++) {
            if (optCols[oc][1] && !colRe.test(optCols[oc][1])) { if (errEl) errEl.textContent = optCols[oc][0] + '은(는) A~ZZZ 형식으로 입력해 주세요.'; return; }
          }
          if (!payload.header_row || payload.header_row < 1) { if (errEl) errEl.textContent = '헤더 행은 1 이상의 정수여야 합니다.'; return; }
          if (payload.data_start_row && (!isFinite(payload.data_start_row) || Math.floor(payload.data_start_row) !== payload.data_start_row || payload.data_start_row <= payload.header_row)) {
            if (errEl) errEl.textContent = '데이터 시작 행은 헤더 행(' + payload.header_row + ')보다 아래 줄의 정수여야 합니다.'; return;
          }
          if (payload.skip_request_rows && !payload.type_col) { if (errEl) errEl.textContent = '요청 줄 건너뛰기를 쓰려면 구분 열을 입력해 주세요. (건너뛰기를 끄면 구분 열 없이 저장됩니다)'; return; }
          if (payload.skip_request_rows && !payload.request_keyword) { if (errEl) errEl.textContent = '요청 줄 건너뛰기를 쓰려면 요청 키워드를 입력해 주세요.'; return; }
          btn.disabled = true; btn.textContent = '저장 중…';
          api('PUT', '/api/sheet-sync/mappings', { json: payload }).then(function () {
            toast('시트 매핑을 저장했습니다');
            return loadSheetModalData();
          }).then(function () {
            sheetModalState.mode = 'main'; sheetModalState.editing = null;
            renderSheetSyncModal();
          }).catch(function (err) {
            btn.disabled = false; btn.textContent = '매핑 저장';
            if (errEl) errEl.textContent = (err && err.message) || '저장에 실패했습니다.';
          });
        });
      }
    });
  }

  /* ---------------- 수집 로그 삭제 · 오래된 로그 정리 ---------------- */
  function deleteLog(logId) {
    var log = null;
    (logView.logs || []).forEach(function (l) { if (String(l.id) === String(logId)) log = l; });
    var when = log ? meterTimeText(log.at) : '';
    var who = log ? (log.client_name || log.dev_site || '연결 대기 기기') : '';
    confirmModal('수집 로그 삭제', '<b>' + esc(who) + '</b> ' + esc(when) + ' 수집 로그 1건을 삭제합니다.<br>월 마감 스냅샷은 삭제되지 않습니다.', '삭제', function () {
      api('DELETE', '/api/meter/logs/' + encodeURIComponent(logId)).then(function (res) {
        closeModal();
        toast('수집 로그 1건을 삭제했습니다' + (res && res.snapshots_kept ? ' · 스냅샷 ' + res.snapshots_kept + '건 유지' : ''));
        clearLogCache();
        loadLogView(logView.days, true);
        loadMeterStatus().then(function () { renderMeter(); renderKpis(); renderAlerts(); });
        closeView.loaded = false;
        if (state.meter.logs30Loaded) loadMeterHistory();
      }).catch(function (err) { toast('삭제 실패: ' + err.message); });
    });
  }
  function isoDateLabel(iso) {
    var t = new Date(iso);
    if (isNaN(t.getTime())) return '';
    return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate());
  }
  function purgeDaysValue() {
    var el = $('#logPurgeDays');
    var n = el ? Number(el.value) : 180;
    if (el && el.value === '') return null;
    if (!isFinite(n) || Math.floor(n) !== n || n < 1 || n > 3650) return null;
    return n;
  }
  function purgePreview() {
    var days = purgeDaysValue();
    var note = $('#logPurgeNote');
    if (days === null) {
      if (note) { note.textContent = '정리할 일수는 1~3650 사이의 정수로 입력해 주세요.'; note.classList.add('is-warn'); }
      return Promise.resolve(null);
    }
    var btn = $('#logPurgePreviewBtn');
    if (btn) { btn.disabled = true; btn.textContent = '확인 중…'; }
    return api('DELETE', '/api/meter/logs?older_than_days=' + days + '&dry_run=1').then(function (res) {
      if (btn) { btn.disabled = false; btn.textContent = '대상 미리보기'; }
      purgeState.days = days; purgeState.preview = res;
      var runBtn = $('#logPurgeRunBtn');
      if (note) {
        note.classList.remove('is-warn');
        note.innerHTML = '<b>' + days + '일</b>보다 오래된 수집 로그 <b>' + num(res.count) + '건</b>' +
          (res.count ? ' (' + esc(isoDateLabel(res.oldest_at)) + ' ~ ' + esc(isoDateLabel(res.newest_at)) + ')' : '') +
          '이 삭제 대상입니다. <b>월 마감 스냅샷은 삭제되지 않습니다.</b> (현재 스냅샷 ' + num(res.snapshots_total || 0) + '건 유지)';
      }
      if (runBtn) { runBtn.hidden = !(res.count > 0); runBtn.disabled = !(res.count > 0); }
      return res;
    }).catch(function (err) {
      if (btn) { btn.disabled = false; btn.textContent = '대상 미리보기'; }
      if (note) { note.textContent = (err && err.message) || '미리보기에 실패했습니다.'; note.classList.add('is-warn'); }
      return null;
    });
  }
  function purgeRun() {
    var p = purgeState.preview;
    if (!p || !p.count || purgeState.days !== purgeDaysValue()) { toast('먼저 삭제 대상 건수를 미리보기해 주세요.'); return; }
    var days = purgeState.days;
    confirmModal('오래된 수집 로그 정리', '<b>' + days + '일</b>보다 오래된 수집 로그 <b>' + num(p.count) + '건</b>을 삭제합니다.<br>월 마감 스냅샷은 삭제되지 않습니다. 이 작업은 되돌릴 수 없습니다.', '정리 실행', function () {
      api('DELETE', '/api/meter/logs?older_than_days=' + days + '&dry_run=0').then(function (res) {
        closeModal();
        toast('오래된 수집 로그 ' + num(res.deleted) + '건을 정리했습니다');
        purgeState.preview = null;
        var runBtn = $('#logPurgeRunBtn'); if (runBtn) { runBtn.hidden = true; runBtn.disabled = true; }
        var note = $('#logPurgeNote');
        if (note) { note.classList.remove('is-warn'); note.innerHTML = '오래된 수집 로그 ' + num(res.deleted) + '건을 정리했습니다. <b>월 마감 스냅샷은 삭제되지 않았습니다.</b>'; }
        clearLogCache();
        loadLogView(logView.days, true);
        loadMeterStatus().then(function () { renderMeter(); renderKpis(); renderAlerts(); });
        closeView.loaded = false;
        if (state.meter.logs30Loaded) loadMeterHistory();
      }).catch(function (err) { toast('정리 실패: ' + err.message); });
    });
  }

  /* =========================================================
     드로어 (거래처 상세 · 읽기 전용)
     ========================================================= */
  function renderDrawer(id) {
    var c = clientById(id);
    if (!c) return;
    var r = calcRow(c, state.month);
    var plan = planOf(c);
    var d = r.days;
    var daysCls = d !== null && d <= 45 ? 'dd-day' : '';

    var months = state.months.slice(-3);
    var vals = months.map(function (m) {
      var u = usageOf(c, m);
      return { m: m, total: u ? u.bw + u.color : null };
    });
    var maxVal = Math.max.apply(null, vals.map(function (v) { return v.total || 0; }).concat([1]));

    var chart = '<div class="mini-chart">' + vals.map(function (v) {
      var h = v.total === null ? 3 : Math.max(6, Math.round(v.total / maxVal * 74));
      return '<div class="mini-col' + (v.m === state.month ? ' is-now' : '') + '">' +
        '<span class="mini-val">' + (v.total === null ? '미입력' : num(v.total)) + '</span>' +
        '<span class="mini-bar" style="height:' + h + 'px"></span>' +
        '<span class="mini-lab">' + Number(v.m.split('-')[1]) + '월</span></div>';
    }).join('') + '</div>';

    function supplyRow(label, pct) {
      var cls = pct <= 15 ? 'crit' : pct <= 35 ? 'low' : '';
      return '<div class="supply-row"><span>' + label + '</span><b>' + pct + '%</b>' +
        '<span class="supply-bar"><i class="' + cls + '" style="width:' + pct + '%"></i></span></div>';
    }

    var html = '' +
      '<div class="drawer-head">' +
      '<div><div class="drawer-title-line"><h3 id="drawerTitle">' + esc(c.name) + '</h3>' + manageBadgeHtml(clientManageLabel(c)) + '</div>' +
      '<div class="drawer-sub"><span class="model-badge">' + MODELS[c.model].label + '</span>' +
      '<span class="client-meta">' + esc(c.region) + '</span>' +
      (c.is_sample ? '<span class="sig sig-sample">예시</span>' : '') +
      (r.done ? '<span class="state state-done">검침 완료</span>' : '<span class="state state-miss">미입력</span>') +
      '</div></div>' +
      '<button type="button" class="drawer-close" id="drawerClose" aria-label="상세 닫기">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>' +
      '</div>' +

      '<div class="drawer-calc">' +
      '<div class="calc-item"><span>당월 카운터 (흑/컬러)</span><b>' + (r.counter ? num(r.counter.bw) + ' / ' + num(r.counter.color) : '미입력') + '</b></div>' +
      '<div class="calc-item"><span>사용매수 (흑/컬러)</span><b>' + num(r.used.bw) + ' / ' + num(r.used.color) + '</b></div>' +
      '<div class="calc-item"><span>초과요금</span><b>' + won(r.overFee) + '</b></div>' +
      '<div class="calc-item"><span>청구합계 (VAT 별도)</span><b>' + won(r.total) + '</b></div>' +
      '<p class="calc-note">기본매수 ' + num(plan.bw) + ' / ' + num(plan.color) + ' · 초과 흑백 ' + c.over_rate_bw + '원 · 컬러 ' + c.over_rate_color + '원 / 장</p>' +
      '</div>' +

      '<section class="drawer-sec"><h4>연락처</h4>' +
      '<dl class="kv"><dt>담당자</dt><dd>' + esc(c.contact || '–') + '</dd></dl>' +
      '<dl class="kv"><dt>전화</dt><dd>' + esc(c.phone || '–') + '</dd></dl>' +
      '<div class="contact-row">' +
      '<a class="contact-btn" href="tel:' + String(c.phone).replace(/[^0-9]/g, '') + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h3l1.5 4-2 1.5a12 12 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2Z"/></svg>전화</a>' +
      '<a class="contact-btn" href="sms:' + String(c.phone).replace(/[^0-9]/g, '') + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 11.5c0 4-3.8 7.2-8.5 7.2-1 0-2-.15-2.9-.42L4 20l1.3-3.6C4.2 15.1 3.5 13.4 3.5 11.5c0-4 3.8-7.2 8.5-7.2s8.5 3.2 8.5 7.2Z"/></svg>문자</a>' +
      '</div></section>' +

      '<section class="drawer-sec"><h4>계약 · 설치 정보</h4>' +
      '<dl class="kv"><dt>관리번호</dt><dd>' + (c.manage_no ? manageBadgeHtml(c.manage_no) : '–') + '</dd></dl>' +
      '<dl class="kv"><dt>시리얼 번호</dt><dd>' + esc(c.serial || '–') + '</dd></dl>' +
      '<dl class="kv"><dt>설치일</dt><dd>' + esc(c.installed || '–') + '</dd></dl>' +
      '<dl class="kv"><dt>계약 만료</dt><dd class="' + daysCls + '">' + esc(c.expiry || '–') + ' <small>' + daysLabel(d) + '</small></dd></dl>' +
      '<dl class="kv"><dt>요금제</dt><dd>' + plan.name + ' · 기본 ' + num(plan.bw) + ' / ' + num(plan.color) + '</dd></dl>' +
      '<dl class="kv"><dt>월 기본료</dt><dd>' + won(c.rent) + '</dd></dl>' +
      '</section>' +
      drawerDevicesHtml(c.id) +

      '<section class="drawer-sec"><h4>최근 3개월 사용매수 (흑+컬러)</h4>' + chart + '</section>' +

      '<section class="drawer-sec"><h4>소모품 상태</h4>' +
      supplyRow('NPG-71 블랙 토너', c.toner.k) +
      supplyRow('드럼 유닛 수명', c.toner.drum) +
      supplyRow('WT-202 폐토너통', c.toner.waste) +
      '<p class="calc-note">15% 이하이면 방문 전 교체 부품을 챙기세요.</p>' +
      '</section>' +

      (c.memo ? '<section class="drawer-sec"><h4>메모</h4><p class="calc-note" style="white-space:pre-wrap">' + esc(c.memo) + '</p></section>' : '') +

      '<section class="drawer-sec"><h4>거래처 관리</h4>' +
      '<p class="calc-note">거래처 정보 수정·삭제·추가와 자료실·ERP는 <a href="../1/" style="color:var(--navy); font-weight:700; text-decoration:underline">통합 포털(/1/)</a>에서 합니다.</p>' +
      '<div class="drawer-actions"><a class="btn btn-ghost" href="../1/">통합 포털 열기 →</a></div>' +
      '</section>';

    $('#drawerInner').innerHTML = html;
    $('#drawerClose').addEventListener('click', closeDrawer);
  }

  function openDrawer(id) {
    state.drawerId = id;
    renderDrawer(id);
    $('#drawer').hidden = false;
    $('#drawerScrim').hidden = false;
    document.body.style.overflow = 'hidden';
    var closeBtn = $('#drawerClose');
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }
  function closeDrawer() {
    state.drawerId = null;
    $('#drawer').hidden = true;
    $('#drawerScrim').hidden = true;
    document.body.style.overflow = (!document.getElementById('modalWrap').hidden) ? 'hidden' : '';
  }

  /* =========================================================
     모달
     ========================================================= */
  var modalCleanup = null;
  function openModal(opts) {
    $('#modalTitle').textContent = opts.title;
    $('#modalBody').innerHTML = opts.body || '';
    $('#modalFoot').innerHTML = opts.foot || '';
    var mEl = $('#modal');
    if (mEl) mEl.classList.toggle('is-wide', !!opts.wide);
    $('#modalWrap').hidden = false;
    document.body.style.overflow = 'hidden';
    var first = $('#modalBody input, #modalBody select, #modalBody textarea');
    if (first) setTimeout(function () { first.focus(); }, 30);
    if (typeof opts.onMount === 'function') opts.onMount();
    modalCleanup = opts.onClose || null;
  }
  function closeModal() {
    $('#modalWrap').hidden = true;
    if (!$('#drawer') || $('#drawer').hidden) document.body.style.overflow = '';
    $('#modalBody').innerHTML = '';
    $('#modalFoot').innerHTML = '';
    if (modalCleanup) { var fn = modalCleanup; modalCleanup = null; fn(); }
  }

  function confirmModal(title, message, confirmLabel, onConfirm) {
    openModal({
      title: title,
      body: '<p class="confirm-msg">' + message + '</p>',
      foot: '<button type="button" class="btn btn-ghost" data-close>취소</button>' +
        '<button type="button" class="btn btn-danger" id="confirmOk">' + esc(confirmLabel) + '</button>',
      onMount: function () {
        $('#confirmOk').addEventListener('click', function () { onConfirm(); });
      }
    });
  }

  /* ---------------- CSV 내보내기 ---------------- */
  function exportCsv() {
    var rows = filteredRows();
    var head = ['거래처명', '기종', '지역', '요금제', '기본료', '기본매수흑', '기본매수컬러',
      '전월카운터흑', '전월카운터컬러', '당월카운터흑', '당월카운터컬러', '사용흑', '사용컬러', '초과요금', '청구합계', '상태'];
    var lines = [head.join(',')];
    rows.forEach(function (c) {
      var r = calcRow(c, state.month);
      lines.push([
        '"' + c.name.replace(/"/g, '""') + '"', MODELS[c.model].label, '"' + c.region + '"', planOf(c).name,
        c.rent, planOf(c).bw, planOf(c).color,
        r.prevCounter.bw, r.prevCounter.color,
        r.counter ? r.counter.bw : '', r.counter ? r.counter.color : '',
        r.used.bw, r.used.color, r.overFee, r.total, r.done ? '완료' : '미입력'
      ].join(','));
    });
    var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = '카피온-카운터-' + state.month + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    toast(rows.length + '행을 CSV로 내려받았습니다');
  }

  /* ---------------- 전체 렌더 ---------------- */
  function renderAll() {
    renderMonthSelect();
    renderKpis();
    renderAlerts();
    renderMeter();
    renderFilters();
    renderTable();
    renderCounterViews();
  }

  /* =========================================================
     이벤트
     ========================================================= */
  function bind() {
    /* 로그인 */
    $('#gateForm').addEventListener('submit', function (e) {
      e.preventDefault();
      doLogin($('#gatePw').value);
    });
    $('#pwToggle').addEventListener('click', function () {
      var inp = $('#gatePw');
      var show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      this.setAttribute('aria-pressed', show ? 'true' : 'false');
      this.setAttribute('aria-label', show ? '비밀번호 숨기기' : '비밀번호 보기');
      inp.focus();
    });
    $('#logoutBtn').addEventListener('click', function () {
      forgetToken();
      closeDrawer();
      closeModal();
      state.clients = []; state.clientsById = {}; state.counters = {}; state.months = [];
      state.month = null;
      state.meter = { supported: false, devices: [], logs: [], logs30: [], logs30Loaded: false, logs30Total: 0, now: '', month: '', loadedAt: '' };
      resetCounterViews();
      state.meterIssued = null;
      state.drawerId = null;
      closeView = { month: '', loaded: false, loading: false, error: '', snapshots: [], stats: null };
      closeDraft = { preview: null, selectedLogId: null, forceOverwrite: false, key: '' };
      purgeState.preview = null;
      showGate('');
      toast('로그아웃했습니다');
    });
    $('#brandHome').addEventListener('click', function (e) {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    /* 월 선택 */
    $('#monthSelect').addEventListener('change', function () {
      state.month = this.value;
      state.page = 1;
      renderMonthSelect();
      renderKpis();
      renderAlerts();
      renderMeter();
      renderFilters();
      renderTable();
      updateChips();
      renderCounterViews();
      if (state.drawerId) renderDrawer(state.drawerId);
      toast(monthLabel(state.month) + (monthClosed(state.month) ? ' · 마감된 달 (읽기 전용)' : ' · 검침 진행'));
    });

    /* 검색 */
    $('#counterSearch').addEventListener('input', debounce(function () {
      state.q = this.value;
      state.page = 1;
      renderTable();
    }, 180));

    /* 클릭 위임 */
    document.addEventListener('click', function (e) {
      var cviewBtn = e.target.closest('[data-cview]');
      if (cviewBtn) { setCounterView(cviewBtn.getAttribute('data-cview')); return; }
      var logFilterBtn = e.target.closest('[data-logfilter]');
      if (logFilterBtn) { logView.filter = logFilterBtn.getAttribute('data-logfilter'); logView.page = 1; renderCounterViews(); return; }
      var logPageBtn = e.target.closest('[data-logpage]');
      if (logPageBtn) {
        var lp = parseInt(logPageBtn.getAttribute('data-logpage'), 10);
        if (!isNaN(lp)) {
          logView.page = lp;
          renderCounterViews();
          var lwrap = $('#logsTableWrap');
          if (lwrap) lwrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }
      var chip = e.target.closest('[data-status]');
      if (chip) {
        state.status = chip.getAttribute('data-status');
        state.page = 1;
        renderFilters();
        renderTable();
        return;
      }
      var mchip = e.target.closest('[data-model]');
      if (mchip) {
        state.model = mchip.getAttribute('data-model');
        state.page = 1;
        renderFilters();
        renderTable();
        return;
      }
      var fbtn = e.target.closest('[data-filter]');
      if (fbtn) {
        state.status = fbtn.getAttribute('data-filter');
        state.page = 1;
        renderFilters();
        renderTable();
        var panel = $('#panel-counter');
        if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      var pg = e.target.closest('[data-page]');
      if (pg) {
        var p = parseInt(pg.getAttribute('data-page'), 10);
        if (!isNaN(p)) {
          state.page = p;
          renderTable();
          var wrap = $('#counterTableWrap');
          if (wrap) wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }
      var dName = e.target.closest('[data-drawer]');
      if (dName) { openDrawer(dName.getAttribute('data-drawer')); return; }
      var tbtn = e.target.closest('[data-toast]');
      if (tbtn) { toast(tbtn.getAttribute('data-toast')); return; }
      var closeBtn = e.target.closest('[data-close]');
      if (closeBtn) { closeModal(); return; }
      var meterApplyBtn = e.target.closest('[data-meter-apply]');
      if (meterApplyBtn) { applyMeterDevice(meterApplyBtn.getAttribute('data-meter-apply'), false); return; }
      var logDelBtn = e.target.closest('[data-log-del]');
      if (logDelBtn) { deleteLog(logDelBtn.getAttribute('data-log-del')); return; }
      var closePushBtn = e.target.closest('[data-close-push]');
      if (closePushBtn) { pushSnapshot(closePushBtn.getAttribute('data-close-push')); return; }
      var closeDelBtn = e.target.closest('[data-close-del]');
      if (closeDelBtn) { deleteSnapshot(closeDelBtn.getAttribute('data-close-del')); return; }
      var meterManageBtn = e.target.closest('[data-meter-manage]');
      if (meterManageBtn) { openDeviceManageModal(meterManageBtn.getAttribute('data-meter-manage')); return; }
      var meterRevokeBtn = e.target.closest('[data-meter-revoke]');
      if (meterRevokeBtn) { revokeMeterToken(meterRevokeBtn.getAttribute('data-meter-revoke'), meterRevokeBtn.getAttribute('data-client-name')); return; }
      if (e.target.closest('[data-meter-copy-token]')) {
        if (state.meterIssued) copyText(state.meterIssued.token, '수집 토큰을 복사했습니다.');
        return;
      }
      if (e.target.closest('[data-meter-copy-config]')) {
        if (state.meterIssued) {
          var i2 = state.meterIssued;
          var cfgText = JSON.stringify({ site: i2.client_name, client_id: i2.client_id, webhook_url: i2.webhook_url, token: i2.token }, null, 2);
          copyText(cfgText, '수집기 설정값을 복사했습니다.');
        }
        return;
      }
    });

    /* 카운터 입력 */
    var counterPanel = $('#panel-counter');
    counterPanel.addEventListener('input', onCounterInput);
    counterPanel.addEventListener('change', function (e) {
      if (e.target.classList && e.target.classList.contains('cur-in') && state.status === 'missing') {
        renderTable();
      }
      if (e.target && e.target.getAttribute && e.target.getAttribute('data-close-status')) {
        updateSnapshotStatus(e.target.getAttribute('data-close-status'), e.target.value);
      }
    });
    counterPanel.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target.classList.contains('cur-in')) {
        e.target.blur();
      }
    });

    /* 버튼 */
    $('#exportBtn').addEventListener('click', exportCsv);
    $('#meterRefreshBtn').addEventListener('click', refreshMeter);
    $('#meterConfigBtn').addEventListener('click', openMeterConfig);

    /* 보강 보기 탭: 토너 보급 · 수집 로그 · 월별 요약 */
    var logSearchEl = $('#logSearch');
    if (logSearchEl) logSearchEl.addEventListener('input', debounce(function () {
      logView.q = this.value;
      logView.page = 1;
      renderCounterViews();
    }, 180));
    var logDeviceEl = $('#logDevice');
    if (logDeviceEl) logDeviceEl.addEventListener('change', function () {
      logView.device = this.value;
      logView.page = 1;
      renderCounterViews();
    });
    var logPeriodEl = $('#logPeriod');
    if (logPeriodEl) logPeriodEl.addEventListener('change', function () {
      logView.days = Number(this.value);
      logView.page = 1;
      loadLogView(logView.days);
    });
    var tonerRefreshBtn = $('#tonerRefreshBtn');
    if (tonerRefreshBtn) tonerRefreshBtn.addEventListener('click', refreshMeter);
    var logsRefreshBtn = $('#logsRefreshBtn');
    if (logsRefreshBtn) logsRefreshBtn.addEventListener('click', refreshMeter);
    var closeRefreshBtn = $('#closeRefreshBtn');
    if (closeRefreshBtn) closeRefreshBtn.addEventListener('click', function () { loadSnapshots(true); });
    var closeCreateBtn = $('#closeCreateBtn');
    if (closeCreateBtn) closeCreateBtn.addEventListener('click', function () { openCloseModal(); });
    var sheetSyncSettingsBtn = $('#sheetSyncSettingsBtn');
    if (sheetSyncSettingsBtn) sheetSyncSettingsBtn.addEventListener('click', function () { openSheetSyncModal('main'); });
    var logPurgePreviewBtn = $('#logPurgePreviewBtn');
    if (logPurgePreviewBtn) logPurgePreviewBtn.addEventListener('click', purgePreview);
    var logPurgeRunBtn = $('#logPurgeRunBtn');
    if (logPurgeRunBtn) logPurgeRunBtn.addEventListener('click', purgeRun);
    var logPurgeDays = $('#logPurgeDays');
    if (logPurgeDays) logPurgeDays.addEventListener('input', function () {
      purgeState.preview = null;
      var rb = $('#logPurgeRunBtn'); if (rb) { rb.hidden = true; rb.disabled = true; }
    });

    /* 모달 / 드로어 닫기 */
    $('#modalClose').addEventListener('click', closeModal);
    /* 모달 바깥(백드롭) 클릭으로는 닫지 않는다 — 실수로 누르면 보던·쓰던 내용이 사라지므로
       닫기는 ×(modalClose) · 닫기/취소 버튼 · ESC · 저장 완료 시에만 한다 */
    $('#drawerScrim').addEventListener('click', closeDrawer);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!$('#modalWrap').hidden) closeModal();
        else if (!$('#drawer').hidden) closeDrawer();
      }
    });
  }

  /* ---------------- 시작 ---------------- */
  function init() {
    var d = new Date();
    var days = ['일', '월', '화', '수', '목', '금', '토'];
    $('#todayLabel').textContent = d.getFullYear() + '. ' + (d.getMonth() + 1) + '. ' + d.getDate() + ' (' + days[d.getDay()] + ')';
    bind();
    $('#app').hidden = true;
    $('#gate').hidden = false;
    var stored = readStoredToken();
    if (!stored.token) return;
    setGateBusy(true);
    checkSession(stored.token).then(function (res) {
      if (res.ok) {
        token = stored.token;
        tokenStore = stored.key;
        return loadAll().then(function () {
          setGateBusy(false);
          openApp(true);
        });
      }
      setGateBusy(false);
      if (res.status === 401) {
        /* 토큰 자체가 무효·만료 */
        try { localStorage.removeItem(stored.key); } catch (e) { /* ignore */ }
        showGate('');
      } else if (res.status === 403) {
        /* 토큰은 살아 있지만 이 페이지 전용 비밀번호가 필요하다 — 다른 페이지 토큰은 지우지 않는다 */
        showGate('카운터 보드 전용 비밀번호로 로그인해 주세요.');
      } else {
        showGate('서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.');
      }
    }).catch(function () {
      setGateBusy(false);
      showGate('서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
