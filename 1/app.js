/* =========================================================
   카피온 통합 포털 (/1) — v2 (실서버 연결)
   Cloudflare Workers + D1 + R2 · 바닐라 JS · 외부 라이브러리 없음
   ========================================================= */
(function () {
  'use strict';

  var API_BASE = 'https://copyon-portal-api.ahacyber.workers.dev';
  var TOKEN_KEY = 'copyon_portal_token';
  var token = '';
  try { token = localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { token = ''; }

  /* ---------------- 기본 상수 ---------------- */
  var MODELS = {
    'c5550i': { label: 'C5550i', full: 'iR ADV C5550i' },
    'c5560i': { label: 'C5560i', full: 'iR ADV C5560i' },
    'dx-c5750i': { label: 'DX C5750i', full: 'iR ADV DX C5750i' },
    'dx-c5760i': { label: 'DX C5760i', full: 'iR ADV DX C5760i' }
  };

  /* 요금제: 포함 매수. 기본료는 기종×요금제 표(3년 약정·VAT 별도) */
  var PLANS = {
    basic: { name: '기본', bw: 3000, color: 300 },
    popular: { name: '인기', bw: 5000, color: 500 },
    biz: { name: '비즈니스', bw: 7000, color: 1000 }
  };
  var PRICING = {
    'c5550i': { basic: 100000, popular: 120000, biz: 140000 },
    'c5560i': { basic: 110000, popular: 130000, biz: 150000 },
    'dx-c5750i': { basic: 110000, popular: 130000, biz: 150000 },
    'dx-c5760i': { basic: 120000, popular: 140000, biz: 160000 }
  };
  var OVER_BW = 10;      /* 흑백 장당 10원 (기본값) */
  var OVER_COLOR = 100;  /* 컬러 장당 100원 (기본값) */
  var COST_BW = 6.4;     /* 소모품 원가 추정: 흑백 장당 */
  var COST_COLOR = 52;   /* 소모품 원가 추정: 컬러 장당 */
  var TODAY = new Date();

  /* ---------------- 자료실 분류 ---------------- */
  var DOC_CATS = {
    all: { label: '전체' },
    '드라이버': { label: '드라이버' },
    '매뉴얼': { label: '매뉴얼' },
    '양식': { label: '견적·계약 양식' },
    '기타': { label: '점검표·기타' }
  };
  var CAT_ORDER = { '드라이버': 1, '매뉴얼': 2, '양식': 3, '기타': 4 };
  var MAX_DIRECT_BYTES = Math.floor(4.9 * 1024 * 1024 * 1024);    /* 파일당 최대 4.9GB (4.9GiB = 5,261,334,937B, R2 Presigned PUT 직접 업로드) */
  var R2_LIMIT_BYTES = 9 * 1024 * 1024 * 1024;      /* 무료 10GB 한도 보호용 9GiB 하드캡 */
  var CAP_MESSAGE = '무료 10GB 한도 보호를 위해 9GB 초과 업로드를 차단했습니다.';
  var activeUploadXhr = null;
  var uploadBusy = false;   /* 자료실 파일 업로드(준비·전송·등록 확인) 진행 중 여부 */
  var uploadSeq = 0;        /* 업로드 세대 번호 — 취소·닫기 때 증가시켜 지연 응답을 무시한다 */

  var STOCK = [
    { code: 'NPG-71 K', name: '토너 블랙', have: 6, need: 8, unit: '개' },
    { code: 'NPG-71 C', name: '토너 시안', have: 3, need: 6, unit: '개' },
    { code: 'NPG-71 M', name: '토너 마젠타', have: 2, need: 6, unit: '개' },
    { code: 'NPG-71 Y', name: '토너 옐로', have: 4, need: 6, unit: '개' },
    { code: 'NPG-71 Drum', name: '드럼 유닛', have: 1, need: 4, unit: '개' },
    { code: 'WT-202', name: '폐토너통', have: 5, need: 6, unit: '개' }
  ];

  var REMOTE_TOOLS = {
    chrome: {
      name: '크롬 원격 데스크톱',
      steps: ['크롬에서 remotedesktop.google.com/support 접속', "'원격 지원 받기'에서 '코드 생성' 누르기", '화면에 나온 12자리 코드를 문자로 회신']
    },
    anydesk: {
      name: 'AnyDesk',
      steps: ['anydesk.com/ko/downloads 에서 AnyDesk 설치', '실행 후 화면의 9자리 주소를 확인', '9자리 주소를 문자로 회신']
    },
    teamviewer: {
      name: 'TeamViewer',
      steps: ['teamviewer.com/ko/download/ 에서 QuickSupport 실행', 'ID와 비밀번호가 표시되면 그대로 확인', 'ID·비밀번호를 문자로 회신']
    }
  };

  /* ---------------- 상태 ---------------- */
  var state = {
    tab: 'counter',
    month: null,
    status: 'all',
    model: 'all',
    q: '',
    page: 1,
    perPage: 8,
    docCat: 'all',
    docQ: '',
    remoteTool: 'chrome',
    remoteClientId: null,
    drawerId: null,
    logClientId: null,
    clients: [],
    clientsById: {},
    counters: {},
    months: [],
    archive: [],
    logs: [],
    usage: null,
    meter: { supported: false, devices: [], logs: [], logs30: [], logs30Loaded: false, logs30Total: 0, now: '', month: '', loadedAt: '', needCounterPage: false },
    meterIssued: null,
    justAddedDocId: null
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
  function fmtBytes(b) {
    b = Number(b) || 0;
    if (b < 1024) return b.toFixed(0) + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    if (b < 1024 * 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + ' MB';
    return (b / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }
  function mbLabel(b) { return (Number(b || 0) / 1024 / 1024).toFixed(1) + ' MB'; }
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
     서버 통신
     ========================================================= */
  function handleUnauthorized() {
    token = '';
    try { localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
    try { closeModal(true); } catch (e) { /* ignore */ }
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
    if (token) headers['Authorization'] = 'Bearer ' + token;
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

  /* R2 직접 업로드: Presigned PUT URL로 브라우저가 Cloudflare R2에 바로 전송 (Worker 100MB 제한 우회) */
  function xhrPutToR2(url, file, contentType, onProgress) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      activeUploadXhr = xhr;
      function done() { if (activeUploadXhr === xhr) activeUploadXhr = null; }
      xhr.open('PUT', url, true);
      xhr.setRequestHeader('Content-Type', contentType);
      xhr.upload.onprogress = function (e) {
        if (e.lengthComputable && onProgress) onProgress(e.loaded, e.total);
      };
      xhr.onload = function () {
        done();
        if (xhr.status >= 200 && xhr.status < 300) {
          if (onProgress) onProgress(file.size, file.size);
          resolve(xhr.status);
          return;
        }
        var msg = 'R2 업로드에 실패했습니다 (' + xhr.status + ').';
        if (xhr.status === 403) msg = '업로드 URL 서명이 만료되었거나 올바르지 않습니다. 다시 시도해 주세요.';
        if (xhr.status === 400) msg = 'R2 업로드 요청이 올바르지 않습니다. 파일을 다시 선택해 주세요.';
        reject(new Error(msg));
      };
      xhr.onerror = function () {
        done();
        reject(new Error('R2 저장소에 연결할 수 없습니다. 네트워크를 확인해 주세요.'));
      };
      xhr.onabort = function () {
        done();
        reject(new Error('업로드가 취소되었습니다.'));
      };
      xhr.send(file);
    });
  }

  function uploadDirectToR2(file, meta, onProgress, onStage, isCancelled) {
    var contentType = file.type || 'application/octet-stream';
    function cancelledError() { return new Error('업로드가 취소되었습니다.'); }
    return api('POST', '/api/archive/presign', {
      json: { filename: file.name, size: file.size, content_type: contentType }
    }).then(function (pre) {
      if (isCancelled && isCancelled()) throw cancelledError();
      if (onStage) onStage('R2 저장소로 직접 업로드 중… (' + fmtBytes(file.size) + ')');
      return xhrPutToR2(pre.upload_url, file, pre.content_type || contentType, onProgress).then(function () {
        if (isCancelled && isCancelled()) throw cancelledError();
        if (onStage) onStage('업로드 확인 후 자료실에 등록하는 중…');
        return api('POST', '/api/archive/complete', {
          json: {
            upload_id: pre.upload_id,
            r2_key: pre.r2_key,
            title: meta.title,
            category: meta.category,
            model: meta.model,
            version: meta.version,
            description: meta.description,
            content_type: pre.content_type || contentType
          }
        });
      });
    });
  }

  function loadAll() {
    return Promise.all([
      api('GET', '/api/clients'),
      api('GET', '/api/counters'),
      api('GET', '/api/archive'),
      api('GET', '/api/erp/logs'),
      api('GET', '/api/usage'),
      /* 자동 수집 API 가 아직 배포되지 않은 서버에서도 포털 전체는 정상 동작해야 한다 */
      api('GET', '/api/meter/status').catch(function (err) {
        if (err && err.status === 403 && err.data && err.data.need_scope === 'counter') state.meter.needCounterPage = true;
        return null;
      }),
      api('GET', '/api/meter/logs?days=30&limit=1000').catch(function (err) {
        if (err && err.status === 403 && err.data && err.data.need_scope === 'counter') state.meter.needCounterPage = true;
        return null;
      })
    ]).then(function (res) {
      applyClients(res[0].clients || []);
      applyCounters(res[1].counters || []);
      state.archive = res[2].items || [];
      state.logs = res[3].logs || [];
      state.usage = res[4];
      applyMeterStatus(res[5]);
      applyMeterHistory(res[6]);
      buildMonths();
    });
  }
  function loadLogs() {
    return api('GET', '/api/erp/logs').then(function (res) { state.logs = res.logs || []; });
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
  function archiveById(id) {
    for (var i = 0; i < state.archive.length; i++) if (state.archive[i].id === id) return state.archive[i];
    return null;
  }
  function updateLocalClient(client) {
    var idx = -1;
    for (var i = 0; i < state.clients.length; i++) if (state.clients[i].id === client.id) { idx = i; break; }
    if (idx >= 0) state.clients[idx] = client;
    state.clientsById[client.id] = client;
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

  /* =========================================================
     로그인 / 게이트
     ========================================================= */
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
    setTab(state.tab || 'counter', false);
    window.scrollTo(0, 0);
    $$('.gate-chip .gs').forEach(function (el) { el.textContent = '연결됨'; });
    if (!fromRestore) toast('통합 로그인되었습니다 · 4개 탭이 열렸습니다');
  }

  function setGateBusy(busy) {
    var btn = $('#gateForm button[type="submit"]');
    if (!btn) return;
    btn.disabled = !!busy;
    btn.textContent = busy ? '확인 중…' : '통합 로그인';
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
    api('POST', '/api/login', { json: { password: pw } }).then(function (res) {
      token = res.token;
      try { localStorage.setItem(TOKEN_KEY, token); } catch (e) { /* ignore */ }
      $('#gatePw').value = '';
      err.textContent = '';
      $('#gateField').classList.remove('is-bad');
      return loadAll().then(function () {
        openApp(false);
      });
    }).catch(function (e) {
      var msg = (e && e.message) || '로그인에 실패했습니다.';
      if (e && e.status === 401) msg = '비밀번호가 맞지 않습니다.';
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

  /* ---------------- 탭 ---------------- */
  function setTab(name, focusPanel) {
    state.tab = name;
    $$('.tab').forEach(function (btn) {
      var on = btn.getAttribute('data-tab') === name;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
    });
    $$('.panel').forEach(function (p) {
      p.hidden = p.id !== 'panel-' + name;
    });
    if (name === 'counter') { renderMeter(); renderCounterViews(); }
    if (name === 'erp') renderErp();
    if (name === 'archive') { renderDocs(); renderUsage(); }
    if (name === 'remote') renderRemote();
    window.scrollTo({ top: 0, behavior: 'auto' });
    if (focusPanel) {
      var panel = $('#panel-' + name);
      if (panel) panel.focus({ preventScroll: true });
    }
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
    $('#tabNumCounter').textContent = s.done + '/' + s.total;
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
    $('#tabNumCounter').textContent = s.done + '/' + s.total;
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
    if (!state.meter.supported) {
      if (state.meter.needCounterPage) {
        /* 카운터 보드 전용 비밀번호가 설정된 경우: 포털 토큰으로는 /api/meter/* 가 403 이다 */
        board.hidden = false;
        $('#meterChips').innerHTML = '';
        $('#meterList').innerHTML = '';
        $('#meterLogs').hidden = true;
        var emptyEl = $('#meterEmpty');
        emptyEl.hidden = false;
        emptyEl.innerHTML = '카운터 보드 전용 비밀번호가 설정되어 있어 자동 수집 현황은 <a href="../counter/" style="color:var(--navy); font-weight:700; text-decoration:underline">카운터 보드(/counter/)</a>에서 볼 수 있습니다.';
        var actions = board.querySelector('.meter-head-actions');
        if (actions) actions.hidden = true;
      } else {
        board.hidden = true;
      }
      return;
    }
    board.hidden = false;
    var headActions = board.querySelector('.meter-head-actions');
    if (headActions) headActions.hidden = false;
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
      '<p class="meter-cfg-steps"><b>현장 설치 순서</b> ① 위 토큰 복사 → ② 거래처 PC에서 <code>설치하기.bat</code> 실행 → ③ 거래처 이름 · 토큰 · 복사기 IP 입력 → ④ 포털 <b>자동 수집 현황</b>에 표시 확인</p>';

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
     자료실 (R2)
     ========================================================= */
  function renderUsage() {
    var u = state.usage;
    if (!u) return;
    var bytes = Number(u.r2_bytes) || 0;
    var limit = Number(u.r2_limit_bytes) || 9663676416;
    var pct = limit ? Math.min(100, bytes / limit * 100) : 0;
    var status = pct >= 95 ? '한도 임박' : pct >= 80 ? '한도 주의' : '무료 한도 내 안전';
    var label = $('#usageLabel');
    if (label) label.textContent = mbLabel(bytes) + ' / 9.0 GB · ' + status;
    var fill = $('#usageFill');
    if (fill) {
      fill.style.width = Math.max(bytes > 0 ? 2 : 0, pct).toFixed(1) + '%';
      fill.className = pct >= 95 ? 'is-crit' : pct >= 80 ? 'is-warn' : '';
    }
    var sub = $('#usageSub');
    if (sub) sub.textContent = '파일 ' + num(u.file_count || 0) + '개 · 파일당 최대 4.9GB · 누적 9GB(무료 10GB의 90%)에서 업로드 자동 차단';
    $('#tabNumArchive').textContent = state.archive.length;
  }

  function renderDocCats() {
    var counts = { all: state.archive.length };
    state.archive.forEach(function (d) { counts[d.category] = (counts[d.category] || 0) + 1; });
    $('#docCats').innerHTML = Object.keys(DOC_CATS).map(function (k) {
      return '<button type="button" role="tab" aria-selected="' + (state.docCat === k) + '" class="chip' +
        (state.docCat === k ? ' is-on' : '') + '" data-doc-cat="' + k + '">' + DOC_CATS[k].label + ' <em>' + (counts[k] || 0) + '</em></button>';
    }).join('');
    $('#tabNumArchive').textContent = state.archive.length;
  }

  function docType(item) {
    if (!item.filename) return 'LINK';
    var parts = String(item.filename).split('.');
    var ext = parts.length > 1 ? parts.pop().toUpperCase() : 'FILE';
    return ext.length > 5 || !ext ? 'FILE' : ext;
  }
  function docDownloadUrl(item) {
    if (!item) return '';
    if (item.r2_key) {
      return API_BASE + '/api/archive/download/' + encodeURIComponent(item.id) + '?token=' + encodeURIComponent(token);
    }
    return item.external_url || '';
  }
  function formatDate(iso) { return String(iso || '').slice(0, 10); }

  function renderDocs() {
    renderDocCats();
    var q = state.docQ.trim().toLowerCase();
    var list = state.archive.filter(function (d) {
      if (state.docCat !== 'all' && d.category !== state.docCat) return false;
      if (q && ((d.title || '') + ' ' + (d.description || '') + ' ' + (d.model || '') + ' ' + (d.filename || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var empty = $('#docEmpty');
    empty.hidden = list.length > 0;
    if (!list.length) {
      empty.textContent = state.archive.length ? '해당 분류에 자료가 없습니다.' : '아직 등록된 자료가 없습니다. 오른쪽 위 + 자료 등록으로 첫 파일을 올려 보세요.';
    }
    $('#docGrid').innerHTML = list.map(function (d) {
      var catCls = 'cat-' + (CAT_ORDER[d.category] || 4);
      var isNew = state.justAddedDocId === d.id;
      var sizeTxt = d.r2_key ? fmtBytes(d.size_bytes) : '외부 링크';
      var dlLabel = d.r2_key ? '다운로드' : '링크 열기';
      return '<article class="doc-card" data-doc="' + d.id + '">' +
        '<div class="doc-top">' +
        '<span class="doc-cat ' + catCls + '">' + esc(DOC_CATS[d.category] ? DOC_CATS[d.category].label : '기타') + '</span>' +
        '<span class="doc-model">' + esc(d.model || '4기종 공통') + '</span>' +
        (d.version ? '<span class="doc-model">' + esc(d.version) + '</span>' : '') +
        (isNew ? '<span class="doc-new">방금 등록</span>' : '') +
        '</div>' +
        '<h3 class="doc-title">' + esc(d.title) + '</h3>' +
        '<p class="doc-desc">' + esc(d.description || d.filename || (d.external_url || '')) + '</p>' +
        '<div class="doc-meta"><span class="doc-type">' + esc(docType(d)) + '</span><span>' + esc(sizeTxt) + '</span>' +
        '<span>· ' + esc(formatDate(d.created_at)) + '</span></div>' +
        '<div class="doc-actions">' +
        '<button type="button" class="doc-btn is-primary" data-doc-copy="' + d.id + '">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.4"/><path d="M15 5.5V4.8A1.8 1.8 0 0 0 13.2 3H5.8A1.8 1.8 0 0 0 4 4.8v7.4A1.8 1.8 0 0 0 5.8 14h.7"/></svg>' +
        '링크 복사</button>' +
        '<button type="button" class="doc-btn" data-doc-dl="' + d.id + '">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v10"/><path d="m8 10.5 4 4 4-4"/><path d="M5 19.5h14"/></svg>' +
        dlLabel + '</button>' +
        '<button type="button" class="doc-btn doc-btn-del" data-doc-del="' + d.id + '" aria-label="자료 삭제">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>' +
        '삭제</button>' +
        '</div></article>';
    }).join('');
  }

  /* =========================================================
     ERP
     ========================================================= */
  function monthLogCost(clientId, month) {
    var sum = 0;
    state.logs.forEach(function (l) {
      if (l.client_id === clientId && String(l.created_at || '').slice(0, 7) === month) {
        sum += Number(l.cost) || 0;
      }
    });
    return sum;
  }

  function renderErp() {
    var s = summary(state.month);

    /* 재고 (예시) */
    $('#stockList').innerHTML = STOCK.map(function (it) {
      var pct = Math.round(it.have / it.need * 100);
      var cls = pct <= 30 ? 'crit' : pct <= 60 ? 'low' : '';
      var alert = pct <= 40 ? '<span class="stock-alert">발주 필요</span>' : '';
      return '<div class="stock-row">' +
        '<span class="stock-name"><code>' + it.code + '</code>' + it.name + ' ' + alert + '</span>' +
        '<span class="stock-qty">' + it.have + '<small>/ ' + it.need + it.unit + '</small></span>' +
        '<span class="stock-bar"><i class="' + cls + '" style="width:' + pct + '%"></i></span>' +
        '</div>';
    }).join('');

    /* 발행 현황: billed 플래그 기준 */
    var doneRows = s.rows.filter(function (r) { return r.done; });
    var invDone = doneRows.filter(function (r) {
      var row = r.client.counterRows[state.month];
      return row && Number(row.billed) === 1;
    }).length;
    var invWait = doneRows.length - invDone;
    var invMiss = s.missing;
    var totalInv = Math.max(1, invDone + invWait + invMiss);
    $('#invoiceAmount').textContent = won(s.revenue);
    $('#invoiceBars').innerHTML =
      '<i class="b-ok" style="width:' + (invDone / totalInv * 100) + '%"></i>' +
      '<i class="b-wait" style="width:' + (invWait / totalInv * 100) + '%"></i>' +
      '<i class="b-miss" style="width:' + (invMiss / totalInv * 100) + '%"></i>';
    $('#invDone').textContent = invDone;
    $('#invWait').textContent = invWait;
    $('#invMiss').textContent = invMiss;
    var invTag = $('#erpInvoice .erp-tag');
    if (invTag) invTag.textContent = monthLabel(state.month);

    /* 손익 */
    var rows = s.rows.map(function (r) {
      var pm = prevMonth(state.month);
      var used = r.done ? r.used : (pm ? (usageOf(r.client, pm) || { bw: 0, color: 0 }) : { bw: 0, color: 0 });
      var supply = Math.round(used.bw * COST_BW + used.color * COST_COLOR);
      var logCost = monthLogCost(r.client.id, state.month);
      var service = r.client.service + logCost;
      var cost = supply + service;
      var income = r.done ? r.total : r.client.rent;
      var profit = income - cost;
      var margin = income > 0 ? profit / income * 100 : 0;
      return { r: r, supply: supply, service: service, logCost: logCost, income: income, profit: profit, margin: margin };
    }).sort(function (a, b) { return a.margin - b.margin; });
    var totalIncome = rows.reduce(function (x, o) { return x + o.income; }, 0);
    var totalCost = rows.reduce(function (x, o) { return x + o.supply + o.service; }, 0);
    var totalProfit = totalIncome - totalCost;
    var avgMargin = totalIncome ? totalProfit / totalIncome * 100 : 0;

    $('#pnlSummary').innerHTML =
      '<div class="pnl-kpi"><span>이번 달 임대 수입</span><b>' + won(totalIncome) + '</b></div>' +
      '<div class="pnl-kpi"><span>소모품·유지비 합계</span><b>' + won(totalCost) + '</b></div>' +
      '<div class="pnl-kpi"><span>월 손익</span><b class="' + (totalProfit >= 0 ? 'pos' : 'neg') + '">' + won(totalProfit) + '</b></div>' +
      '<div class="pnl-kpi"><span>평균 마진</span><b>' + avgMargin.toFixed(1) + '%</b></div>';

    $('#pnlBody').innerHTML = rows.slice(0, 8).map(function (o) {
      var cls = o.margin < 25 ? 'neg' : o.margin < 40 ? 'low' : '';
      return '<tr>' +
        '<td><span class="pnl-name">' + esc(o.r.client.name) + '</span><span class="pnl-model">' + MODELS[o.r.client.model].label + '</span>' +
        (o.r.done ? '' : ' <span class="sig sig-toner">전월 추정</span>') +
        '<span class="pnl-sub">임대 ' + num(o.income) + ' · 원가 ' + num(o.supply + o.service) + '</span></td>' +
        '<td class="num pnl-income">' + num(o.income) + '</td>' +
        '<td class="num pnl-supply">' + num(o.supply) + '</td>' +
        '<td class="num pnl-service">' + num(o.service) + '</td>' +
        '<td class="num"><span class="' + (o.profit >= 0 ? 'pnl-gain' : 'pnl-loss') + '">' + num(o.profit) + '</span></td>' +
        '<td><div class="pnl-margin"><span class="mb"><i class="' + cls + '" style="width:' + Math.max(0, Math.min(100, o.margin)) + '%"></i></span>' +
        '<em>' + o.margin.toFixed(0) + '%</em></div></td>' +
        '</tr>';
    }).join('');

    var low = rows.filter(function (o) { return o.margin < 30; }).length;
    $('#pnlNote').innerHTML = '마진 낮은 순 8곳 · ' + (low ? '30% 미만 <b>' + low + '곳</b>은 기본매수·기종 조정 후보' : '30% 미만 거래처 없음') +
      (s.missing ? ' · 미입력 ' + s.missing + '곳은 전월 사용량으로 추정' : '');

    renderLogs();
  }

  function renderLogs() {
    var sel = $('#logClient');
    if (!sel) return;
    var wanted = state.logClientId && clientById(state.logClientId) ? state.logClientId : (state.clients[0] ? state.clients[0].id : '');
    sel.innerHTML = state.clients.map(function (c) {
      return '<option value="' + c.id + '">' + esc(c.name) + ' · ' + esc(c.region) + '</option>';
    }).join('');
    if (wanted) sel.value = wanted;

    var list = state.logs;
    if (!list.length) {
      $('#logList').innerHTML = '<p class="table-empty" style="padding:18px">아직 운영 기록이 없습니다. 위에서 첫 기록을 추가해 보세요.</p>';
      return;
    }
    $('#logList').innerHTML = list.slice(0, 12).map(function (l) {
      return '<div class="log-item">' +
        '<span class="log-kind">' + esc(l.kind) + '</span>' +
        '<div class="log-body"><b>' + esc(l.client_name || '') + '</b><span>' + esc(l.summary) + '</span></div>' +
        (Number(l.cost) ? '<span class="log-cost">' + num(l.cost) + '원</span>' : '') +
        '<span class="log-date">' + esc(formatDate(l.created_at)) + '</span>' +
        '<button type="button" class="log-del" data-log-del="' + l.id + '" aria-label="기록 삭제">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>' +
        '</div>';
    }).join('');
  }

  /* =========================================================
     원격지원
     ========================================================= */
  function remoteText() {
    var c = clientById(state.remoteClientId);
    var tool = REMOTE_TOOLS[state.remoteTool];
    var code = $('#remoteCode').value.trim();
    var lines = [];
    lines.push('[카피온 원격지원 안내]');
    lines.push('안녕하세요, 카피온입니다.');
    lines.push((c ? c.name + ' ' : '') + '복합기 상태를 확인하기 위해 원격지원을 진행하겠습니다.');
    lines.push('');
    lines.push('· 프로그램: ' + tool.name);
    lines.push('· 접속 코드: ' + (code || '발급 후 문자로 회신해 주세요'));
    lines.push('');
    lines.push('진행 방법');
    tool.steps.forEach(function (s, i) { lines.push((i + 1) + ') ' + s); });
    lines.push('');
    lines.push('지원 시간: 평일 09:00~18:00');
    lines.push('문의: 010-6822-9088 (카피온 김정민)');
    lines.push('');
    lines.push('지원이 끝나면 원격 프로그램을 종료해 주세요. 감사합니다.');
    return lines.join('\n');
  }
  function renderRemote() {
    var sel = $('#remoteClient');
    var wanted = state.remoteClientId;
    sel.innerHTML = state.clients.map(function (c) {
      return '<option value="' + c.id + '">' + esc(c.name) + ' · ' + esc(c.region) + '</option>';
    }).join('');
    if (!clientById(wanted)) {
      wanted = state.clients[0] ? state.clients[0].id : '';
      state.remoteClientId = wanted;
    }
    sel.value = wanted;
    $('#remoteTools').innerHTML = Object.keys(REMOTE_TOOLS).map(function (k) {
      return '<button type="button" class="chip' + (state.remoteTool === k ? ' is-on' : '') + '" data-tool="' + k + '" aria-pressed="' + (state.remoteTool === k) + '">' +
        REMOTE_TOOLS[k].name + '</button>';
    }).join('');
    $('#remoteMsg').textContent = remoteText();
    var c = clientById(state.remoteClientId);
    $('#remotePhone').textContent = c ? c.phone : '010-6822-9088';
  }

  /* =========================================================
     페이지별 비밀번호 설정 (/counter/, /error/ 전용 비밀번호)
     ========================================================= */
  function pwSourceText(scope, sc) {
    if (scope === 'portal') {
      return sc && sc.source === 'override'
        ? '바뀐 통합 포털 비밀번호(D1 저장분)를 쓰고 있습니다.'
        : '통합 포털 비밀번호(Cloudflare 시크릿 PORTAL_PASSWORD)를 쓰고 있습니다.';
    }
    if (!sc || !sc.own_password) return '지금은 통합 포털 비밀번호와 같은 비밀번호를 같이 씁니다. 아래에서 전용 비밀번호를 정하면 이 페이지는 따로 열립니다.';
    if (sc.source === 'override') return '전용 비밀번호가 설정되어 있습니다.(이 화면에서 바꾼 비밀번호 · D1 저장)';
    if (sc.source === 'env') return 'Cloudflare 시크릿(' + (scope === 'counter' ? 'COUNTER_PASSWORD' : 'ERROR_PASSWORD') + ')에 전용 비밀번호가 설정되어 있습니다. 여기서 바꾸면 이 화면의 값이 우선합니다.';
    return '전용 비밀번호가 설정되어 있습니다.';
  }
  function pwBadgeHtml(scope, sc) {
    var own = !!(sc && sc.own_password);
    if (scope === 'portal') return '<span class="pwp-badge is-own">기본 비밀번호</span>';
    if (!own) return '<span class="pwp-badge is-shared">통합 포털과 같은 비밀번호</span>';
    return '<span class="pwp-badge is-own">전용 비밀번호 사용 중</span>';
  }
  function pwScopeItemHtml(scope, title, sub) {
    var sc = state.pagePwScopes && state.pagePwScopes[scope];
    var own = !!(sc && sc.own_password);
    var canReset = own && sc && sc.source === 'override';
    var html = '<li class="pwp-item" data-pwp-item="' + scope + '">' +
      '<div class="pwp-head"><b>' + title + '</b>' + pwBadgeHtml(scope, sc) + '</div>' +
      '<p class="pwp-desc">' + sub + ' ' + esc(pwSourceText(scope, sc)) + '</p>';
    if (scope !== 'portal') {
      var shortLabel = scope === 'counter' ? '카운터 보드' : '에러코드 사전';
      html += '<div class="pwp-form">' +
        '<input type="password" data-pwp-new="' + scope + '" placeholder="새 ' + shortLabel + ' 비밀번호 (4자 이상)" autocomplete="new-password" aria-label="' + shortLabel + ' 새 비밀번호">' +
        '<input type="password" data-pwp-new2="' + scope + '" placeholder="새 비밀번호 한 번 더" autocomplete="new-password" aria-label="' + shortLabel + ' 새 비밀번호 확인">' +
        '</div>' +
        '<div class="pwp-actions">' +
        '<button type="button" class="btn btn-primary btn-sm" data-pwp-set="' + scope + '">전용 비밀번호로 바꾸기</button>' +
        (canReset ? '<button type="button" class="btn btn-ghost btn-sm" data-pwp-reset="' + scope + '">통합 비밀번호와 같게 되돌리기</button>' : '') +
        '</div>';
    }
    return html + '</li>';
  }
  function renderPagePwModal() {
    var body = '' +
      '<div class="pwp-note">페이지마다 비밀번호를 따로 정할 수 있습니다. 지금처럼 정하지 않은 페이지는 <b>통합 포털 비밀번호</b>로 함께 열립니다. 바꾼 비밀번호는 해시로만 저장되며, 바꾼 뒤에는 그 페이지에서 새 비밀번호로 다시 로그인해야 합니다.</div>' +
      '<ul class="pwp-list">' +
      pwScopeItemHtml('portal', '📁 통합 포털 (/1/)', '거래처·자료실·ERP·원격지원') +
      pwScopeItemHtml('counter', '📊 카운터 보드 (/counter/)', '월별 검침 카운터·자동 수집·수집 토큰') +
      pwScopeItemHtml('error', '⚠️ 에러코드 사전 (/error/)', '캐논 에러코드 사전·현장 해결사례 200건') +
      '</ul>' +
      '<div class="mfield pwp-cur"><label for="pwpCurrent">현재 통합 포털 비밀번호 <em>*</em></label>' +
      '<input id="pwpCurrent" type="password" autocomplete="current-password" placeholder="비밀번호를 바꿀 때 한 번 확인합니다">' +
      '<span class="hint">통합 포털 비밀번호는 Cloudflare 시크릿(PORTAL_PASSWORD) 또는 설정 링크(/setup)로 바꿉니다.</span></div>' +
      '<p class="m-error" id="pwpErr" role="alert"></p>';

    openModal({
      title: '페이지별 비밀번호 설정',
      body: body,
      foot: '<span class="m-note">페이지 비밀번호는 통합 포털 로그인 상태에서만 바꿀 수 있습니다.</span><button type="button" class="btn btn-ghost" data-close>닫기</button>',
      onMount: function () { bindPagePwModal(); }
    });
  }
  function reloadPagePwModal() {
    return api('GET', '/api/admin/password/status').then(function (res) {
      state.pagePwScopes = res.scopes || {};
      renderPagePwModal();
    });
  }
  function bindPagePwModal() {
    var body = $('#modalBody');
    if (!body) return;
    $$('[data-pwp-set]', body).forEach(function (btn) {
      btn.addEventListener('click', function () { submitPagePwChange(btn.getAttribute('data-pwp-set'), btn); });
    });
    $$('[data-pwp-reset]', body).forEach(function (btn) {
      btn.addEventListener('click', function () { submitPagePwReset(btn.getAttribute('data-pwp-reset'), btn); });
    });
  }
  function submitPagePwChange(scope, btn) {
    var errEl = $('#pwpErr');
    var cur = ($('#pwpCurrent') && $('#pwpCurrent').value) || '';
    var el1 = $('#modalBody [data-pwp-new="' + scope + '"]');
    var el2 = $('#modalBody [data-pwp-new2="' + scope + '"]');
    var n1 = el1 ? el1.value : '';
    var n2 = el2 ? el2.value : '';
    if (!n1) { errEl.textContent = '새 비밀번호를 입력해 주세요.'; if (el1) el1.focus(); return; }
    if (n1.length < 4) { errEl.textContent = '새 비밀번호는 4자 이상으로 정해 주세요.'; if (el1) el1.focus(); return; }
    if (n1 !== n2) { errEl.textContent = '새 비밀번호 두 칸이 서로 다릅니다.'; if (el2) el2.focus(); return; }
    if (!cur) { errEl.textContent = '현재 통합 포털 비밀번호를 입력해 주세요.'; $('#pwpCurrent').focus(); return; }
    errEl.textContent = '';
    btn.disabled = true;
    api('POST', '/api/admin/password', { json: { scope: scope, current_password: cur, new_password: n1 } })
      .then(function (res) {
        toast((res && res.note) || '페이지 비밀번호를 바꿨습니다.');
        return reloadPagePwModal();
      })
      .catch(function (err) {
        btn.disabled = false;
        errEl.textContent = (err && err.message) || '비밀번호를 바꾸지 못했습니다.';
      });
  }
  function submitPagePwReset(scope, btn) {
    var errEl = $('#pwpErr');
    var cur = ($('#pwpCurrent') && $('#pwpCurrent').value) || '';
    if (!cur) { errEl.textContent = '현재 통합 포털 비밀번호를 입력해 주세요.'; $('#pwpCurrent').focus(); return; }
    errEl.textContent = '';
    btn.disabled = true;
    api('POST', '/api/admin/password/reset', { json: { scope: scope, current_password: cur } })
      .then(function (res) {
        toast((res && res.note) || '같은 비밀번호로 되돌렸습니다.');
        return reloadPagePwModal();
      })
      .catch(function (err) {
        btn.disabled = false;
        errEl.textContent = (err && err.message) || '되돌리지 못했습니다.';
      });
  }
  function openPagePwModal() {
    api('GET', '/api/admin/password/status').then(function (res) {
      state.pagePwScopes = res.scopes || {};
      renderPagePwModal();
    }).catch(function (err) {
      toast('페이지 비밀번호 상태를 불러오지 못했습니다: ' + ((err && err.message) || ''));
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
    if (['sheet', 'toner', 'logs', 'monthly'].indexOf(name) < 0) name = 'sheet';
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
      '<div class="log-card-foot">' + logTonerPills(l) + '</div>' +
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
        html += '<tr class="log-date-row"><td colspan="8">' + logDateLabel(l.at) + ' · ' + dayCount + '건</td></tr>';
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
     드로어 (거래처 상세)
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

      '<section class="drawer-sec"><h4>메모</h4>' +
      '<div class="memo-box"><label class="sr-only" for="drawerMemo">거래처 메모</label>' +
      '<textarea id="drawerMemo" placeholder="현장 특이사항 · 방문 약속 · 재계약 조건 등">' + esc(c.memo) + '</textarea>' +
      '<button type="button" class="btn btn-ghost" id="drawerMemoSave">메모 저장</button></div>' +
      '</section>' +

      '<section class="drawer-sec"><h4>거래처 관리</h4>' +
      '<div class="drawer-actions">' +
      '<button type="button" class="btn btn-ghost" id="drawerEditClient">거래처 정보 수정</button>' +
      '<button type="button" class="btn btn-danger-ghost" id="drawerDeleteClient">거래처 삭제</button>' +
      '</div></section>';

    $('#drawerInner').innerHTML = html;
    $('#drawerClose').addEventListener('click', closeDrawer);
    $('#drawerMemoSave').addEventListener('click', function () {
      var memo = $('#drawerMemo').value;
      var btn = this;
      btn.disabled = true;
      api('PUT', '/api/clients/' + encodeURIComponent(id), { json: { memo: memo } })
        .then(function (res) {
          if (res && res.client) {
            var updated = mapClient(res.client);
            updated.counterRows = c.counterRows;
            updateLocalClient(updated);
          }
          renderTable();
          renderFilters();
          if (state.drawerId === id) renderDrawer(id);
          toast('메모를 저장했습니다');
        })
        .catch(function (err) {
          btn.disabled = false;
          toast('메모 저장 실패: ' + err.message);
        });
    });
    $('#drawerEditClient').addEventListener('click', function () { openClientModal(id); });
    $('#drawerDeleteClient').addEventListener('click', function () {
      confirmModal('거래처 삭제', '<b>' + esc(c.name) + '</b> 거래처와 이 거래처의 카운터·운영 기록을 모두 삭제합니다. 되돌릴 수 없습니다.', '삭제', function () {
        api('DELETE', '/api/clients/' + encodeURIComponent(id)).then(function () {
          closeModal();
          closeDrawer();
          return loadAll().then(function () { renderAll(); toast(c.name + ' 거래처를 삭제했습니다'); });
        }).catch(function (err) { toast('삭제 실패: ' + err.message); });
      });
    });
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
    document.body.style.overflow = (typeof $('#modalWrap') !== 'undefined' && $('#modalWrap') && !$('#modalWrap').hidden) ? 'hidden' : '';
  }

  /* =========================================================
     모달
     ========================================================= */
  var modalCleanup = null;
  function openModal(opts) {
    $('#modalTitle').textContent = opts.title;
    $('#modalBody').innerHTML = opts.body || '';
    $('#modalFoot').innerHTML = opts.foot || '';
    $('#modalWrap').hidden = false;
    document.body.style.overflow = 'hidden';
    var first = $('#modalBody input, #modalBody select, #modalBody textarea');
    if (first) setTimeout(function () { first.focus(); }, 30);
    if (typeof opts.onMount === 'function') opts.onMount();
    modalCleanup = opts.onClose || null;
  }
  function isUploadBusy() { return uploadBusy || !!activeUploadXhr; }
  function requestCancelUpload() {
    if (!isUploadBusy()) { closeModal(true); return; }
    if (!window.confirm('업로드를 취소할까요?\n지금까지 전송한 내용은 저장되지 않습니다.')) return;
    closeModal(true);
  }
  function closeModal(force) {
    /* 업로드 중에는 확인을 거친 경우에만 닫는다 (ESC는 호출부에서 차단, 배경 클릭은 받지 않음) */
    if (isUploadBusy() && !force) { requestCancelUpload(); return; }
    uploadBusy = false;
    uploadSeq++;
    if (activeUploadXhr) {
      try { activeUploadXhr.abort(); } catch (e) { /* ignore */ }
      activeUploadXhr = null;
    }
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

  function modelOptions(sel) {
    return Object.keys(MODELS).map(function (k) {
      return '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + MODELS[k].full + '</option>';
    }).join('');
  }

  function openClientModal(id) {
    var existing = id ? clientById(id) : null;
    var isEdit = !!existing;
    var c = existing || {};
    var planKey = c.plan || 'basic';
    var modelKey = c.model || 'c5560i';

    var body = '' +
      '<div class="mrow">' +
      '<div class="mfield"><label for="ncName">거래처명 <em>*</em></label><input id="ncName" type="text" value="' + esc(c.name || '') + '" placeholder="예: (주)빛가람태양광"></div>' +
      '<div class="mfield"><label for="ncRegion">지역</label><input id="ncRegion" type="text" value="' + esc(c.region || '') + '" placeholder="예: 광주 광산구 쌍암동"></div>' +
      '</div>' +
      '<div class="mrow">' +
      '<div class="mfield"><label for="ncModel">기종</label><select id="ncModel">' + modelOptions(modelKey) + '</select></div>' +
      '<div class="mfield"><label for="ncPlan">요금제</label><select id="ncPlan">' +
      Object.keys(PLANS).map(function (k) {
        return '<option value="' + k + '"' + (k === planKey ? ' selected' : '') + '>' + PLANS[k].name + ' (흑백 ' + num(PLANS[k].bw) + ' · 컬러 ' + num(PLANS[k].color) + ')</option>';
      }).join('') + '</select></div>' +
      '</div>' +
      '<div class="mrow">' +
      '<div class="mfield"><label for="ncRent">월 기본료 (VAT 별도)</label><input id="ncRent" type="number" min="0" step="1000" value="' + (isEdit ? c.rent : PRICING[modelKey][planKey]) + '"></div>' +
      '<div class="mfield"><label for="ncService">방문·유지비 (월)</label><input id="ncService" type="number" min="0" step="1000" value="' + (isEdit ? c.service : 15000) + '"></div>' +
      '</div>' +
      '<div class="mrow">' +
      '<div class="mfield"><label for="ncBasicBw">기본매수 · 흑백</label><input id="ncBasicBw" type="number" min="0" step="100" value="' + (isEdit ? c.base_bw : PLANS[planKey].bw) + '"></div>' +
      '<div class="mfield"><label for="ncBasicColor">기본매수 · 컬러</label><input id="ncBasicColor" type="number" min="0" step="10" value="' + (isEdit ? c.base_color : PLANS[planKey].color) + '"></div>' +
      '</div>' +
      '<div class="mrow">' +
      '<div class="mfield"><label for="ncOverBw">초과 단가 · 흑백 (원/장)</label><input id="ncOverBw" type="number" min="0" step="1" value="' + (isEdit ? c.over_rate_bw : OVER_BW) + '"></div>' +
      '<div class="mfield"><label for="ncOverColor">초과 단가 · 컬러 (원/장)</label><input id="ncOverColor" type="number" min="0" step="10" value="' + (isEdit ? c.over_rate_color : OVER_COLOR) + '"></div>' +
      '</div>' +
      '<div class="mrow">' +
      '<div class="mfield"><label for="ncDate">설치일</label><input id="ncDate" type="date" value="' + esc(c.installed || '2026-12-17') + '"></div>' +
      '<div class="mfield"><label for="ncExpiry">계약 만료</label><input id="ncExpiry" type="date" value="' + esc(c.expiry || '2029-12-16') + '"></div>' +
      '</div>' +
      '<div class="mrow">' +
      '<div class="mfield"><label for="ncContact">담당자</label><input id="ncContact" type="text" value="' + esc(c.contact || '') + '" placeholder="예: 이정은 원장"></div>' +
      '<div class="mfield"><label for="ncPhone">연락처</label><input id="ncPhone" type="tel" value="' + esc(c.phone || '') + '" placeholder="062-000-0000"></div>' +
      '</div>' +
      '<div class="mrow">' +
      '<div class="mfield"><label for="ncManageNo">관리번호</label><input id="ncManageNo" type="text" maxlength="24" autocomplete="off" spellcheck="false" value="' + esc(c.manage_no || '') + '" placeholder="예: CO-015 또는 CO-015-A"><span class="hint">스티커용 번호 · 기기가 여러 대면 -A, -B</span></div>' +
      '<div class="mfield"><label for="ncSerial">시리얼 번호</label><input id="ncSerial" type="text" value="' + esc(c.serial || '') + '" placeholder="예: 3AD00578"><span class="hint">기기 고유 번호 (기기에 인쇄된 값)</span></div>' +
      '</div>' +
      (isEdit ? '' :
        '<div class="mrow">' +
        '<div class="mfield"><label for="ncPrevBw">전월 카운터 · 흑백 <em>*</em></label><input id="ncPrevBw" type="number" min="0" step="1" placeholder="예: 214500"><span class="hint">기기 패널의 누적 카운터</span></div>' +
        '<div class="mfield"><label for="ncPrevColor">전월 카운터 · 컬러 <em>*</em></label><input id="ncPrevColor" type="number" min="0" step="1" placeholder="예: 22140"></div>' +
        '</div>') +
      '<div class="mfield"><label for="ncMemo">메모</label><textarea id="ncMemo" placeholder="설치 위치 · 방문 약속 등">' + esc(c.memo || '') + '</textarea></div>' +
      '<p class="m-error" id="ncErr"></p>';

    openModal({
      title: isEdit ? '거래처 정보 수정' : '거래처 추가',
      body: body,
      foot: '<span class="m-note">' + (isEdit ? '수정하면 D1에 바로 저장됩니다.' : '저장하면 이번 달 표에 <b>미입력</b> 상태로 들어갑니다.') + '</span>' +
        '<button type="button" class="btn btn-ghost" data-close>취소</button>' +
        '<button type="button" class="btn btn-primary" id="ncSave">' + (isEdit ? '수정 저장' : '거래처 저장') + '</button>',
      onMount: function () {
        $('#ncPlan').addEventListener('change', function () {
          var p = this.value;
          $('#ncBasicBw').value = PLANS[p].bw;
          $('#ncBasicColor').value = PLANS[p].color;
          if (!isEdit) $('#ncRent').value = PRICING[$('#ncModel').value][p];
        });
        $('#ncModel').addEventListener('change', function () {
          if (!isEdit) $('#ncRent').value = PRICING[this.value][$('#ncPlan').value];
        });

        $('#ncSave').addEventListener('click', function () {
          var btn = this;
          var name = $('#ncName').value.trim();
          var err = $('#ncErr');
          if (!name) { err.textContent = '거래처명을 입력해 주세요.'; $('#ncName').focus(); return; }
          var payload = {
            name: name,
            area: $('#ncRegion').value.trim(),
            model: $('#ncModel').value,
            plan: $('#ncPlan').value,
            base_fee: parseInt($('#ncRent').value, 10) || 0,
            basic_bw: parseInt($('#ncBasicBw').value, 10) || 0,
            basic_color: parseInt($('#ncBasicColor').value, 10) || 0,
            over_bw: parseInt($('#ncOverBw').value, 10) || 0,
            over_color: parseInt($('#ncOverColor').value, 10) || 0,
            service_cost: parseInt($('#ncService').value, 10) || 0,
            installed_at: $('#ncDate').value || '',
            expires_at: $('#ncExpiry').value || '',
            contact: $('#ncContact').value.trim(),
            phone: $('#ncPhone').value.trim(),
            serial_no: $('#ncSerial').value.trim(),
            manage_no: normalizeManageNo($('#ncManageNo').value),
            memo: $('#ncMemo').value.trim()
          };
          if (!isEdit) {
            var prevBw = parseInt($('#ncPrevBw').value, 10);
            var prevColor = parseInt($('#ncPrevColor').value, 10);
            if (isNaN(prevBw) || isNaN(prevColor)) {
              err.textContent = '전월 카운터(흑백·컬러)를 숫자로 입력해 주세요.';
              (isNaN(prevBw) ? $('#ncPrevBw') : $('#ncPrevColor')).focus();
              return;
            }
            payload.prev_bw = prevBw;
            payload.prev_color = prevColor;
            payload.start_bw = prevBw;
            payload.start_color = prevColor;
            payload.month = monthClosed(state.month) ? kstMonth() : state.month;
          }
          btn.disabled = true;
          var req = isEdit
            ? api('PUT', '/api/clients/' + encodeURIComponent(existing.id), { json: payload })
            : api('POST', '/api/clients', { json: payload });
          req.then(function () {
            closeModal();
            return loadAll().then(function () {
              renderAll();
              if (isEdit && state.drawerId === existing.id) renderDrawer(existing.id);
              toast(isEdit ? (name + ' 거래처 정보를 수정했습니다') : (name + ' 거래처를 추가했습니다 · 이번 달 카운터를 입력해 주세요'));
            });
          }).catch(function (e2) {
            btn.disabled = false;
            err.textContent = e2.message || '저장에 실패했습니다.';
          });
        });
      }
    });
  }

  function openCsv() {
    var sample = '거래처명,기종,요금제,기본료,전월흑백,전월컬러,담당자,연락처\n' +
      '첨단제일약국,DX C5760i,인기,140000,84200,6100,김약사,062-970-1122\n' +
      '수완영어학원,C5560i,기본,110000,152800,18400,박원장,062-955-3300\n' +
      '평동물류센터,C5550i,기본,100000,60400,5200,이과장,062-941-7700';
    var body = '' +
      '<p class="csv-help">구글 시트에서 <b>파일 → 다운로드 → CSV</b>로 받은 내용을 그대로 붙여넣으세요. 첫 줄이 머리글이면 자동으로 건너뜁니다.<br>' +
      '순서: <code>거래처명, 기종, 요금제, 기본료, 전월흑백, 전월컬러, 담당자, 연락처</code></p>' +
      '<div class="mfield"><label for="csvInput">CSV 붙여넣기</label>' +
      '<textarea id="csvInput" rows="7" spellcheck="false" style="min-height:132px; font-family:var(--mono); font-size:11.5px">' + esc(sample) + '</textarea></div>' +
      '<div class="csv-preview" id="csvPreview"></div>' +
      '<p class="m-error" id="csvErr"></p>' +
      '<p class="csv-help">※ 가져온 행은 서버(D1)에 <b>거래처 + 이번 달 카운터(전월 값)</b>로 저장됩니다.</p>';

    openModal({
      title: '구글 시트(CSV) 가져오기',
      body: body,
      foot: '<span class="m-note" id="csvCount">0행 인식</span>' +
        '<button type="button" class="btn btn-ghost" data-close>취소</button>' +
        '<button type="button" class="btn btn-primary" id="csvImport" disabled>가져오기</button>',
      onMount: function () {
        var parsed = [];
        function parse() {
          var text = $('#csvInput').value.replace(/\r/g, '');
          var lines = text.split('\n').filter(function (l) { return l.trim() !== ''; });
          parsed = [];
          var errs = [];
          lines.forEach(function (line, idx) {
            var cells = line.split(',').map(function (s) { return s.trim().replace(/^"|"$/g, ''); });
            if (idx === 0 && /거래처|name/i.test(cells[0])) return;
            if (cells.length < 2) { errs.push(idx + 1 + '행: 열이 부족합니다'); return; }
            var modelKey = Object.keys(MODELS).filter(function (k) {
              return MODELS[k].label.toLowerCase().replace(/\s/g, '') === (cells[1] || '').toLowerCase().replace(/\s/g, '') ||
                MODELS[k].full.toLowerCase().replace(/\s/g, '') === (cells[1] || '').toLowerCase().replace(/\s/g, '');
            })[0];
            var planKey = cells[2] && /인기/.test(cells[2]) ? 'popular' : cells[2] && /비즈/.test(cells[2]) ? 'biz' : 'basic';
            if (!cells[0]) { errs.push(idx + 1 + '행: 거래처명 없음'); return; }
            parsed.push({
              name: cells[0],
              model: modelKey || 'c5560i',
              modelRaw: cells[1] || 'C5560i',
              plan: planKey,
              rent: parseInt(cells[3], 10) || PRICING[modelKey || 'c5560i'][planKey],
              prevBw: parseInt(cells[4], 10) || 0,
              prevColor: parseInt(cells[5], 10) || 0,
              contact: cells[6] || '담당자 미기재',
              phone: cells[7] || '010-0000-0000'
            });
          });
          $('#csvCount').textContent = parsed.length + '행 인식';
          $('#csvImport').disabled = parsed.length === 0;
          $('#csvErr').textContent = errs.length ? errs.slice(0, 3).join(' · ') : '';
          $('#csvPreview').innerHTML = parsed.length ? '<table><thead><tr><th>거래처명</th><th>기종</th><th>요금제</th><th>기본료</th><th>전월 흑/컬러</th></tr></thead><tbody>' +
            parsed.slice(0, 5).map(function (p) {
              return '<tr><td>' + esc(p.name) + '</td><td>' + esc(MODELS[p.model].label) + '</td><td>' + PLANS[p.plan].name +
                '</td><td>' + num(p.rent) + '</td><td>' + num(p.prevBw) + ' / ' + num(p.prevColor) + '</td></tr>';
            }).join('') + '</tbody></table>' : '<p class="table-empty" style="padding:16px">붙여넣으면 미리보기가 나옵니다.</p>';
        }
        $('#csvInput').addEventListener('input', debounce(parse, 160));
        parse();
        $('#csvImport').addEventListener('click', function () {
          var btn = this;
          btn.disabled = true;
          btn.textContent = '가져오는 중…';
          var targetMonth = monthClosed(state.month) ? kstMonth() : state.month;
          var created = 0, failed = 0;
          var chain = Promise.resolve();
          parsed.forEach(function (p) {
            chain = chain.then(function () {
              return api('POST', '/api/clients', {
                json: {
                  name: p.name,
                  area: 'CSV 가져옴',
                  model: p.model,
                  plan: p.plan,
                  base_fee: p.rent,
                  basic_bw: PLANS[p.plan].bw,
                  basic_color: PLANS[p.plan].color,
                  contact: p.contact,
                  phone: p.phone,
                  memo: 'CSV로 가져온 거래처',
                  service_cost: 15000,
                  prev_bw: p.prevBw,
                  prev_color: p.prevColor,
                  start_bw: p.prevBw,
                  start_color: p.prevColor,
                  month: targetMonth
                }
              }).then(function () { created++; }).catch(function (e2) {
                if (e2 && e2.status === 401) throw e2;
                failed++;
              });
            });
          });
          chain.then(function () {
            closeModal();
            return loadAll().then(function () {
              renderAll();
              toast(created + '개 거래처를 가져왔습니다' + (failed ? ' · ' + failed + '개 실패' : '') + ' · 미입력 상태로 추가');
            });
          }).catch(function (e2) {
            btn.disabled = false;
            btn.textContent = '가져오기';
            $('#csvErr').textContent = e2.message || '가져오기에 실패했습니다.';
          });
        });
      }
    });
  }

  function openAddDoc() {
    var body = '' +
      '<div class="mfield"><label for="ndTitle">자료명 <em>*</em></label><input id="ndTitle" type="text" placeholder="예: DX C5760i 설치 체크리스트"></div>' +
      '<div class="mrow">' +
      '<div class="mfield"><label for="ndCat">분류</label><select id="ndCat">' +
      Object.keys(DOC_CATS).filter(function (k) { return k !== 'all'; }).map(function (k) {
        return '<option value="' + k + '">' + DOC_CATS[k].label + '</option>';
      }).join('') + '</select></div>' +
      '<div class="mfield"><label for="ndModel">기종</label><select id="ndModel">' +
      ['4기종 공통', 'C5550i', 'C5560i', 'DX C5750i', 'DX C5760i'].map(function (m) {
        return '<option>' + m + '</option>';
      }).join('') + '</select></div>' +
      '</div>' +
      '<div class="mrow">' +
      '<div class="mfield"><label for="ndVersion">버전 (선택)</label><input id="ndVersion" type="text" placeholder="예: v3 · 2026-12"></div>' +
      '<div class="mfield"><label for="ndFile">파일 업로드</label><input id="ndFile" type="file"><span class="hint">파일당 최대 4.9GB · R2 직접 업로드 · 누적 9GB 자동 차단</span></div>' +
      '</div>' +
      '<div class="mfield"><label for="ndUrl">또는 외부 링크 URL (선택)</label><input id="ndUrl" type="url" placeholder="https://forms.gle/… · 파일 대신 링크로 등록"></div>' +
      '<div class="mfield"><label for="ndDesc">설명</label><textarea id="ndDesc" placeholder="누구에게 어떤 때 보내는 자료인지 적어 두면 찾기 쉽습니다."></textarea></div>' +
      '<div class="up-progress" id="ndProgress" hidden>' +
      '<div class="up-track"><i id="ndBar"></i></div><span class="up-pct" id="ndPct">0%</span>' +
      '</div>' +
      '<p class="up-guide" id="ndGuide" hidden>업로드가 끝날 때까지 창을 닫지 마세요. 창을 닫으려면 ‘업로드 취소’를 눌러 주세요.</p>' +
      '<p class="up-stage" id="ndStage" hidden></p>' +
      '<p class="m-error" id="ndErr"></p>';

    openModal({
      title: '자료 등록',
      body: body,
      foot: '<span class="m-note">등록한 자료는 목록 맨 앞에 표시됩니다.</span>' +
        '<button type="button" class="btn btn-ghost" data-close>취소</button>' +
        '<button type="button" class="btn btn-primary" id="ndSave">자료 저장</button>',
      onMount: function () {
        $('#ndSave').addEventListener('click', function () {
          var btn = this;
          var title = $('#ndTitle').value.trim();
          var err = $('#ndErr');
          if (!title) { err.textContent = '자료명을 입력해 주세요.'; $('#ndTitle').focus(); return; }
          var file = $('#ndFile').files && $('#ndFile').files[0];
          var url = $('#ndUrl').value.trim();
          if (!file && !url) { err.textContent = '파일을 선택하거나 외부 링크 URL을 입력해 주세요.'; return; }
          if (!file && url && !/^https?:\/\//i.test(url)) { err.textContent = '외부 링크는 http:// 또는 https:// 로 시작해야 합니다.'; return; }
          btn.disabled = true;
          btn.textContent = file ? '업로드 중…' : '저장 중…';
          err.textContent = '';
          var p;
          var mySeq = uploadSeq;
          if (file) {
            if (file.size > MAX_DIRECT_BYTES) {
              err.textContent = '파일당 최대 4.9GB까지 업로드할 수 있습니다.';
              btn.disabled = false; btn.textContent = '자료 저장';
              return;
            }
            var u = state.usage;
            if (u && ((Number(u.r2_bytes) || 0) + file.size > (Number(u.r2_limit_bytes) || R2_LIMIT_BYTES))) {
              err.textContent = CAP_MESSAGE;
              btn.disabled = false; btn.textContent = '자료 저장';
              return;
            }
            var prog = $('#ndProgress');
            var bar = $('#ndBar');
            var pctEl = $('#ndPct');
            var stageEl = $('#ndStage');
            var guideEl = $('#ndGuide');
            var cancelBtn = $('#modalFoot [data-close]');
            mySeq = ++uploadSeq;
            uploadBusy = true;
            if (cancelBtn) {
              cancelBtn.textContent = '업로드 취소';
              cancelBtn.classList.remove('btn-ghost');
              cancelBtn.classList.add('btn-danger-ghost');
            }
            if (prog) prog.hidden = false;
            if (guideEl) guideEl.hidden = false;
            if (stageEl) { stageEl.hidden = false; stageEl.textContent = '업로드 준비 중…'; }
            p = uploadDirectToR2(file, {
              title: title,
              category: $('#ndCat').value,
              model: $('#ndModel').value,
              version: $('#ndVersion').value.trim(),
              description: $('#ndDesc').value.trim()
            }, function (loaded, total) {
              var pct = total ? Math.min(100, Math.round(loaded / total * 100)) : 0;
              if (bar) bar.style.width = pct + '%';
              if (pctEl) pctEl.textContent = pct + '%';
              btn.textContent = '업로드 중… ' + pct + '%';
            }, function (stageText) {
              if (stageEl) { stageEl.hidden = false; stageEl.textContent = stageText; }
            }, function () { return mySeq !== uploadSeq; });
          } else {
            p = api('POST', '/api/archive', {
              json: {
                title: title,
                category: $('#ndCat').value,
                model: $('#ndModel').value,
                version: $('#ndVersion').value.trim(),
                description: $('#ndDesc').value.trim(),
                external_url: url
              }
            });
          }
          p.then(function (res) {
            if (mySeq !== uploadSeq) return;   /* 취소된 업로드의 지연 응답 무시 */
            uploadBusy = false;
            closeModal(true);
            state.justAddedDocId = res.item && res.item.id;
            return loadAll().then(function () {
              renderAll();
              toast('자료를 등록했습니다');
            }).catch(function (e3) {
              toast('자료는 등록됐지만 목록을 불러오지 못했습니다: ' + (e3.message || ''));
            });
          }).catch(function (e2) {
            if (mySeq !== uploadSeq) return;   /* 취소된 업로드의 지연 응답 무시 */
            uploadBusy = false;
            btn.disabled = false;
            btn.textContent = '자료 저장';
            if (cancelBtn) {
              cancelBtn.textContent = '취소';
              cancelBtn.classList.add('btn-ghost');
              cancelBtn.classList.remove('btn-danger-ghost');
            }
            var g = $('#ndGuide'); if (g) g.hidden = true;
            var pr = $('#ndProgress'); if (pr) pr.hidden = true;
            var st = $('#ndStage'); if (st) st.hidden = true;
            err.textContent = e2.message || '등록에 실패했습니다.';
          });
        });
      }
    });
  }

  /* ---------------- CSV 내보내기 ---------------- */
  function exportCsv() {
    var rows = filteredRows();
    var head = ['거래처명', '기종', '지역', '요금제', '기본료', '기본매수흑', '기본매수컬러',
      '전월카운터흑', '전월카운터컬러', '당월카운터흑', '당월카운터컬러', '사용흑', '사용컬러', '초과요금', '청구합계', '상태', '관리번호'];
    var lines = [head.join(',')];
    rows.forEach(function (c) {
      var r = calcRow(c, state.month);
      lines.push([
        '"' + c.name.replace(/"/g, '""') + '"', MODELS[c.model].label, '"' + c.region + '"', planOf(c).name,
        c.rent, planOf(c).bw, planOf(c).color,
        r.prevCounter.bw, r.prevCounter.color,
        r.counter ? r.counter.bw : '', r.counter ? r.counter.color : '',
        r.used.bw, r.used.color, r.overFee, r.total, r.done ? '완료' : '미입력',
        '"' + (clientManageLabel(c) || '').replace(/"/g, '""') + '"'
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
    renderDocCats();
    renderDocs();
    renderUsage();
    renderRemote();
    renderLogs();
    if (state.tab === 'erp') renderErp();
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
      token = '';
      try { localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
      closeDrawer();
      state.clients = []; state.clientsById = {}; state.counters = {}; state.months = [];
      state.archive = []; state.logs = []; state.usage = null; state.month = null;
      state.meter = { supported: false, devices: [], logs: [], logs30: [], logs30Loaded: false, logs30Total: 0, now: '', month: '', loadedAt: '', needCounterPage: false };
      resetCounterViews();
      state.meterIssued = null;
      state.drawerId = null; state.justAddedDocId = null;
      showGate('');
      toast('로그아웃했습니다');
    });
    $('#pagePwBtn').addEventListener('click', openPagePwModal);
    $('#brandHome').addEventListener('click', function (e) {
      e.preventDefault();
      setTab('counter');
    });

    /* 탭 */
    $$('.tab').forEach(function (btn) {
      btn.addEventListener('click', function () { setTab(this.getAttribute('data-tab')); });
      btn.addEventListener('keydown', function (e) {
        var tabs = $$('.tab');
        var i = tabs.indexOf(this);
        var next = null;
        if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
        if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
        if (e.key === 'Home') next = tabs[0];
        if (e.key === 'End') next = tabs[tabs.length - 1];
        if (next) {
          e.preventDefault();
          next.focus();
          setTab(next.getAttribute('data-tab'));
        }
      });
    });

    /* 월 선택 */
    $('#monthSelect').addEventListener('change', function () {
      state.month = this.value;
      state.page = 1;
      renderMonthSelect();
      renderKpis();
      renderAlerts();
      renderFilters();
      renderTable();
      updateChips();
      renderCounterViews();
      if (state.tab === 'erp') renderErp();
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
      if (closeBtn) {
        if (isUploadBusy()) requestCancelUpload(); else closeModal();
        return;
      }
      var docCat = e.target.closest('[data-doc-cat]');
      if (docCat) {
        state.docCat = docCat.getAttribute('data-doc-cat');
        renderDocs();
        return;
      }
      var docCopy = e.target.closest('[data-doc-copy]');
      if (docCopy) {
        var item = archiveById(docCopy.getAttribute('data-doc-copy'));
        if (!item) return;
        var link = docDownloadUrl(item);
        if (!link) { toast('복사할 링크가 없습니다'); return; }
        copyText(link, item.r2_key
          ? '자료 다운로드 링크를 복사했습니다 · 문자·카카오톡에 붙여넣으세요'
          : '외부 링크를 복사했습니다');
        return;
      }
      var docDl = e.target.closest('[data-doc-dl]');
      if (docDl) {
        var item2 = archiveById(docDl.getAttribute('data-doc-dl'));
        if (!item2) return;
        var url = docDownloadUrl(item2);
        if (!url) { toast('다운로드할 파일이 없습니다'); return; }
        if (item2.r2_key) {
          var a = document.createElement('a');
          a.href = url;
          a.rel = 'noopener';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
        } else {
          window.open(url, '_blank', 'noopener');
        }
        return;
      }
      var docDel = e.target.closest('[data-doc-del]');
      if (docDel) {
        var item3 = archiveById(docDel.getAttribute('data-doc-del'));
        if (!item3) return;
        confirmModal('자료 삭제', '<b>' + esc(item3.title) + '</b> 자료를 R2 저장소와 목록에서 삭제합니다. 되돌릴 수 없습니다.', '삭제', function () {
          api('DELETE', '/api/archive/' + encodeURIComponent(item3.id)).then(function () {
            closeModal();
            if (state.justAddedDocId === item3.id) state.justAddedDocId = null;
            return loadAll().then(function () { renderAll(); toast('자료를 삭제했습니다'); });
          }).catch(function (err2) { toast('삭제 실패: ' + err2.message); });
        });
        return;
      }
      var logDel = e.target.closest('[data-log-del]');
      if (logDel) {
        var lid = logDel.getAttribute('data-log-del');
        confirmModal('운영 기록 삭제', '이 운영 기록을 삭제합니다. 되돌릴 수 없습니다.', '삭제', function () {
          api('DELETE', '/api/erp/logs/' + encodeURIComponent(lid)).then(function () {
            closeModal();
            return loadLogs();
          }).then(function () {
            renderLogs();
            renderErp();
            toast('운영 기록을 삭제했습니다');
          }).catch(function (err3) { toast('삭제 실패: ' + err3.message); });
        });
        return;
      }
      var tool = e.target.closest('[data-tool]');
      if (tool) {
        state.remoteTool = tool.getAttribute('data-tool');
        renderRemote();
        return;
      }
      var meterApplyBtn = e.target.closest('[data-meter-apply]');
      if (meterApplyBtn) { applyMeterDevice(meterApplyBtn.getAttribute('data-meter-apply'), false); return; }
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
    });
    counterPanel.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target.classList.contains('cur-in')) {
        e.target.blur();
      }
    });

    /* 버튼 */
    $('#addClientBtn').addEventListener('click', function () { openClientModal(null); });
    $('#csvBtn').addEventListener('click', openCsv);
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
    $('#addDocBtn').addEventListener('click', openAddDoc);
    $('#docSearch').addEventListener('input', debounce(function () {
      state.docQ = this.value;
      renderDocs();
    }, 160));

    /* ERP 운영 기록 */
    $('#logClient').addEventListener('change', function () { state.logClientId = this.value; });
    $('#logForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var clientId = $('#logClient').value;
      var summaryText = $('#logSummary').value.trim();
      var err = $('#logErr');
      if (!clientId) { err.textContent = '거래처를 선택해 주세요.'; return; }
      if (!summaryText) { err.textContent = '내용을 입력해 주세요.'; $('#logSummary').focus(); return; }
      err.textContent = '';
      var btn = $('#logAddBtn');
      btn.disabled = true;
      btn.textContent = '저장 중…';
      api('POST', '/api/erp/logs', {
        json: {
          client_id: clientId,
          kind: $('#logKind').value,
          summary: summaryText,
          cost: parseInt($('#logCost').value, 10) || 0
        }
      }).then(function () {
        $('#logSummary').value = '';
        $('#logCost').value = '';
        return loadLogs();
      }).then(function () {
        renderLogs();
        renderErp();
        toast('운영 기록을 추가했습니다');
      }).catch(function (e2) {
        err.textContent = e2.message || '저장하지 못했습니다.';
      }).then(function () {
        btn.disabled = false;
        btn.textContent = '기록 추가';
      });
    });

    /* 원격지원 */
    $('#remoteClient').addEventListener('change', function () {
      state.remoteClientId = this.value;
      renderRemote();
    });
    $('#remoteCode').addEventListener('input', function () {
      $('#remoteMsg').textContent = remoteText();
    });
    $('#copyMsgBtn').addEventListener('click', function () {
      copyText(remoteText(), '안내 문자를 복사했습니다 · 문자·카카오톡에 붙여넣으세요');
    });
    $('#smsBtn').addEventListener('click', function () {
      var c = clientById(state.remoteClientId);
      var phone = (c ? c.phone : '010-6822-9088').replace(/[^0-9]/g, '');
      var url = 'sms:' + phone + '?body=' + encodeURIComponent(remoteText());
      window.location.href = url;
    });

    /* 모달 / 드로어 닫기 */
    $('#modalClose').addEventListener('click', function () {
      if (isUploadBusy()) { requestCancelUpload(); return; }
      closeModal();
    });
    /* 모달 바깥(백드롭) 클릭으로는 닫지 않는다 — 작성 중 실수로 누르면 입력 내용이 날아가므로
       닫기는 ×(modalClose) · 취소/닫기 버튼 · ESC · 저장 완료 시에만 한다 */
    $('#drawerScrim').addEventListener('click', closeDrawer);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!$('#modalWrap').hidden) {
          if (isUploadBusy()) { toast('업로드가 끝날 때까지 창을 닫을 수 없습니다'); return; }
          closeModal();
        } else if (!$('#drawer').hidden) closeDrawer();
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
    if (token) {
      setGateBusy(true);
      loadAll().then(function () {
        setGateBusy(false);
        openApp(true);
      }).catch(function (err) {
        setGateBusy(false);
        if (!err || err.status !== 401) {
          showGate('서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.');
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
