/* =========================================================
   카피온 에러코드 사전 (/error/) — 캐논 에러코드 사전 · 현장 해결사례
   55·57 / iR-ADV 58 / 35·37·38·39 시리즈별 서비스코드 사전,
   코드·증상 검색, 코드 칩 필터, 현장 해결사례(사진 확대), SNMP 경보·상태 표.
   페이지(/error/)에서는 #errModal 없이 본문에 바로 그리고,
   #errModal 이 있는 모달 화면(기존 /1/ 패치)에서는 모달로 연다.
   데이터: error-data.js (window.COPYON_ERR_DATA) · 사진: assets/error-cases/
   ========================================================= */
(function () {
  'use strict';

  var DATA = window.COPYON_ERR_DATA || null;
  var ERR = DATA ? DATA.dicts.d557 : null;
  var ERR_DICTS = DATA ? {
    dict: ERR,
    '58': DATA.dicts.d58,
    '3537': DATA.dicts.d3537,
    '38': DATA.dicts.d38,
    '39': DATA.dicts.d39
  } : {};
  var CASES = DATA && DATA.cases ? DATA.cases : [];
  var ERR_FAM_KEYS = ['3537', '38', '39'];
  var ERR_FAM_LABEL = { '3537': '35·37', '38': '38', '39': '39' };
  var ERR_GRP_DICT_ORDER = ['DOOR', 'HV', 'IQ', 'JAM', 'PCB', 'SETUP'];
  var ERR_COLOR = { '01': 'Y(노랑)', '02': 'M(마젠타)', '03': 'C(청록)', '04': 'Bk(검정)' };
  var ERR_COLOR_FAMILY = { E020: 1, E021: 1, E025: 1, E027: 1 };

  var st = {
    mode: 'dict',      /* 'dict' 55·57 | '58' iR-ADV 58 | '35' 35·37·38·39 */
    scope: '557',      /* dict 모드 해결사례 범위: '557' 기본 | 'all' 전체 */
    code58: '',
    code35: '',
    fam35: 'all'
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------- 코드 정규화 · 사전 조회 ---------------- */
  function errFamLabel(keys) {
    keys = (keys || []).slice().sort(function (a, b) { return ERR_FAM_KEYS.indexOf(a) - ERR_FAM_KEYS.indexOf(b); });
    if (!keys.length) return '';
    if (keys.length === 3) return '35·37·38·39';
    if (keys.length === 2 && keys.indexOf('3537') >= 0 && keys.indexOf('38') >= 0) return '35·37·38';
    if (keys.length === 2 && keys.indexOf('3537') >= 0 && keys.indexOf('39') >= 0) return '35·37·39';
    if (keys.length === 2) return '38·39';
    return ERR_FAM_LABEL[keys[0]] || keys[0];
  }
  function errNorm(raw) {
    var s = String(raw == null ? '' : raw).toUpperCase().replace(/[\s_·]/g, '');
    if (!s) return '';
    if (/^[0-9A-F]{3}(-?[0-9A-F]{3,4})?$/.test(s)) s = 'E' + s;
    return s.replace(/^E([0-9A-F]{3})([0-9A-F]{3,4})$/, 'E$1-$2');
  }
  /* E5F0·E57B 처럼 대분류에 문자가 섞이는 피니셔 코드도 있다. */
  function errIsCode(s) { return /^E[0-9A-F]{3}(-[0-9A-F]{3,4})?$/.test(s); }

  function errSubsOf(mainCode, D) {
    D = D || ERR;
    if (!D) return [];
    var out = [];
    for (var k in D.sub) {
      if (Object.prototype.hasOwnProperty.call(D.sub, k) && k.indexOf(mainCode + '-') === 0) out.push(k);
    }
    return out.sort();
  }

  function errEntry(raw, D) {
    D = D || ERR;
    if (!D) return null;
    var key = errNorm(raw);
    if (!key) return null;
    var out = { code: key, kind: 'none', main: null, entry: null, color: '', approx: false };
    if (D.grp && D.grp[key]) { out.main = D.grp[key]; out.kind = 'grp'; return out; }
    if (D.main[key]) { out.main = D.main[key]; out.kind = 'main'; return out; }
    if (D.sub[key]) {
      out.entry = D.sub[key];
      out.main = D.main[key.slice(0, 4)] || null;
      out.kind = 'sub';
      return out;
    }
    if (errIsCode(key) && key.length > 4) {
      out.main = D.main[key.slice(0, 4)] || null;
      var fam = key.slice(0, 4);
      var m = key.match(/^(E[0-9A-F]{3})-(0[1-4])([0-9A-F]{2})$/i);
      if (m && ERR_COLOR_FAMILY[fam] && m[2] !== '01') {
        var alt = m[1] + '-01' + m[3].toUpperCase();
        if (D.sub[alt]) {
          var base = D.sub[alt];
          var letter = { '01': 'Y', '02': 'M', '03': 'C', '04': 'Bk' }[m[2]];
          var nm = base.n || '';
          var first = nm.split(' ')[0];
          if (first === 'Y' || first === 'M' || first === 'C' || first === 'Bk') nm = letter + nm.slice(first.length);
          out.entry = { n: nm, c: base.c, a: base.a, w: base.w };
          out.color = ERR_COLOR[m[2]] || '';
          out.kind = 'sub'; out.approx = true; out.approxSub = alt;
          return out;
        }
      }
      if (out.main) out.kind = 'main';
      return out;
    }
    return null;
  }

  function errTextSearch(raw, D) {
    D = D || ERR;
    if (!D) return [];
    var words = String(raw || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    function hit(hay) {
      var h = String(hay || '').toLowerCase();
      for (var i = 0; i < words.length; i++) { if (h.indexOf(words[i]) < 0) return false; }
      return true;
    }
    var cards = [], k, e;
    if (D.grp) {
      for (k in D.grp) {
        if (!Object.prototype.hasOwnProperty.call(D.grp, k)) continue;
        e = D.grp[k];
        if (hit(k + ' ' + (e.n || '') + ' ' + (e.s || '') + ' ' + (e.l || '') + ' ' + (e.c || '') + ' ' +
          (e.a || []).join(' ') + ' ' + (e.x || []).join(' '))) {
          cards.push({ code: k, kind: 'grp', main: e, entry: null, color: '', approx: false });
        }
      }
    }
    for (k in D.main) {
      if (!Object.prototype.hasOwnProperty.call(D.main, k)) continue;
      e = D.main[k];
      if (hit(k + ' ' + (e.n || '') + ' ' + (e.s || '') + ' ' + (e.c || '') + ' ' + (e.a || []).join(' '))) {
        cards.push({ code: k, kind: 'main', main: e, entry: null, color: '', approx: false });
      }
    }
    for (k in D.sub) {
      if (!Object.prototype.hasOwnProperty.call(D.sub, k)) continue;
      e = D.sub[k];
      if (hit(k + ' ' + (e.n || '') + ' ' + (e.c || ''))) {
        cards.push({ code: k, kind: 'sub', main: D.main[k.slice(0, 4)] || null, entry: e, color: '', approx: false });
      }
    }
    return cards;
  }

  /* ---------------- 현장 해결사례 (정적 데이터) ---------------- */
  function errCaseFamily(code) { return errNorm(code).slice(0, 4); }
  /* iR-ADV 58 전용 보기 — model에 58시리즈가 들어간 사례.
     37·38·57·58 공용처럼 옛 계열이 앞에 붙은 사례는 55·57 쪽에 둔다. */
  function is58Case(c) {
    var m = String((c && c.model) || '');
    if (!/58/.test(m)) return false;
    if (/(^|[·,\s])3[78]([·,]|$|\s)/.test(m)) return false;
    return true;
  }
  /* iR-ADV 33·35·37·38·39 전용 보기 — model에 33/35/37/38/39시리즈가 들어간 사례. */
  function is353738Case(c) {
    var m = String((c && c.model) || '');
    return /3[35789]/.test(m);
  }
  /* 순수 33·35·37·38·39 전용 사례(모델명에 55/57/58이 없음) → 55·57 기본 화면에서는 뺀다. */
  function is353738Only(c) {
    var m = String((c && c.model) || '');
    return is353738Case(c) && !/5[578]/.test(m);
  }
  function errCasesFor(code) {
    var fam = errCaseFamily(code);
    if (!fam) return [];
    return CASES.filter(function (c) {
      if (errCaseFamily(c.code) !== fam) return false;
      if (st.scope !== 'all' && (is58Case(c) || is353738Only(c))) return false;
      return true;
    });
  }
  function errCases58For(code) {
    var fam = errCaseFamily(code);
    if (!fam) return [];
    return CASES.filter(function (c) {
      return is58Case(c) && errCaseFamily(c.code) === fam;
    });
  }
  function errCases35For(code) {
    var fam = errCaseFamily(code);
    if (!fam) return [];
    return CASES.filter(function (c) {
      return is353738Only(c) && errCaseFamily(c.code) === fam;
    });
  }
  function errTipsOf(item) {
    var ent = item.entry || {};
    var main = item.main || {};
    if (ent.x && ent.x.length) return ent.x;
    return (main.x || []);
  }
  function casePhotos(c) {
    if (!c || !c.photos) return [];
    var list = c.photos;
    if (!Array.isArray(list)) return [];
    return list.filter(function (k) { return typeof k === 'string' && k.indexOf('assets/error-cases/') === 0; }).slice(0, 5);
  }
  function casePhotoUrl(key) { return String(key || ''); }

  function errCaseRow(c) {
    var meta = c.model || '';
    var photos = casePhotos(c);
    return '<div class="ec-case" data-case-id="' + esc(String(c.id || '')) + '">' +
      '<div class="body">' +
      (meta ? '<div class="meta">' + esc(meta) + '</div>' : '') +
      '<div class="note">' + (c.title ? '<b>' + esc(c.title) + '</b> ' : '') + esc(c.body || '') + '</div>' +
      (photos.length ? '<div class="ec-photos">' + photos.map(function (k) {
        return '<img class="ec-photo" loading="lazy" decoding="async" src="' + esc(casePhotoUrl(k)) + '"' +
          ' data-photo="' + esc(k) + '" alt="해결사례 사진" title="눌러서 크게 보기">';
      }).join('') + '</div>' : '') +
      '</div></div>';
  }

  function errCasesHtml(item) {
    var code = esc(item.code);
    var tips = errTipsOf(item);
    var cases = errCasesFor(item.code);
    var html = '<div class="ec-cases">' +
      '<div class="ec-cases-head"><b>현장 해결사례</b><span>기록 ' + cases.length + '건</span></div>';
    if (tips.length) {
      html += '<div class="ec-tip"><b>사전 기본 팁</b><ul>' +
        tips.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>';
    }
    cases.forEach(function (c) { html += errCaseRow(c); });
    if (st.scope !== 'all') {
      var hidden58 = errCases58For(item.code).length;
      if (hidden58) {
        html += '<div class="ec-58note">iR-ADV 58 시리즈 사례 ' + hidden58 + '건은 ' +
          '<button class="ec-58link" type="button" data-58open="' + code + '">[iR-ADV 58]</button> 전용 화면에서 볼 수 있습니다.</div>';
      }
      var hidden35 = errCases35For(item.code).length;
      if (hidden35) {
        html += '<div class="ec-58note">35·37·38·39 시리즈 사례 ' + hidden35 + '건은 ' +
          '<button class="ec-58link" type="button" data-35open="' + code + '">[35·37·38·39]</button> 전용 화면에서 볼 수 있습니다.</div>';
      }
    }
    return html + '</div>';
  }

  /* 사진 크게 보기 */
  function openCaseLightbox(path) {
    var box = $('#ecLightbox');
    var img = $('#ecLightboxImg');
    if (!box || !img || !path) return;
    img.src = casePhotoUrl(path);
    box.hidden = false;
  }
  function closeCaseLightbox() {
    var box = $('#ecLightbox');
    if (!box || box.hidden) return false;
    box.hidden = true;
    var img = $('#ecLightboxImg');
    if (img) img.removeAttribute('src');
    return true;
  }

  /* ---------------- 사전 카드 ---------------- */
  function errCardHtml(item, D) {
    D = D || ERR;
    var main = item.main || {};
    var ent = item.entry || {};
    var name = ent.n || main.n || '';
    var cause = ent.c || (!item.entry ? main.c : '') || '';
    var acts = (ent.a && ent.a.length) ? ent.a : (main.a || []);
    var warn = ent.w || main.w || '';
    var sec = main.s ? main.s + (main.l ? ' · ' + main.l : '') : '';
    var isGrp = item.kind === 'grp';
    var html = '<div class="ec-card' + (item.kind === 'sub' ? ' hit' : '') + (isGrp ? ' grp' : '') + '">' +
      '<div class="ec-head"><span class="ec-code">' + esc(item.code) + '</span>' +
      (name ? '<span class="ec-name">' + esc(name) + '</span>' : '') +
      (item.famLabel ? '<span class="ec-badge ec-fambadge">' + esc(item.famLabel) + ' 시리즈</span>' : '') +
      (isGrp ? '<span class="ec-badge">공통 증상</span>' : '') +
      (item.color ? '<span class="ec-sec">' + esc(item.color) + '</span>' : '') +
      (sec && (item.kind !== 'sub' || item.approx) ? '<span class="ec-sec">' + esc(sec) + '</span>' : '') +
      '</div>';
    if (item.approx) html += '<div class="ec-note">기기에 찍힌 번호와 꼭 같은 세부코드는 사전에 없습니다. 같은 계통의 세부코드' + (item.approxSub ? '(<b>' + esc(item.approxSub) + '</b>)' : '') + '로 안내합니다.</div>';
    if (cause) html += '<p class="ec-cause"><b>원인</b>' + esc(cause) + '</p>';
    if (acts.length) {
      html += '<ol class="ec-act">' + acts.map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('') + '</ol>';
    }
    if (warn) html += '<p class="ec-warn">주의 · ' + esc(warn) + '</p>';
    if (!item.noCases) html += errCasesHtml(item);
    var subs = errSubsOf(item.code.slice(0, 4), D);
    if (subs.length && item.kind !== 'sub') {
      html += '<div class="ec-subs">' + subs.slice(0, 14).map(function (s) {
        var se = (D && D.sub[s]) || {};
        return '<button class="ec-sub" type="button" data-err="' + esc(s) + '" title="' + esc(se.n || s) + '">' + esc(s) + '</button>';
      }).join('') + '</div>';
    }
    if (item.kind === 'sub' && main.n) {
      html += '<div class="ec-subs"><button class="ec-sub" type="button" data-err="' + esc(item.code.slice(0, 4)) + '">' +
        esc(item.code.slice(0, 4)) + ' ' + esc(main.n) + ' (대분류)</button></div>';
    }
    return html + '</div>';
  }

  function errAlertCard(num, D) {
    D = D || ERR;
    var name = (D.alert || {})[String(num)];
    if (!name) return '';
    return '<div class="ec-card hit"><div class="ec-head"><span class="ec-code">경보 ' + esc(num) + '</span>' +
      '<span class="ec-name">' + esc(name) + '</span><span class="ec-sec">SNMP 경보 코드</span></div>' +
      '<p class="ec-cause"><b>의미</b>기기 SNMP(prtAlertTable)가 알려 주는 경보 종류입니다. 에러 코드와 같이 뜨면 에러 코드 쪽을 먼저 보세요.</p></div>';
  }

  function errSearch(raw, D) {
    D = D || ERR;
    var code = errNorm(raw);
    if (code && D && D.grp && D.grp[code]) {
      return [{ code: code, kind: 'grp', main: D.grp[code], entry: null, color: '', approx: false }];
    }
    if (code && errIsCode(code)) {
      var one = errEntry(code, D);
      var cards = [];
      if (one && (one.main || one.entry)) {
        if (!one.entry && one.main && one.code.length > 4) {
          var subs = errSubsOf(one.code.slice(0, 4), D);
          one.approx = true;
          if (subs.length === 1) {
            one.entry = D.sub[subs[0]];
            one.approxSub = subs[0];
            one.kind = 'sub';
          }
        }
        cards.push(one);
      }
      return cards;
    }
    if (/^\d{1,2}$/.test(String(raw || '').trim())) {
      var ac = errAlertCard(String(raw).trim(), D);
      if (ac) return [{ html: ac }];
    }
    return errTextSearch(raw, D);
  }

  function errAlertTableHtml() {
    if (!ERR || !ERR.alert) return '';
    var rows = [];
    for (var k in ERR.alert) { if (Object.prototype.hasOwnProperty.call(ERR.alert, k)) rows.push([k, ERR.alert[k]]); }
    rows.sort(function (a, b) { return Number(a[0]) - Number(b[0]); });
    var bits = Object.keys(ERR.bit || {});
    return '<details class="ec-more"><summary>경보·상태 코드 표 (SNMP)</summary>' +
      '<table><thead><tr><th>코드</th><th>뜻</th></tr></thead><tbody>' +
      rows.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') +
      '</tbody></table>' +
      '<p class="ec-foot">기기 상태 코드: ' + Object.keys(ERR.status || {}).map(function (k) { return k + '=' + ERR.status[k]; }).join(' · ') + '</p>' +
      (bits.length ? '<p class="ec-foot">상태 비트: ' + bits.map(function (b) { return esc(b) + '=' + esc(ERR.bit[b]); }).join(' · ') + '</p>' : '') +
      '</details>';
  }

  /* ---------------- 정렬 · 칩 ---------------- */
  function errChipKey(code) {
    var k = errNorm(code);
    return errIsCode(k) ? k.slice(0, 4) : k;
  }
  function errCodeSortKey(code) {
    var k = errChipKey(code);
    return [errIsCode(k) ? 0 : 1, k];
  }
  function errCmpCode(a, b) {
    var ka = errCodeSortKey(a), kb = errCodeSortKey(b);
    if (ka[0] !== kb[0]) return ka[0] - kb[0];
    return ka[1] < kb[1] ? -1 : (ka[1] > kb[1] ? 1 : 0);
  }
  function errCaseCmp(a, b) {
    var ka = errCodeSortKey(a && a.code), kb = errCodeSortKey(b && b.code);
    if (ka[0] !== kb[0]) return ka[0] - kb[0];
    if (ka[1] !== kb[1]) return ka[1] < kb[1] ? -1 : 1;
    var ca = errNorm(a && a.code), cb = errNorm(b && b.code);
    if (ca !== cb) return ca < cb ? -1 : 1;
    return Number((b && b.id) || 0) - Number((a && a.id) || 0);
  }
  function errScopeCases() {
    if (st.scope === 'all') return CASES.slice();
    return CASES.filter(function (c) { return !is58Case(c) && !is353738Only(c); });
  }
  function errChipCounts() {
    var cases = errScopeCases(), counts = {};
    cases.forEach(function (c) {
      var k = errChipKey(c.code);
      if (k) counts[k] = (counts[k] || 0) + 1;
    });
    return { cases: cases, counts: counts };
  }
  function renderErrGroups() {
    var box = $('#errGroups');
    if (!box) return;
    var info = errChipCounts();
    var cur = errNorm($('#errInput').value);
    var keys = Object.keys(info.counts).filter(function (k) { return errIsCode(k); });
    keys.sort(errCmpCode);
    var grps = ERR_GRP_DICT_ORDER.filter(function (g) { return (ERR && ERR.grp && ERR.grp[g]) || info.counts[g]; });
    var html = '<button class="ec-58chip" type="button" data-err="" aria-pressed="' + (cur === '' ? 'true' : 'false') + '">전체<span>' + info.cases.length + '</span></button>';
    keys.concat(grps).forEach(function (k) {
      var ttl = (ERR && ERR.grp && ERR.grp[k] && ERR.grp[k].n) || ((ERR && ERR.main && ERR.main[k] && ERR.main[k].n) || '');
      html += '<button class="ec-58chip" type="button" data-err="' + esc(k) + '" aria-pressed="' + (cur === k ? 'true' : 'false') + '" title="' + esc(ttl) + '">' + esc(k) + '<span>' + (info.counts[k] || 0) + '</span></button>';
    });
    box.innerHTML = html;
  }
  function markErrGroups() {
    var box = $('#errGroups');
    if (!box) return;
    var cur = errNorm($('#errInput').value);
    $$('[data-err]', box).forEach(function (b) {
      b.setAttribute('aria-pressed', (b.getAttribute('data-err') || '') === cur ? 'true' : 'false');
    });
  }

  function err58Card(c) {
    var photos = casePhotos(c);
    return '<div class="ec-card ec-58card" data-case-id="' + esc(String(c.id || '')) + '">' +
      '<div class="ec-head"><span class="ec-code">' + esc(c.code || '') + '</span>' +
      (c.model ? '<span class="ec-sec">' + esc(c.model) + '</span>' : '') +
      '<span class="ec-title">' + esc(c.title || '') + '</span></div>' +
      '<div class="ec-body">' + esc(c.body || '') + '</div>' +
      (photos.length ? '<div class="ec-photos">' + photos.map(function (k) {
        return '<img class="ec-photo" loading="lazy" decoding="async" src="' + esc(casePhotoUrl(k)) + '"' +
          ' data-photo="' + esc(k) + '" alt="해결사례 사진" title="눌러서 크게 보기">';
      }).join('') + '</div>' : '') +
      '</div>';
  }

  /* [에러 코드] 기본 화면 — 55·57 해결사례 전체를 에러코드 순서대로 펼친다. */
  function errDictOverviewHtml() {
    var cases = errScopeCases().sort(errCaseCmp);
    var scopeLab = st.scope === 'all' ? '전체(58·35 포함)' : '55·57';
    var html = '<div class="ec-58count">' + scopeLab + ' 현장 해결사례 ' + cases.length + '건 · 에러코드 순</div>';
    if (!cases.length) {
      html += '<div class="ec-empty">해결사례가 아직 없습니다.</div>';
    } else {
      html += '<div class="ec-58grid">' + cases.map(err58Card).join('') + '</div>';
    }
    html += '<div class="ec-guide" style="margin-top:10px">위 코드 칩이나 코드(예: <b>E808</b>)·증상(정착·팬·토너·문열림)을 검색하면 <b>사전 설명과 조치</b>를 함께 보여 줍니다. 코드가 없는 증상은 <b>공통 증상 그룹</b>(DOOR·HV·IQ·JAM·PCB·SETUP)으로 모았습니다.<br>iR-ADV C58 시리즈 전용 해결사례는 상단 <b>[iR-ADV 58 전용]</b> 탭에서, 35·37·38·39시리즈 사례는 <b>[35·37·38·39 전용]</b> 탭에서 따로 볼 수 있습니다.</div>' +
      errAlertTableHtml();
    return html;
  }

  /* ---------------- iR-ADV 58 전용 보기 ---------------- */
  function err58All() { return CASES.filter(is58Case); }
  function err58Codes() {
    var seen = {}, out = [];
    err58All().forEach(function (c) {
      var k = errChipKey(c.code);
      if (k && !seen[k]) { seen[k] = 1; out.push(k); }
    });
    return out.sort(errCmpCode);
  }
  function renderErr58Codes() {
    var bar = $('#err58Codes');
    if (!bar) return;
    if (st.mode !== '58') { bar.hidden = true; bar.innerHTML = ''; return; }
    bar.hidden = false;
    var all = err58All();
    var html = '<button class="ec-58chip" type="button" data-58code="" aria-pressed="' + (st.code58 === '' ? 'true' : 'false') + '">전체<span>' + all.length + '</span></button>';
    err58Codes().forEach(function (k) {
      var n = all.filter(function (c) { return errChipKey(c.code) === k; }).length;
      html += '<button class="ec-58chip" type="button" data-58code="' + esc(k) + '" aria-pressed="' + (st.code58 === k ? 'true' : 'false') + '">' + esc(k) + '<span>' + n + '</span></button>';
    });
    bar.innerHTML = html;
  }

  /* ---------------- 시리즈별 사전 + 해결사례 함께 보기 ---------------- */
  function errSpecDicts() {
    if (st.mode === '58') return [['58', ERR_DICTS['58']]];
    if (st.mode === '35') {
      var fam = st.fam35 || 'all';
      if (fam !== 'all') return [[fam, ERR_DICTS[fam]]];
      return ERR_FAM_KEYS.map(function (k) { return [k, ERR_DICTS[k]]; });
    }
    return [['557', ERR_DICTS.dict]];
  }
  function errSpecModeLabel() {
    if (st.mode === '58') return 'iR-ADV 58 (DX C5800)';
    if (st.mode === '35') {
      var fam = st.fam35 || 'all';
      if (fam === '3537') return '35·37 (C3500/C3700)';
      if (fam === '38') return '38 (DX C3800)';
      if (fam === '39') return '39 (DX C3900)';
      return '35·37·38·39 (기종별 구분)';
    }
    return '55·57';
  }
  function errItemSig(it) {
    if (!it) return '';
    if (it.html) return 'html§' + it.html;
    var m = it.main || {}, e = it.entry || {};
    return [it.code, it.kind, m.n || '', m.s || '', m.l || '', m.c || '', (m.a || []).join('|'), m.w || '',
      e.n || '', e.c || '', (e.a || []).join('|'), e.w || ''].join('§');
  }
  function errSpecSearch(q) {
    var dicts = errSpecDicts();
    var list = [], present = {};
    dicts.forEach(function (pair) {
      var key = pair[0], D = pair[1];
      if (!D) return;
      var items = errSearch(q, D) || [];
      if (items.length) present[key] = true;
      items.forEach(function (it) { list.push({ key: key, item: it }); });
    });
    var groups = [], bySig = {};
    list.forEach(function (x) {
      var sig = (x.item.code || '') + '§' + (x.item.kind || '') + '§' + errItemSig(x.item);
      if (!bySig[sig]) { bySig[sig] = { keys: [], item: x.item }; groups.push(bySig[sig]); }
      if (bySig[sig].keys.indexOf(x.key) < 0) bySig[sig].keys.push(x.key);
    });
    groups.forEach(function (g) {
      g.label = (st.mode === '58') ? '58' : errFamLabel(g.keys);
      g.item.famLabel = g.label;
      g.item.noCases = true;   /* 해결사례는 사전 카드 아래 전용 목록에서 이 시리즈 사례로만 보여 준다 */
    });
    var absent = ERR_FAM_KEYS.filter(function (k) {
      return dicts.some(function (p) { return p[0] === k; }) && !present[k];
    });
    return { groups: groups, absent: absent };
  }
  function errSpecDictHtmlFrom(res) {
    if (!res.groups.length) return '';
    var firstKey = res.groups[0].keys[0] || '3537';
    var D0 = ERR_DICTS[firstKey] || {};
    var html = '<div class="ec-dicthead"><b>' + esc(errSpecModeLabel()) + '</b><span>서비스코드 사전</span></div>';
    html += res.groups.slice(0, 10).map(function (g) {
      return errCardHtml(g.item, ERR_DICTS[g.keys[0]] || null);
    }).join('');
    if (res.groups.length > 10) html += '<div class="ec-foot">검색 결과가 많아 상위 10건만 표시했습니다. 코드나 증상을 더 구체적으로 입력해 보세요.</div>';
    if (res.absent.length) {
      html += '<div class="ec-58note">' + esc(res.absent.map(function (k) { return ERR_FAM_LABEL[k]; }).join('· ')) +
        ' 시리즈 서비스코드 사전에는 이 코드가 없습니다.</div>';
    }
    html += '<div class="ec-foot">사전: ' + esc(D0.rev || '') + (D0.label ? ' · 대상: ' + esc(D0.label) : '') + '</div>';
    return '<div class="ec-dictsec">' + html + '</div>';
  }
  function errSpecCases(mode, raw, code) {
    var all = (mode === '58') ? err58All() : err35All();
    var words = raw.toLowerCase().split(/\s+/).filter(Boolean);
    var nc = errNorm(raw);
    var rawIsCode = raw && (errIsCode(nc) || /^(DOOR|JAM|IQ|HV|PCB|SETUP)$/.test(nc));
    return all.filter(function (c) {
      if (code && errCaseFamily(c.code) !== errCaseFamily(code)) return false;
      if (!words.length) return true;
      if (rawIsCode) return errCaseFamily(c.code) === errCaseFamily(nc);
      var hay = (String(c.code || '') + ' ' + String(c.model || '') + ' ' + String(c.title || '') + ' ' + String(c.body || '')).toLowerCase();
      for (var i = 0; i < words.length; i++) { if (hay.indexOf(words[i]) < 0) return false; }
      return true;
    }).sort(errCaseCmp);
  }
  function runErrSpecView(mode) {
    var box = $('#errResults');
    if (!box) return;
    var input = $('#errInput');
    var raw = input ? input.value.trim() : '';
    var code = (mode === '58') ? st.code58 : st.code35;
    var query = code || raw;
    if (mode === '58') renderErr58Codes(); else renderErr35Codes();
    var dictHtml = '', notFound = '';
    var nc = errNorm(query);
    var qIsCode = query && (errIsCode(nc) || /^(DOOR|JAM|IQ|HV|PCB|SETUP)$/.test(nc));
    if (query) {
      var res = errSpecSearch(query);
      if (res.groups.length) dictHtml = errSpecDictHtmlFrom(res);
      else if (qIsCode) notFound = query;
    }
    var list = errSpecCases(mode, raw, code);
    var modeLab = (mode === '58') ? 'iR-ADV 58 시리즈' : 'iR-ADV 35·37·38·39 시리즈';
    var html = dictHtml;
    if (notFound) {
      html += '<div class="ec-empty"><b>' + esc(notFound) + '</b> — ' + esc(errSpecModeLabel()) + ' 서비스코드 사전에서 찾지 못했습니다.<br>' +
        '다른 시리즈의 코드일 수 있습니다. 위 탭이나 기종 선택에서 해당 시리즈를 골라 확인해 보세요.</div>';
    }
    html += '<div class="ec-58count">' + modeLab + ' 현장 해결사례 ' + list.length + '건' +
      (code ? ' · ' + esc(code) : '') + (raw ? ' · 검색 “' + esc(raw) + '”' : '') + '</div>';
    if (!list.length) {
      var ex = (mode === '58') ? 'E753·E009·E197·DOOR·JAM·IQ·PCB' : 'E302·E749·E029·E880·DOOR·IQ·JAM';
      html += '<div class="ec-empty"><b>' + esc(raw || code || '사례') + '</b> — 해당하는 ' +
        (mode === '58' ? '58시리즈' : '35·37·38·39시리즈') + ' 사례가 없습니다.<br>' +
        (dictHtml ? '위 서비스코드 사전 카드를 참고하세요.<br>' : '') +
        '다른 코드(예: ' + ex + ')나 증상 키워드로 찾아보세요.</div>';
    } else {
      html += '<div class="ec-58grid">' + list.map(err58Card).join('') + '</div>';
    }
    if (mode === '58') {
      html += '<div class="ec-foot">iR-ADV C58 시리즈(IRAC5840·5850·5860·5870) 전용 서비스코드 사전과 현장 수리·조치 사례입니다. 55·57과 세부코드가 다르니 C58 코드표 기준으로 봅니다. 사진을 누르면 크게 볼 수 있습니다.</div>';
    } else {
      html += '<div class="ec-foot">iR-ADV 33·35·37·38·39시리즈(3530·3730 등 포함) 현장 수리·조치 사례입니다. 55·57·58 공용 사례도 함께 보입니다. 사진을 누르면 크게 볼 수 있습니다.</div>';
    }
    box.innerHTML = html;
    box.scrollTop = 0;
  }
  function runErr58View() { runErrSpecView('58'); }

  /* ---------------- iR-ADV 35·37·38·39 전용 보기 ---------------- */
  function caseFams(c) {
    var m = String((c && c.model) || '');
    return {
      '3537': /3[357]|3520|3525|3530|3720|3725|3730/.test(m),
      '38': /38|3826|3830|3835/.test(m),
      '39': /39|3926|3930|3935/.test(m)
    };
  }
  function err35All() {
    var fam = st.fam35 || 'all';
    return CASES.filter(function (c) {
      if (!is353738Case(c)) return false;
      if (fam === 'all') return true;
      return !!caseFams(c)[fam];
    });
  }
  function err35Codes() {
    var seen = {}, out = [];
    err35All().forEach(function (c) {
      var k = errChipKey(c.code);
      if (k && !seen[k]) { seen[k] = 1; out.push(k); }
    });
    return out.sort(errCmpCode);
  }
  function renderErr35Codes() {
    var bar = $('#err35Codes');
    if (!bar) return;
    if (st.mode !== '35') { bar.hidden = true; bar.innerHTML = ''; return; }
    bar.hidden = false;
    var all = err35All();
    var html = '<button class="ec-58chip" type="button" data-35code="" aria-pressed="' + (st.code35 === '' ? 'true' : 'false') + '">전체<span>' + all.length + '</span></button>';
    err35Codes().forEach(function (k) {
      var n = all.filter(function (c) { return errChipKey(c.code) === k; }).length;
      html += '<button class="ec-58chip" type="button" data-35code="' + esc(k) + '" aria-pressed="' + (st.code35 === k ? 'true' : 'false') + '">' + esc(k) + '<span>' + n + '</span></button>';
    });
    bar.innerHTML = html;
  }
  function runErr35View() { runErrSpecView('35'); }

  function markErrScope() {
    var bar = $('#errScopeBar');
    if (!bar) return;
    $$('[data-ec-scope]', bar).forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-ec-scope') === st.scope ? 'true' : 'false');
    });
  }
  function markErr35Fam() {
    var bar = $('#err35FamBar');
    if (!bar) return;
    $$('[data-35fam]', bar).forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-35fam') === (st.fam35 || 'all') ? 'true' : 'false');
    });
  }
  function updateErr35Hint() {
    var title = $('#errTitle'), hint = $('#errHint');
    var input = $('#errInput');
    var fam = st.fam35 || 'all';
    if (fam === '3537') {
      if (title) title.textContent = 'iR-ADV 35·37 서비스코드 사전·해결사례';
      if (hint) hint.innerHTML = 'iR-ADV <b>C3500/C3700(C3520·C3530·C3720·C3730)</b> 전용 서비스코드 사전입니다. 코드 칩을 누르거나 코드(<b>E302·E749·E029·E880</b>)·증상(<b>도어·힌지·정착·토너</b>)을 검색하면 <b>원인·계통·위치·1차 점검 순서</b>와 <b>현장 해결사례</b>를 함께 보여 줍니다.';
      if (input) input.placeholder = '예) E302 / E029 / E749 / E880 / DOOR / 도어';
    } else if (fam === '38') {
      if (title) title.textContent = 'iR-ADV 38 서비스코드 사전·해결사례';
      if (hint) hint.innerHTML = 'iR-ADV <b>DX C3800(C3826i·C3830i·C3835i)</b> 전용 서비스코드 사전입니다. 코드 칩을 누르거나 코드(<b>E302·E029·E749·E733</b>)·증상(<b>정착·토너·도어</b>)을 검색하면 <b>원인·계통·위치·1차 점검 순서</b>와 <b>현장 해결사례</b>를 함께 보여 줍니다.';
      if (input) input.placeholder = '예) E302 / E029 / E749 / E733 / DOOR / 정착';
    } else if (fam === '39') {
      if (title) title.textContent = 'iR-ADV 39 서비스코드 사전·해결사례';
      if (hint) hint.innerHTML = 'iR-ADV <b>DX C3900(C3926i·C3930i·C3935i)</b> 전용 서비스코드 사전입니다. 코드 칩을 누르거나 코드(<b>E302·E029·E749·E733</b>)·증상(<b>정착·토너·도어</b>)을 검색하면 <b>원인·계통·위치·1차 점검 순서</b>와 <b>현장 해결사례</b>를 함께 보여 줍니다.';
      if (input) input.placeholder = '예) E302 / E029 / E749 / E733 / DOOR / 정착';
    } else {
      if (title) title.textContent = 'iR-ADV 35·37·38·39 서비스코드 사전·해결사례';
      if (hint) hint.innerHTML = 'iR-ADV <b>35·37(C3500/C3700)</b> · <b>38(DX C3800)</b> · <b>39(DX C3900)</b> 서비스코드 사전을 기종별로 따로 모았습니다. 위 <b>기종 선택</b> 칩으로 계열을 고르면 그 계열 사전만 보이고, <b>전체</b>에서는 코드 검색 결과에 <b>기종 배지(35·37 / 38 / 39)</b>가 붙습니다. 설명이 다른 코드는 기종별로 따로 나옵니다.';
      if (input) input.placeholder = '예) E302 / E029 / E749 / E880 / DOOR / 도어';
    }
  }
  function setErrMode(mode, code) {
    st.mode = (mode === '58') ? '58' : (mode === '35' ? '35' : 'dict');
    st.code58 = '';
    st.code35 = '';
    var ck = errNorm(code);
    var isCodeOrGroup = /^(DOOR|JAM|IQ|HV|PCB|SETUP)$/.test(ck) || errIsCode(ck);
    if (st.mode === '58' && code && isCodeOrGroup) st.code58 = ck;
    if (st.mode === '35' && code && isCodeOrGroup) { st.code35 = ck; st.fam35 = 'all'; }
    var title = $('#errTitle'), hint = $('#errHint');
    var input = $('#errInput'), grp = $('#errGroups'), scope = $('#errScopeBar');
    var fambar = $('#err35FamBar');
    $$('.ec-tab').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-ec-tab') === st.mode ? 'true' : 'false');
    });
    if (st.mode === '58') {
      if (title) title.textContent = 'iR-ADV 58 서비스코드 사전·해결사례';
      if (hint) hint.innerHTML = 'iR-ADV <b>C58 시리즈(IRAC5840·5850·5860·5870)</b> 전용 <b>DX C5800 서비스코드 사전</b>입니다. 55·57과 세부코드·원인이 다릅니다. 코드 칩을 누르거나 코드(<b>E753·E009·E197·E302</b>)·증상(<b>정착·토너·우도어</b>)을 검색하면 <b>원인·계통·위치·1차 점검 순서</b>와 <b>현장 해결사례</b>를 함께 보여 줍니다.';
      if (input) input.placeholder = '예) E753 / E009 / E197 / E302 / 정착 / 우도어';
      if (grp) grp.hidden = true;
      if (scope) scope.hidden = true;
      if (fambar) fambar.hidden = true;
    } else if (st.mode === '35') {
      if (fambar) fambar.hidden = false;
      updateErr35Hint();
      if (grp) grp.hidden = true;
      if (scope) scope.hidden = true;
    } else {
      if (title) title.textContent = '캐논 에러 코드 사전 (55·57)';
      if (hint) hint.innerHTML = '기기에 뜬 코드를 그대로 넣으면 <b>한글 원인</b>과 <b>현장 1차 점검 순서</b>가 나오고, 아래에 55·57 <b>현장 해결사례</b>가 함께 표시됩니다. (C5560i·C5550i 기준 · 58·35·37·38·39는 위 탭에서 각 시리즈 전용 사전으로)';
      if (input) input.placeholder = '예) E808 / DOOR / 문열림 / 정착 / 팬 / 토너';
      if (grp) grp.hidden = false;
      if (scope) scope.hidden = false;
      if (fambar) fambar.hidden = true;
    }
    markErrScope();
    markErr35Fam();
    renderErr58Codes();
    renderErr35Codes();
  }

  function runErrSearch() {
    var box = $('#errResults');
    if (!box) return;
    var q = $('#errInput').value.trim();
    if (st.mode === '58') { runErr58View(); return; }
    if (st.mode === '35') { runErr35View(); return; }
    renderErr58Codes();
    renderErr35Codes();
    renderErrGroups();
    markErrGroups();
    if (!ERR) {
      box.innerHTML = '<div class="ec-empty">에러 코드 사전을 불러오지 못했습니다.<br>페이지를 새로 고침해 주세요.</div>';
      return;
    }
    if (!q) { box.innerHTML = errDictOverviewHtml(); box.scrollTop = 0; return; }
    var cards = errSearch(q);
    if (!cards.length) {
      box.innerHTML = '<div class="ec-empty"><b>' + esc(q) + '</b> — 사전에서 찾지 못했습니다.<br>' +
        '앞 세 자리(예: E808)만 넣거나 증상(정착·팬·토너)으로 찾아보세요.</div>';
      box.scrollTop = 0;
      return;
    }
    box.innerHTML = cards.slice(0, 10).map(function (c) { return c.html || errCardHtml(c); }).join('') +
      '<div class="ec-foot">사전: ' + esc(ERR.rev) + '. C5760·C5750 계열은 세부코드가 다를 수 있으니 기기 코드표로 한 번 더 확인하세요.</div>';
    box.scrollTop = 0;
  }

  /* ---------------- 열기 / 닫기 / 이벤트 ---------------- */
  function errPageMode() { return !$('#errModal'); }

  function renderErrView(code, mode) {
    setErrMode(mode || 'dict', code);
    var input = $('#errInput');
    if (input) input.value = (st.mode === '58' || st.mode === '35') ? '' : (code || '');
    runErrSearch();
  }

  function openErrModal(code, mode) {
    if (errPageMode()) {
      /* 독립 페이지(/error/): 본문에 바로 렌더 */
      renderErrView(code, mode);
      return;
    }
    var modal = $('#errModal');
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    renderErrView(code, mode);
    var input = $('#errInput');
    try { input.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }
  function closeErrModal() {
    if (errPageMode()) return false;
    var modal = $('#errModal');
    if (!modal || modal.hidden) return false;
    modal.hidden = true;
    document.body.style.overflow = '';
    return true;
  }

  function bind() {
    if (!DATA) return;
    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var openBtn = t.closest('[data-err-open]');
      if (openBtn) { openErrModal('', openBtn.getAttribute('data-err-open')); return; }
      if (t.closest('[data-close-err]')) { closeErrModal(); return; }
      if (t.closest('[data-photo-close]')) { closeCaseLightbox(); return; }
      if (t.closest('#ecLightbox')) { closeCaseLightbox(); return; }
      var photo = t.closest('#errResults .ec-photo, #ecLightboxImg');
      if (photo && photo.getAttribute('data-photo')) { openCaseLightbox(photo.getAttribute('data-photo')); return; }
      var tab = t.closest('.ec-tab');
      if (tab) {
        setErrMode(tab.getAttribute('data-ec-tab'));
        var inp = $('#errInput');
        if (inp) inp.value = '';
        runErrSearch();
        if (inp) { try { inp.focus(); } catch (e2) { /* ignore */ } }
        return;
      }
      var chip = t.closest('#errGroups [data-err]');
      if (chip) {
        var v = chip.getAttribute('data-err') || '';
        var input = $('#errInput');
        input.value = v;
        runErrSearch();
        return;
      }
      var c58 = t.closest('[data-58code]');
      if (c58) {
        st.code58 = c58.getAttribute('data-58code') || '';
        var i58 = $('#errInput');
        if (i58) i58.value = '';
        runErr58View();
        return;
      }
      var c35 = t.closest('[data-35code]');
      if (c35) {
        st.code35 = c35.getAttribute('data-35code') || '';
        var i35 = $('#errInput');
        if (i35) i35.value = '';
        runErr35View();
        return;
      }
      var fam = t.closest('[data-35fam]');
      if (fam) {
        st.fam35 = fam.getAttribute('data-35fam') || 'all';
        st.code35 = '';
        var i36 = $('#errInput');
        if (i36) i36.value = '';
        updateErr35Hint();
        markErr35Fam();
        runErr35View();
        return;
      }
      var sc = t.closest('[data-ec-scope]');
      if (sc) {
        st.scope = sc.getAttribute('data-ec-scope') === 'all' ? 'all' : '557';
        markErrScope();
        runErrSearch();
        return;
      }
      var sub = t.closest('#errResults [data-err]');
      if (sub) {
        var cv = sub.getAttribute('data-err') || '';
        var i2 = $('#errInput');
        if (i2) i2.value = cv;
        runErrSearch();
        return;
      }
      var l58 = t.closest('[data-58open]');
      if (l58) { openErrModal(l58.getAttribute('data-58open'), '58'); return; }
      var l35 = t.closest('[data-35open]');
      if (l35) { openErrModal(l35.getAttribute('data-35open'), '35'); return; }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (closeCaseLightbox()) { e.stopPropagation(); return; }
        var modal = $('#errModal');
        if (modal && !modal.hidden) { closeErrModal(); e.stopPropagation(); }
      } else if (e.key === 'Enter') {
        if (document.activeElement === $('#errInput')) { e.preventDefault(); runErrSearch(); }
      }
    });

    var input = $('#errInput');
    if (input) {
      var timer = null;
      input.addEventListener('input', function () {
        if (timer) clearTimeout(timer);
        timer = setTimeout(function () {
          if (st.mode === '58' || st.mode === '35') { st.code58 = ''; st.code35 = ''; }
          runErrSearch();
        }, 140);
      });
      input.addEventListener('search', function () { runErrSearch(); });
    }
    var go = $('#errGo');
    if (go) go.addEventListener('click', function () { runErrSearch(); });
  }

  window.CopyonErrDict = {
    open: openErrModal,
    close: closeErrModal,
    /* 독립 페이지용: 모달 없이 본문에 바로 그린다 */
    init: function (code, mode) { renderErrView(code, mode || 'dict'); },
    isPageMode: errPageMode
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
