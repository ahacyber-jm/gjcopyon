/* =========================================================
   카피온 에러코드 사전 (/error/) — 로그인 게이트 · 세션 검증
   사전 화면과 검색은 error-dict.js (window.CopyonErrDict) 가 그린다.
   정적 데이터이므로 로그인 게이트는 Worker /api/session?scope=error 로 검증한다.
   ========================================================= */
(function () {
  'use strict';

  var API_BASE = 'https://copyon-portal-api.ahacyber.workers.dev';
  var PAGE_SCOPE = 'error';
  var TOKEN_KEY = 'copyon_portal_token';        /* 통합 포털과 함께 쓰는 토큰 (통합 비밀번호로 로그인했을 때) */
  var SCOPE_TOKEN_KEY = 'copyon_error_token';   /* 에러코드 페이지 전용 비밀번호로 로그인했을 때 */
  var token = '';
  var tokenStore = '';
  var dictShown = false;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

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

  function toast(msg) {
    var el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    el.classList.add('is-on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () {
      el.classList.remove('is-on');
      setTimeout(function () { el.hidden = true; }, 220);
    }, 2600);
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
    $$('.gate-chip .gs').forEach(function (el) { el.textContent = '연결됨'; });
    if (window.CopyonErrDict && window.CopyonErrDict.init) {
      window.CopyonErrDict.init('', 'dict');
      dictShown = true;
    }
    window.scrollTo(0, 0);
    if (!fromRestore) toast('에러코드 사전이 열렸습니다');
  }

  function setGateBusy(busy) {
    var btn = $('#gateForm button[type="submit"]');
    if (!btn) return;
    btn.disabled = !!busy;
    btn.textContent = busy ? '확인 중…' : '에러코드 사전 열기';
  }

  function checkSession(tk) {
    return fetch(API_BASE + '/api/session?scope=' + PAGE_SCOPE, { headers: { 'Authorization': 'Bearer ' + tk } })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          return { ok: res.ok && !!(data && data.ok), status: res.status, data: data };
        });
      });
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
    fetch(API_BASE + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pw, scope: PAGE_SCOPE })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { status: res.status, ok: res.ok, data: data };
      });
    }).then(function (r) {
      if (!r.ok || !r.data || r.data.ok === false) {
        var msg = (r.data && r.data.error) || '로그인에 실패했습니다.';
        if (r.status === 401) msg = '비밀번호가 맞지 않습니다.';
        var e = new Error(msg);
        e.status = r.status;
        throw e;
      }
      storeToken(r.data.token, r.data.shared !== false);
      $('#gatePw').value = '';
      err.textContent = '';
      $('#gateField').classList.remove('is-bad');
      setGateBusy(false);
      openApp(false);
    }).catch(function (e) {
      setGateBusy(false);
      err.textContent = (e && e.message) || '로그인에 실패했습니다.';
      $('#gateField').classList.add('is-bad');
      form.classList.remove('is-shake');
      void form.offsetWidth;
      form.classList.add('is-shake');
      $('#gatePw').focus();
    });
  }

  function bind() {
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
      showGate('');
      toast('로그아웃했습니다');
    });
    $('#brandHome').addEventListener('click', function (e) {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  function init() {
    var d = new Date();
    var days = ['일', '월', '화', '수', '목', '금', '토'];
    var tl = $('#todayLabel');
    if (tl) tl.textContent = d.getFullYear() + '. ' + (d.getMonth() + 1) + '. ' + d.getDate() + ' (' + days[d.getDay()] + ')';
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
        setGateBusy(false);
        openApp(true);
        return;
      }
      setGateBusy(false);
      if (res.status === 401) {
        try { localStorage.removeItem(stored.key); } catch (e) { /* ignore */ }
        showGate('');
      } else if (res.status === 403) {
        /* 토큰은 살아 있지만 에러코드 페이지 전용 비밀번호가 필요하다 — 다른 페이지 토큰은 지우지 않는다 */
        showGate('에러코드 페이지 전용 비밀번호로 로그인해 주세요.');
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
