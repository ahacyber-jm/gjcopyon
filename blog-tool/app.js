/* =========================================================
   카피온 블로그 도구 (/blog-tool/)
   ① 사진 모자이크·정리 ② 블로그 원고 생성·실시간 검사 ③ 내보내기(ZIP)
   전부 브라우저 안에서 처리 · 외부 서버 업로드 없음 · 외부 라이브러리 없음
   로그인 게이트: 통합 포털(/1/)과 같은 Worker 토큰(scope=portal) 재사용
   ========================================================= */
(function () {
  'use strict';

  var DATA = window.COPYON_BLOG_DATA;
  var API_BASE = 'https://copyon-portal-api.ahacyber.workers.dev';
  var PAGE_SCOPE = 'portal';
  var TOKEN_KEY = 'copyon_portal_token';
  var HIST_KEY = 'copyon_blog_tool_history_v1';

  /* ---------------- 공통 유틸 ---------------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function toast(msg) {
    var el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    void el.offsetWidth;
    el.classList.add('is-on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () {
      el.classList.remove('is-on');
      setTimeout(function () { el.hidden = true; }, 220);
    }, 2800);
  }

  /* =========================================================
     로그인 게이트 (통합 포털 scope=portal 토큰 재사용)
     ========================================================= */
  var token = '';
  var appOpened = false;

  function readStoredToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }
  function storeToken(tk) {
    token = tk;
    try { localStorage.setItem(TOKEN_KEY, tk); } catch (e) { /* ignore */ }
  }
  function forgetToken() {
    token = '';
    try { localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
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
    window.scrollTo(0, 0);
    if (!appOpened) {
      appOpened = true;
      updateRotationInfo();
      updateTabChip();
      updateKeywordHint();
    }
    if (!fromRestore) toast('블로그 도구가 열렸습니다');
  }

  function setGateBusy(busy) {
    var btn = $('#gateForm button[type="submit"]');
    if (!btn) return;
    btn.disabled = !!busy;
    btn.textContent = busy ? '확인 중…' : '블로그 도구 열기';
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
      storeToken(r.data.token);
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

  function initGate() {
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

    var d = new Date();
    var days = ['일', '월', '화', '수', '목', '금', '토'];
    var tl = $('#todayLabel');
    if (tl) tl.textContent = d.getFullYear() + '. ' + (d.getMonth() + 1) + '. ' + d.getDate() + ' (' + days[d.getDay()] + ')';

    $('#app').hidden = true;
    $('#gate').hidden = false;
    var stored = readStoredToken();
    if (!stored) return;
    setGateBusy(true);
    checkSession(stored).then(function (res) {
      if (res.ok) {
        token = stored;
        setGateBusy(false);
        openApp(true);
        return;
      }
      setGateBusy(false);
      if (res.status === 401 || res.status === 403) {
        try { localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
        showGate(res.status === 403 ? '통합 포털 비밀번호로 로그인해 주세요.' : '');
      } else {
        showGate('서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.');
      }
    }).catch(function () {
      setGateBusy(false);
      showGate('서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    });
  }

  /* =========================================================
     탭 전환
     ========================================================= */
  function switchTab(tab) {
    $$('.tab').forEach(function (btn) {
      var on = btn.getAttribute('data-tab') === tab;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.setAttribute('tabindex', on ? '0' : '-1');
    });
    ['photo', 'writer', 'export'].forEach(function (name) {
      var panel = $('#panel-' + name);
      if (panel) panel.hidden = name !== tab;
    });
    if (tab === 'export') renderExport();
    if (tab === 'photo') renderVisible();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function initTabs() {
    $$('.tab').forEach(function (btn) {
      btn.addEventListener('click', function () { switchTab(btn.getAttribute('data-tab')); });
      btn.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        var tabs = $$('.tab');
        var i = tabs.indexOf(btn);
        var next = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
        next.focus();
        switchTab(next.getAttribute('data-tab'));
      });
    });
  }

  /* =========================================================
     ① 사진 모자이크·정리
     ========================================================= */
  var BLOCK = { weak: 10, medium: 18, strong: 28 };
  var uid = 0;
  var photoState = {
    photos: [],
    selectedId: null,
    tool: 'rect',
    strength: 'medium',
    brushSize: 44,
    showOriginal: false,
    drag: null
  };
  var dragId = null;

  function getSelected() {
    for (var i = 0; i < photoState.photos.length; i++) {
      if (photoState.photos[i].id === photoState.selectedId) return photoState.photos[i];
    }
    return null;
  }
  function photoIndex(id) {
    for (var i = 0; i < photoState.photos.length; i++) {
      if (photoState.photos[i].id === id) return i;
    }
    return -1;
  }

  function loadImageFile(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { resolve({ img: img, url: url }); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('image load failed')); };
      img.src = url;
    });
  }

  function makeThumb(baseCanvas) {
    try {
      var tc = document.createElement('canvas');
      var tw = 120, th = Math.max(1, Math.round(tw * baseCanvas.height / baseCanvas.width));
      tc.width = tw; tc.height = th;
      var tctx = tc.getContext('2d');
      tctx.drawImage(baseCanvas, 0, 0, tw, th);
      return tc.toDataURL('image/jpeg', 0.72);
    } catch (e) { return ''; }
  }

  function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []).filter(function (f) {
      return /^image\/(jpeg|png)$/i.test(f.type) || /\.(jpe?g|png)$/i.test(f.name || '');
    });
    if (!files.length) { toast('JPG·PNG 이미지 파일을 올려 주세요.'); return; }
    var chain = Promise.resolve();
    var added = 0, skipped = 0;
    files.forEach(function (file) {
      chain = chain.then(function () {
        return loadImageFile(file).then(function (o) {
          var img = o.img;
          var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
          var scale = Math.min(1, 1200 / Math.max(iw, ih));
          var w = Math.max(1, Math.round(iw * scale));
          var h = Math.max(1, Math.round(ih * scale));
          var baseCanvas = document.createElement('canvas');
          baseCanvas.width = w; baseCanvas.height = h;
          var bctx = baseCanvas.getContext('2d', { willReadFrequently: true });
          bctx.drawImage(img, 0, 0, w, h);
          URL.revokeObjectURL(o.url);
          var photo = {
            id: 'p' + (++uid),
            name: file.name || ('사진' + uid),
            origW: iw, origH: ih, width: w, height: h,
            baseCanvas: baseCanvas,
            baseData: bctx.getImageData(0, 0, w, h).data,
            ops: [],
            thumbUrl: makeThumb(baseCanvas)
          };
          photoState.photos.push(photo);
          added++;
          if (!photoState.selectedId) photoState.selectedId = photo.id;
        }).catch(function () { skipped++; });
      });
    });
    chain.then(function () {
      renderPhotoList();
      renderVisible();
      updatePhotoBadges();
      updateEditorMeta();
      runCheck();
      if (added) toast(added + '장을 정리했습니다 (긴 변 1200px 기준)' + (skipped ? ' · ' + skipped + '장 실패' : ''));
      else if (skipped) toast('사진을 읽지 못했습니다.');
    });
  }

  function renderPhotoList() {
    var list = $('#photoList');
    var html = photoState.photos.map(function (p, i) {
      var sel = p.id === photoState.selectedId;
      return '<li class="ph-item' + (sel ? ' is-selected' : '') + '" data-id="' + p.id + '" draggable="true" role="button" tabindex="0" aria-label="[사진 ' + (i + 1) + '] ' + esc(p.name) + '">' +
        '<span class="ph-num">[사진 ' + (i + 1) + ']</span>' +
        (p.thumbUrl ? '<img class="ph-thumb" src="' + p.thumbUrl + '" alt="" draggable="false">' : '') +
        '<span class="ph-meta"><span class="ph-name">' + esc(p.name) + '</span>' +
        '<span class="ph-dims">' + p.width + '×' + p.height + (p.ops.length ? ' · <b class="ph-mos">모자이크 ' + p.ops.length + '곳</b>' : '') + '</span></span>' +
        '<span class="ph-actions">' +
        '<button type="button" class="ph-btn" data-act="up" title="위로" aria-label="위로"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
        '<button type="button" class="ph-btn" data-act="down" title="아래로" aria-label="아래로"' + (i === photoState.photos.length - 1 ? ' disabled' : '') + '>↓</button>' +
        '<button type="button" class="ph-btn ph-remove" data-act="remove" title="삭제" aria-label="사진 삭제">✕</button>' +
        '</span></li>';
    }).join('');
    list.innerHTML = html;
    $('#photoEmpty').hidden = photoState.photos.length > 0;
  }

  function updatePhotoBadges() {
    var n = photoState.photos.length;
    var mos = photoState.photos.reduce(function (a, p) { return a + p.ops.length; }, 0);
    $('#badgePhotos').textContent = n + '장';
    $('#badgeMosaics').textContent = '모자이크 ' + mos + '곳';
    $('#tabNumPhotos').textContent = n + '장';
  }

  function updateEditorMeta() {
    var p = getSelected();
    var idx = p ? photoIndex(p.id) + 1 : 0;
    var info = $('#editorInfo');
    var mos = $('#mosaicCount');
    if (p) {
      info.textContent = '[사진 ' + idx + '] ' + p.name + ' · ' + p.width + '×' + p.height + (photoState.showOriginal ? ' · 원본 보기 중' : '');
      mos.textContent = '모자이크 ' + p.ops.length + '곳';
    } else {
      info.textContent = '사진을 선택하세요';
      mos.textContent = '모자이크 0곳';
    }
    $('#undoBtn').disabled = !p || p.ops.length === 0;
    $('#resetBtn').disabled = !p || p.ops.length === 0;
    $('#savePhotoBtn').disabled = !p;
  }

  function selectPhoto(id) {
    photoState.selectedId = id;
    photoState.showOriginal = false;
    updateOrigBtn();
    renderPhotoList();
    renderVisible();
    updateEditorMeta();
  }

  function movePhoto(idx, dir) {
    var to = idx + dir;
    if (idx < 0 || to < 0 || to >= photoState.photos.length) return;
    var arr = photoState.photos;
    var tmp = arr[idx]; arr[idx] = arr[to]; arr[to] = tmp;
    var selId = photoState.selectedId;
    renderPhotoList();
    renderVisible();
    updatePhotoBadges();
    if (selId) photoState.selectedId = selId;
    runCheck();
  }

  function reorderPhoto(fromId, toId) {
    if (fromId === toId) return;
    var arr = photoState.photos;
    var from = photoIndex(fromId), to = photoIndex(toId);
    if (from < 0 || to < 0) return;
    var item = arr.splice(from, 1)[0];
    arr.splice(to, 0, item);
    renderPhotoList();
    renderVisible();
    updateEditorMeta();
    runCheck();
  }

  function removePhoto(id) {
    var i = photoIndex(id);
    if (i < 0) return;
    photoState.photos.splice(i, 1);
    if (photoState.selectedId === id) {
      photoState.selectedId = photoState.photos.length ? photoState.photos[Math.min(i, photoState.photos.length - 1)].id : null;
      photoState.showOriginal = false;
      updateOrigBtn();
    }
    renderPhotoList();
    renderVisible();
    updatePhotoBadges();
    updateEditorMeta();
    runCheck();
    toast('사진을 삭제했습니다.');
  }

  /* ---------- 모자이크 픽셀 처리 ---------- */
  function avgBlockColor(base, W, H, bx, by, block) {
    var x0 = Math.max(0, bx), y0 = Math.max(0, by);
    var x1 = Math.min(W, bx + block), y1 = Math.min(H, by + block);
    var r = 0, g = 0, b = 0, n = 0;
    for (var y = y0; y < y1; y++) {
      var row = y * W * 4;
      for (var x = x0; x < x1; x++) {
        var i = row + x * 4;
        r += base[i]; g += base[i + 1]; b += base[i + 2]; n++;
      }
    }
    if (!n) return [128, 128, 128];
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  }

  function applyRectMosaic(ctx, photo, op) {
    var W = photo.width, H = photo.height;
    var x0 = Math.max(0, Math.floor(Math.min(op.x, op.x + op.w)));
    var y0 = Math.max(0, Math.floor(Math.min(op.y, op.y + op.h)));
    var x1 = Math.min(W, Math.ceil(Math.max(op.x, op.x + op.w)));
    var y1 = Math.min(H, Math.ceil(Math.max(op.y, op.y + op.h)));
    if (x1 - x0 < 2 || y1 - y0 < 2) return;
    var rw = x1 - x0, rh = y1 - y0;
    var imgData = ctx.getImageData(x0, y0, rw, rh);
    var out = imgData.data;
    var block = op.block;
    var bx0 = Math.floor(x0 / block) * block;
    var by0 = Math.floor(y0 / block) * block;
    for (var by = by0; by < y1; by += block) {
      for (var bx = bx0; bx < x1; bx += block) {
        var c = avgBlockColor(photo.baseData, W, H, bx, by, block);
        var fx0 = Math.max(x0, bx), fy0 = Math.max(y0, by);
        var fx1 = Math.min(x1, bx + block), fy1 = Math.min(y1, by + block);
        for (var yy = fy0; yy < fy1; yy++) {
          var o = ((yy - y0) * rw + (fx0 - x0)) * 4;
          for (var xx = fx0; xx < fx1; xx++) {
            out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255;
            o += 4;
          }
        }
      }
    }
    ctx.putImageData(imgData, x0, y0);
  }

  function applyBrushMosaic(ctx, photo, op) {
    var W = photo.width, H = photo.height, r = op.radius, block = op.block;
    if (!op.points || !op.points.length) return;
    var minX = W, minY = H, maxX = 0, maxY = 0;
    for (var i = 0; i < op.points.length; i++) {
      var pt = op.points[i];
      if (pt[0] - r < minX) minX = pt[0] - r;
      if (pt[1] - r < minY) minY = pt[1] - r;
      if (pt[0] + r > maxX) maxX = pt[0] + r;
      if (pt[1] + r > maxY) maxY = pt[1] + r;
    }
    minX = Math.max(0, Math.floor(minX)); minY = Math.max(0, Math.floor(minY));
    maxX = Math.min(W, Math.ceil(maxX)); maxY = Math.min(H, Math.ceil(maxY));
    var rw = maxX - minX, rh = maxY - minY;
    if (rw < 1 || rh < 1) return;
    var imgData = ctx.getImageData(minX, minY, rw, rh);
    var out = imgData.data;
    var cache = {};
    function blockColor(px, py) {
      var key = Math.floor(px / block) + ',' + Math.floor(py / block);
      if (!cache[key]) cache[key] = avgBlockColor(photo.baseData, W, H, Math.floor(px / block) * block, Math.floor(py / block) * block, block);
      return cache[key];
    }
    var r2 = r * r;
    for (var pi = 0; pi < op.points.length; pi++) {
      var cx = op.points[pi][0], cy = op.points[pi][1];
      var px0 = Math.max(minX, Math.floor(cx - r)), px1 = Math.min(maxX, Math.ceil(cx + r));
      var py0 = Math.max(minY, Math.floor(cy - r)), py1 = Math.min(maxY, Math.ceil(cy + r));
      for (var y = py0; y < py1; y++) {
        var dy = y - cy;
        for (var x = px0; x < px1; x++) {
          var dx = x - cx;
          if (dx * dx + dy * dy <= r2) {
            var c = blockColor(x, y);
            var o = ((y - minY) * rw + (x - minX)) * 4;
            out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255;
          }
        }
      }
    }
    ctx.putImageData(imgData, minX, minY);
  }

  function applyOp(ctx, photo, op) {
    if (op.type === 'rect') applyRectMosaic(ctx, photo, op);
    else if (op.type === 'brush') applyBrushMosaic(ctx, photo, op);
  }

  function renderPhotoToCtx(ctx, photo, opts) {
    opts = opts || {};
    ctx.clearRect(0, 0, photo.width, photo.height);
    ctx.drawImage(photo.baseCanvas, 0, 0);
    if (opts.showOriginal) return;
    var ops = photo.ops.slice();
    if (opts.extra) ops.push(opts.extra);
    for (var i = 0; i < ops.length; i++) applyOp(ctx, photo, ops[i]);
  }

  function renderVisible() {
    var canvas = $('#editCanvas');
    var empty = $('#canvasEmpty');
    var p = getSelected();
    if (!p) {
      canvas.classList.add('is-hidden');
      empty.hidden = false;
      return;
    }
    if (canvas.width !== p.width || canvas.height !== p.height) {
      canvas.width = p.width; canvas.height = p.height;
    }
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    var extra = (photoState.drag && photoState.drag.temp && !photoState.showOriginal) ? photoState.drag.temp : null;
    ctx.save();
    if (photoState.showOriginal) {
      renderPhotoToCtx(ctx, p, { showOriginal: true });
    } else {
      renderPhotoToCtx(ctx, p, { extra: extra });
    }
    ctx.restore();
    canvas.classList.remove('is-hidden');
    empty.hidden = true;
  }

  function canvasPoint(e) {
    var c = $('#editCanvas');
    var rect = c.getBoundingClientRect();
    var sx = c.width / Math.max(1, rect.width);
    var sy = c.height / Math.max(1, rect.height);
    var x = (e.clientX - rect.left) * sx;
    var y = (e.clientY - rect.top) * sy;
    return [Math.max(0, Math.min(c.width, x)), Math.max(0, Math.min(c.height, y))];
  }

  function updateOrigBtn() {
    var b = $('#origBtn');
    b.setAttribute('aria-pressed', photoState.showOriginal ? 'true' : 'false');
    b.textContent = photoState.showOriginal ? '👁 편집본 보기' : '👁 원본 보기';
  }

  function photoToJpegBlob(photo, q) {
    return new Promise(function (resolve, reject) {
      var c = document.createElement('canvas');
      c.width = photo.width; c.height = photo.height;
      var ctx = c.getContext('2d');
      renderPhotoToCtx(ctx, photo, {});
      c.toBlob(function (b) { if (b) resolve(b); else reject(new Error('toBlob failed')); }, 'image/jpeg', q || 0.92);
    });
  }

  function savePhotoByIndex(idx) {
    var p = photoState.photos[idx];
    if (!p) return;
    photoToJpegBlob(p, 0.92).then(function (blob) {
      downloadBlob(blob, pad(idx + 1) + '.jpg');
      toast('[사진 ' + (idx + 1) + '] ' + pad(idx + 1) + '.jpg 로 저장했습니다.');
    }).catch(function () { toast('사진을 저장하지 못했습니다.'); });
  }

  function initPhoto() {
    var fileInput = $('#fileInput');
    var dropzone = $('#dropzone');
    var list = $('#photoList');
    var canvas = $('#editCanvas');

    dropzone.addEventListener('click', function (e) {
      if (e.target === fileInput) return;
      fileInput.click();
    });
    dropzone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
    });
    fileInput.addEventListener('change', function () {
      addFiles(fileInput.files);
      fileInput.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      dropzone.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); dropzone.classList.add('is-over'); });
    });
    ['dragleave', 'dragend'].forEach(function (ev) {
      dropzone.addEventListener(ev, function (e) { e.preventDefault(); dropzone.classList.remove('is-over'); });
    });
    dropzone.addEventListener('drop', function (e) {
      e.preventDefault(); e.stopPropagation();
      dropzone.classList.remove('is-over');
      if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
    });

    list.addEventListener('click', function (e) {
      var li = e.target.closest('.ph-item');
      if (!li) return;
      var id = li.getAttribute('data-id');
      var idx = photoIndex(id);
      if (e.target.closest('[data-act="up"]')) { movePhoto(idx, -1); return; }
      if (e.target.closest('[data-act="down"]')) { movePhoto(idx, 1); return; }
      if (e.target.closest('[data-act="remove"]')) { removePhoto(id); return; }
      selectPhoto(id);
    });
    list.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var li = e.target.closest('.ph-item');
      if (!li || e.target.closest('button')) return;
      e.preventDefault();
      selectPhoto(li.getAttribute('data-id'));
    });
    list.addEventListener('dragstart', function (e) {
      var li = e.target.closest('.ph-item');
      if (!li) return;
      dragId = li.getAttribute('data-id');
      li.classList.add('is-dragging');
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); } catch (err) { /* ignore */ }
    });
    list.addEventListener('dragover', function (e) {
      if (!dragId) return;
      e.preventDefault();
      var li = e.target.closest('.ph-item');
      $$('.ph-item', list).forEach(function (x) { x.classList.remove('is-dragover'); });
      if (li && li.getAttribute('data-id') !== dragId) li.classList.add('is-dragover');
    });
    list.addEventListener('drop', function (e) {
      if (!dragId) return;
      e.preventDefault();
      var li = e.target.closest('.ph-item');
      var fromId = dragId;
      $$('.ph-item', list).forEach(function (x) { x.classList.remove('is-dragover', 'is-dragging'); });
      dragId = null;
      if (li) reorderPhoto(fromId, li.getAttribute('data-id'));
    });
    list.addEventListener('dragend', function () {
      dragId = null;
      $$('.ph-item', list).forEach(function (x) { x.classList.remove('is-dragover', 'is-dragging'); });
    });

    $$('.tool-btn[data-tool]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        photoState.tool = btn.getAttribute('data-tool');
        $$('.tool-btn[data-tool]').forEach(function (b) {
          var on = b === btn;
          b.classList.toggle('is-on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      });
    });
    $$('.seg-btn[data-strength]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        photoState.strength = btn.getAttribute('data-strength');
        $$('.seg-btn[data-strength]').forEach(function (b) {
          var on = b === btn;
          b.classList.toggle('is-on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      });
    });
    $('#brushSize').addEventListener('input', function () {
      photoState.brushSize = Number(this.value) || 44;
      $('#brushSizeVal').textContent = this.value;
    });
    $('#undoBtn').addEventListener('click', function () {
      var p = getSelected();
      if (!p || !p.ops.length) return;
      p.ops.pop();
      renderVisible(); renderPhotoList(); updateEditorMeta(); updatePhotoBadges(); runCheck();
    });
    $('#resetBtn').addEventListener('click', function () {
      var p = getSelected();
      if (!p || !p.ops.length) return;
      p.ops = [];
      renderVisible(); renderPhotoList(); updateEditorMeta(); updatePhotoBadges(); runCheck();
      toast('모자이크를 초기화했습니다.');
    });
    $('#origBtn').addEventListener('click', function () {
      if (!getSelected()) return;
      photoState.showOriginal = !photoState.showOriginal;
      updateOrigBtn();
      renderVisible();
      updateEditorMeta();
    });
    $('#savePhotoBtn').addEventListener('click', function () {
      var p = getSelected();
      if (!p) return;
      savePhotoByIndex(photoIndex(p.id));
    });

    canvas.addEventListener('pointerdown', function (e) {
      var p = getSelected();
      if (!p) return;
      if (photoState.showOriginal) { toast('원본 보기 중에는 편집할 수 없습니다. "편집본 보기"로 돌아와 주세요.'); return; }
      e.preventDefault();
      var pt = canvasPoint(e);
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (photoState.tool === 'rect') {
        photoState.drag = {
          pointerId: e.pointerId, type: 'rect', start: pt,
          temp: { type: 'rect', x: pt[0], y: pt[1], w: 0, h: 0, block: BLOCK[photoState.strength] }
        };
      } else {
        photoState.drag = {
          pointerId: e.pointerId, type: 'brush', last: pt,
          temp: { type: 'brush', points: [pt], radius: photoState.brushSize / 2, block: BLOCK[photoState.strength] }
        };
      }
      renderVisible();
    });
    canvas.addEventListener('pointermove', function (e) {
      var d = photoState.drag;
      if (!d || e.pointerId !== d.pointerId) return;
      var pt = canvasPoint(e);
      if (d.type === 'rect') {
        d.temp.x = Math.min(d.start[0], pt[0]);
        d.temp.y = Math.min(d.start[1], pt[1]);
        d.temp.w = Math.abs(pt[0] - d.start[0]);
        d.temp.h = Math.abs(pt[1] - d.start[1]);
      } else {
        var minStep = Math.max(3, d.temp.radius * 0.45);
        var dx = pt[0] - d.last[0], dy = pt[1] - d.last[1];
        if (dx * dx + dy * dy >= minStep * minStep) { d.temp.points.push(pt); d.last = pt; }
      }
      renderVisible();
    });
    function endDrag(e) {
      var d = photoState.drag;
      if (!d) return;
      if (e && e.pointerId !== undefined && e.pointerId !== d.pointerId) return;
      var p = getSelected();
      photoState.drag = null;
      if (!p) { renderVisible(); return; }
      var added = false;
      if (d.type === 'rect') {
        if (d.temp.w >= 6 && d.temp.h >= 6) { p.ops.push(d.temp); added = true; }
      } else if (d.temp.points.length) {
        p.ops.push(d.temp); added = true;
      }
      renderVisible();
      if (added) {
        renderPhotoList();
        updateEditorMeta();
        updatePhotoBadges();
        runCheck();
      }
    }
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    updateEditorMeta();
  }

  /* =========================================================
     ② 블로그 원고 생성 & 실시간 검사
     ========================================================= */
  var writerState = {
    feeMode: 'excluded',
    titles: [],
    selectedTitleIdx: 0,
    generated: false,
    checkSummary: { badCount: 0, warnCount: 0, chip: '대기', level: 'idle' }
  };

  function val(sel) { var el = $(sel); return el ? el.value : ''; }
  function getPattern() {
    var id = val('#inPattern');
    for (var i = 0; i < DATA.patterns.length; i++) if (DATA.patterns[i].id === id) return DATA.patterns[i];
    return DATA.patterns[0];
  }
  function getFormula() {
    var id = val('#inTitleFormula');
    for (var i = 0; i < DATA.titles.length; i++) if (DATA.titles[i].id === id) return DATA.titles[i];
    return DATA.titles[0];
  }
  function getModelObj() {
    var v = val('#inModel');
    for (var i = 0; i < DATA.models.length; i++) if (DATA.models[i].value === v) return DATA.models[i];
    return DATA.models[1];
  }

  function fill(tpl, ctx) {
    return String(tpl || '').replace(/\{(\w+)\}/g, function (m, k) {
      return (ctx[k] !== undefined && ctx[k] !== null) ? ctx[k] : m;
    });
  }

  function buildFeeBlock() {
    if (writerState.feeMode !== 'included') return '';
    var rent = val('#inFeeRent').trim(), base = val('#inFeeBase').trim(), over = val('#inFeeOver').trim();
    var lines = ['■ 요금 안내'];
    if (!rent && !base && !over) {
      lines.push('월 임대료와 기본매수, 초과단가는 기종·설치 환경·출력량에 따라 달라집니다. 자세한 조건은 상담에서 안내드립니다.');
    } else {
      if (rent) lines.push('· 월 임대료: ' + rent);
      if (base) lines.push('· 기본매수: ' + base);
      if (over) lines.push('· 초과단가: ' + over);
      lines.push('금액은 부가세 별도 기준이며, 실제 조건은 설치 환경과 출력량에 따라 달라집니다.');
    }
    return lines.join('\n');
  }

  function getCtxFromInputs() {
    var region = val('#inRegion').trim();
    var industry = val('#inIndustry').trim();
    var m = getModelObj();
    var keyword = val('#inKeyword').trim() || ((region || '광주·전남') + ' 복합기 임대');
    var memoRaw = val('#inMemo').trim();
    var memo = memoRaw
      ? memoRaw.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean).map(function (s) { return '· ' + s; }).join('\n')
      : '';
    return {
      region: region, industry: industry,
      model: m.value, shortModel: m.short, modelTag: m.tag,
      keyword: keyword, memo: memo,
      fee: buildFeeBlock()
    };
  }

  function distributePhotos(n, s) {
    var res = [];
    for (var k = 0; k < s; k++) res.push([]);
    if (!n || !s) return res;
    var i, idx;
    if (n <= s) {
      for (i = 0; i < n; i++) {
        idx = Math.min(s - 1, Math.floor((i + 0.5) * s / n));
        res[idx].push(i + 1);
      }
    } else {
      for (i = 0; i < n; i++) {
        idx = Math.min(s - 1, Math.floor(i * s / n));
        res[idx].push(i + 1);
      }
    }
    return res;
  }

  function buildBody(pattern, ctx, photoCount) {
    var raw = pattern.blocks.map(function (b) {
      if (b === '@PHOTO') return { type: 'photo' };
      if (typeof b === 'string') return { type: 'text', text: fill(b, ctx).trim() };
      if (b && b.photo) return { type: 'photo', cap: fill(b.cap || '', ctx).trim() };
      if (b && b.h) return { type: 'heading', text: fill(b.h, ctx).trim() };
      return null;
    }).filter(Boolean);

    var blocks = raw.filter(function (b) { return !(b.type === 'text' && !b.text); });
    var hasFeeSlot = pattern.blocks.some(function (b) { return typeof b === 'string' && b.indexOf('{fee}') >= 0; });
    if (ctx.fee && !hasFeeSlot) {
      /* 금액 포함 모드: {fee} 자리가 없는 패턴에도 요금 안내 블록을 마무리 문단 앞에 넣는다 */
      blocks.splice(Math.max(0, blocks.length - 1), 0, { type: 'text', text: ctx.fee });
    }
    var slotPos = [];
    blocks.forEach(function (b, i) { if (b.type === 'photo') slotPos.push(i); });
    var dist = distributePhotos(photoCount, slotPos.length);
    var slotNo = 0;
    var out = [];
    blocks.forEach(function (b) {
      if (b.type === 'text') { out.push(b.text); return; }
      if (b.type === 'heading') { out.push('■ ' + b.text); return; }
      var nums = dist[slotNo]; slotNo++;
      if (nums && nums.length) {
        out.push(nums.map(function (n) { return '[사진 ' + n + ']'; }).join('\n'));
        if (b.cap) out.push(b.cap);
      }
    });
    return out.join('\n\n');
  }

  function clampTitle(t) {
    t = String(t || '').replace(/\s+/g, ' ').trim();
    if (t.length <= 45) return t;
    var t2 = t.replace('캐논 ', '');
    if (t2.length <= 45) return t2;
    var t3 = t2.replace(' 복합기 임대', ' 복합기');
    if (t3.length <= 45) return t3;
    return t3.slice(0, 45).trim();
  }

  function generateTitles(ctx, formulaId) {
    var sel = DATA.titles[0];
    for (var i = 0; i < DATA.titles.length; i++) if (DATA.titles[i].id === formulaId) sel = DATA.titles[i];
    var out = [];
    function push(v, fid) {
      var t = clampTitle(fill(v, ctx));
      if (!t) return;
      for (var j = 0; j < out.length; j++) if (out[j].text === t) return;
      out.push({ text: t, formula: fid });
    }
    sel.variants.forEach(function (v) { if (out.length < 3) push(v, sel.id); });
    for (var k = 0; k < DATA.titles.length && out.length < 3; k++) {
      if (DATA.titles[k].id === sel.id) continue;
      push(DATA.titles[k].variants[0], DATA.titles[k].id);
    }
    return out.slice(0, 3);
  }

  function buildHashtags(ctx) {
    var r = (ctx.region || '광주전남').replace(/\s+/g, '');
    var ind = (ctx.industry || '').replace(/\s+/g, '');
    var tags = [];
    function add(t) {
      t = '#' + String(t).replace(/[^\w가-힣]/g, '');
      if (t.length > 1 && tags.indexOf(t) < 0) tags.push(t);
    }
    add(r + '복합기임대');
    add(r + '복사기임대');
    add(r + '복합기렌탈');
    if (ind) add(ind + '복합기');
    add('캐논' + ctx.modelTag);
    add('A3컬러복합기');
    add('복합기임대');
    add('카피온');
    return tags.join(' ');
  }

  function updateKeywordHint() {
    var el = $('#keywordHint');
    if (!el) return;
    var manual = val('#inKeyword').trim();
    var region = val('#inRegion').trim() || '광주·전남';
    el.textContent = manual ? '직접 입력한 키워드를 씁니다.' : ('자동: ' + region + ' 복합기 임대');
  }

  function updatePatternDesc() {
    var p = getPattern();
    $('#patternDesc').innerHTML =
      '<b>' + esc(p.id + ' · ' + p.name) + '</b> — ' + esc(p.summary) +
      '<div class="desc-meta"><span>분량 ' + esc(p.length) + '</span><span>사진 ' + esc(p.photos) + '장</span><span>잘 맞는 곳: ' + esc(p.fit) + '</span></div>' +
      '<div class="desc-caution">조심: ' + esc(p.cautions[0]) + '</div>';
    $('#patternCautions').innerHTML = p.cautions.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('');
  }

  function updateTitleRule() {
    var f = getFormula();
    $('#titleRule').textContent = f.id + ' · ' + f.rule;
  }

  function updateTabChip() {
    var el = $('#tabNumPattern');
    if (el) el.textContent = getPattern().id + ' · ' + getFormula().id;
  }

  function updateCounts() {
    var t = val('#outTitle'), b = val('#outBody'), h = val('#outHashtags').trim();
    var tc = $('#titleCount'), bc = $('#bodyCount'), gc = $('#tagCount');
    tc.textContent = t.length + ' / 45자';
    tc.classList.toggle('is-over', t.length > 45);
    bc.textContent = b.length.toLocaleString('ko-KR') + '자';
    var n = h ? h.split(/\s+/).filter(Boolean).length : 0;
    gc.textContent = n + '개';
  }

  function renderTitleOptions(titles) {
    var ul = $('#titleOptions');
    if (!titles.length) {
      ul.innerHTML = '<li class="title-empty">원고를 생성하면 제목 3안이 여기에 나옵니다.</li>';
      return;
    }
    ul.innerHTML = titles.map(function (t, i) {
      var on = i === writerState.selectedTitleIdx;
      return '<li><button type="button" class="title-btn' + (on ? ' is-on' : '') + '" data-idx="' + i + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
        '<span class="tno">' + (i + 1) + '</span><span class="ttext">' + esc(t.text) + '</span>' +
        '<span class="tlen' + (t.text.length > 45 ? ' is-over' : '') + '">' + t.text.length + '자</span></button></li>';
    }).join('');
  }

  function readHistory() {
    try {
      var a = JSON.parse(localStorage.getItem(HIST_KEY) || '[]');
      return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  }

  function recordHistory(p, f, title, region, industry) {
    var h = readHistory();
    h.push({ at: new Date().toISOString(), patternId: p.id, formulaId: f.id, title: title, region: region, industry: industry });
    if (h.length > 30) h = h.slice(-30);
    try { localStorage.setItem(HIST_KEY, JSON.stringify(h)); } catch (e) { /* ignore */ }
  }

  function updateRotationInfo() {
    var el = $('#rotationInfo');
    if (!el) return;
    var hist = readHistory();
    var html = '<b>추천 흐름:</b> ' + DATA.rotation.join(' → ');
    var last = hist[hist.length - 1];
    if (last) {
      html += '<br><b>최근 기록:</b> ' + esc(String(last.at || '').slice(0, 10)) + ' ' + esc(last.patternId || '') + ' · ' +
        esc(((last.region || '') + ' ' + (last.industry || '')).trim()) + (hist.length > 1 ? ' (총 ' + hist.length + '건)' : '');
    } else {
      html += '<br><b>최근 기록:</b> 아직 없습니다';
    }
    el.innerHTML = html;
  }

  function recommendPattern() {
    var hist = readHistory();
    var last3 = hist.slice(-3).map(function (h) { return h.patternId; });
    var rot = DATA.rotation;
    var pick = '';
    for (var i = 0; i < rot.length; i++) {
      if (last3.indexOf(rot[i]) < 0) { pick = rot[i]; break; }
    }
    if (!pick) pick = rot[hist.length % rot.length];
    $('#inPattern').value = pick;
    onPatternChange();
    var p = getPattern();
    toast('오늘 추천 패턴: ' + p.id + ' ' + p.name);
  }

  function onPatternChange() {
    var p = getPattern();
    updatePatternDesc();
    if (p.defaultTitle) {
      $('#inTitleFormula').value = p.defaultTitle;
      updateTitleRule();
    }
    updateTabChip();
  }

  function setFeeMode(mode) {
    var changed = writerState.feeMode !== mode;
    writerState.feeMode = mode;
    var ex = $('#modeFeeExcluded'), inc = $('#modeFeeIncluded');
    ex.classList.toggle('is-on', mode === 'excluded');
    ex.setAttribute('aria-pressed', mode === 'excluded' ? 'true' : 'false');
    inc.classList.toggle('is-on', mode === 'included');
    inc.setAttribute('aria-pressed', mode === 'included' ? 'true' : 'false');
    $('#feeFields').hidden = mode !== 'included';
    $('#feeModeHint').textContent = mode === 'excluded'
      ? '후기·현장 글은 금액을 쓰지 않습니다. 검사기가 금액 표기를 잡아냅니다.'
      : '임대료 가이드처럼 요금을 공개하는 글 모드입니다. 아래 칸에 적은 금액이 "요금 안내" 블록으로 들어갑니다.';
    runCheck();
    if (changed && writerState.generated) toast('금액 모드를 바꿨습니다. "원고 생성"을 누르면 본문에 반영됩니다.');
  }

  function generate() {
    var region = val('#inRegion').trim();
    var industry = val('#inIndustry').trim();
    if (!region) { toast('지역/동네를 먼저 입력해 주세요.'); $('#inRegion').focus(); return; }
    if (!industry) { toast('업종을 먼저 입력해 주세요.'); $('#inIndustry').focus(); return; }
    var p = getPattern();
    var f = getFormula();
    var ctx = getCtxFromInputs();
    var body = buildBody(p, ctx, photoState.photos.length);
    var titles = generateTitles(ctx, f.id);
    writerState.titles = titles;
    writerState.selectedTitleIdx = 0;
    writerState.generated = true;
    $('#outBody').value = body;
    $('#outTitle').value = titles.length ? titles[0].text : '';
    $('#outHashtags').value = buildHashtags(ctx);
    renderTitleOptions(titles);
    updateCounts();
    recordHistory(p, f, $('#outTitle').value, region, industry);
    updateRotationInfo();
    updateTabChip();
    runCheck();
    toast('원고를 생성했습니다 (' + p.id + ' · ' + f.id + ' · 사진 ' + photoState.photos.length + '장)');
  }

  function runCheck() {
    var title = val('#outTitle') || '';
    var body = val('#outBody') || '';
    var tagsRaw = val('#outHashtags') || '';
    var all = [title, body, tagsRaw].join('\n');
    var mode = writerState.feeMode;
    var items = [];
    var badCount = 0, warnCount = 0;

    /* 1) 금지어 */
    var found = [];
    DATA.forbidden.forEach(function (rule) {
      var m = all.match(rule.re);
      if (m && m.length) {
        var seen = {};
        m.forEach(function (x) { seen[String(x).trim()] = true; });
        found.push({ word: rule.word, hits: Object.keys(seen), count: m.length, why: rule.why });
      }
    });
    if (!found.length) {
      items.push({ level: 'ok', html: '✓ 금지어 0건 — 정품·보증금·설치비 등 카피온 금지어가 없습니다.' });
    } else {
      found.forEach(function (f) {
        badCount += f.count;
        items.push({ level: 'bad', html: '✗ 금지어 <em>' + esc(f.word) + '</em> ' + f.count + '건 (' + esc(f.hits.join(', ')) + ') — ' + esc(f.why) });
      });
    }

    /* 2) 금액 표기 (모드별) */
    var am = all.match(DATA.amountRe) || [];
    var amShown = [];
    am.forEach(function (x) { if (amShown.indexOf(x) < 0) amShown.push(x); });
    if (mode === 'excluded') {
      if (!am.length) {
        items.push({ level: 'ok', html: '✓ 금액 표기 0건 — 금액 제외(상담 유도) 모드 통과' });
      } else {
        badCount += am.length;
        items.push({ level: 'bad', html: '✗ 금액 표기 ' + am.length + '건 (' + esc(amShown.slice(0, 4).join(', ')) + ') — 금액 제외 모드에서는 금액을 쓰지 않습니다.' });
      }
    } else {
      items.push({ level: 'info', html: 'i 금액 포함 모드 — 금액 ' + am.length + '건 허용 (' + esc(amShown.slice(0, 4).join(', ') || '본문에 금액 없음') + ')' });
    }

    /* 3) 사진 위치 */
    var photos = photoState.photos.length;
    var markers = [];
    var re = /\[사진\s*(\d+)\]/g, mm;
    while ((mm = re.exec(body))) markers.push(Number(mm[1]));
    if (photos === 0 && markers.length === 0) {
      items.push({ level: 'info', html: 'i 업로드한 사진 없음 — ① 단계에서 사진을 올리면 본문에 [사진 N]이 자동 배치됩니다.' });
    } else {
      var seqOk = markers.length === photos && markers.every(function (n, i) { return n === i + 1; });
      if (seqOk) {
        items.push({ level: 'ok', html: '✓ 사진 위치 ' + markers.length + '곳 — 사진 ' + photos + '장과 번호까지 일치합니다.' });
      } else if (photos > 0 && markers.length === 0) {
        warnCount++;
        items.push({ level: 'warn', html: '⚠ 사진 ' + photos + '장이 있는데 본문에 [사진 N] 자리가 없습니다.' });
      } else {
        warnCount++;
        items.push({ level: 'warn', html: '⚠ 본문 사진 위치 ' + markers.length + '곳 · 사진 ' + photos + '장 — 번호 순서 [' + (markers.join(', ') || '없음') + ']를 확인하세요.' });
      }
    }

    /* 4) 제목 길이 */
    if (title) {
      if (title.length > 45) {
        warnCount++;
        items.push({ level: 'warn', html: '⚠ 제목 ' + title.length + '자 — 45자 제한을 넘었습니다.' });
      } else {
        items.push({ level: 'ok', html: '✓ 제목 ' + title.length + '자 / 45자' });
      }
    } else {
      items.push({ level: 'info', html: 'i 원고를 생성하면 제목·본문·사진 위치를 검사합니다.' });
    }

    /* 5) 본문 분량 */
    if (body) {
      var noSpace = body.replace(/\s/g, '').length;
      if (body.length < 400) {
        warnCount++;
        items.push({ level: 'warn', html: '⚠ 본문 ' + body.length.toLocaleString('ko-KR') + '자 (공백 제외 ' + noSpace.toLocaleString('ko-KR') + '자) — 분량이 너무 짧습니다.' });
      } else {
        items.push({ level: 'info', html: 'i 본문 ' + body.length.toLocaleString('ko-KR') + '자 (공백 제외 ' + noSpace.toLocaleString('ko-KR') + '자)' + (body.length < 1200 ? ' — 1,200자 안팎을 권장합니다.' : ' — 읽기 좋은 분량입니다.') });
      }
    }

    $('#chkList').innerHTML = items.map(function (it) { return '<li class="' + it.level + '">' + it.html + '</li>'; }).join('');

    var chip = $('#chkStatus');
    chip.classList.remove('is-ok', 'is-warn', 'is-bad');
    var level = 'idle';
    if (!title && !body) {
      chip.textContent = '대기';
    } else if (badCount > 0) {
      level = 'bad';
      chip.textContent = '⚠ 금지어·규칙 ' + badCount + '건 확인 필요';
      chip.classList.add('is-bad');
    } else if (warnCount > 0) {
      level = 'warn';
      chip.textContent = '✅ 금지어 0건 · 확인 ' + warnCount + '건';
      chip.classList.add('is-warn');
    } else {
      level = 'ok';
      chip.textContent = '✅ 금지어 0건 · 규칙 통과';
      chip.classList.add('is-ok');
    }
    writerState.checkSummary = { badCount: badCount, warnCount: warnCount, chip: chip.textContent, level: level };

    var meta = $('#resultMeta');
    if (writerState.generated) {
      var p = getPattern(), f = getFormula();
      meta.textContent = p.id + ' · ' + f.id + ' · 사진 위치 ' + markers.length + '곳';
    } else if (!title && !body) {
      meta.textContent = '아직 생성하지 않았습니다';
    }
    updateExportSummary();
  }

  function fullManuscript() {
    var t = val('#outTitle').trim(), b = val('#outBody'), h = val('#outHashtags').trim();
    return [t, b, h].filter(Boolean).join('\n\n');
  }

  function copyText(text) {
    function legacy() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      return ok;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return legacy(); });
    }
    return Promise.resolve(legacy());
  }

  function doCopy(field) {
    if (field === 'title') {
      var t = val('#outTitle').trim();
      if (!t) { toast('복사할 제목이 없습니다.'); return; }
      copyText(t).then(function (ok) { toast(ok ? '제목을 복사했습니다.' : '복사하지 못했습니다. 제목 칸에서 직접 복사해 주세요.'); });
      return;
    }
    var text = fullManuscript();
    if (!text.trim()) { toast('먼저 원고를 생성해 주세요.'); return; }
    copyText(text).then(function (ok) { toast(ok ? '원고를 복사했습니다. 네이버 블로그에 붙여넣으세요.' : '복사하지 못했습니다. 본문 칸에서 직접 복사해 주세요.'); });
  }

  function initWriter() {
    /* 기종·패턴·제목 공식 채우기 */
    $('#inModel').innerHTML = DATA.models.map(function (m) { return '<option value="' + esc(m.value) + '">' + esc(m.label) + '</option>'; }).join('');
    $('#inModel').value = 'iR-ADV C5560i';
    $('#inPattern').innerHTML = DATA.patterns.map(function (p) { return '<option value="' + p.id + '">' + esc(p.id + ' · ' + p.name) + '</option>'; }).join('');
    $('#inPattern').value = DATA.patterns[0].id;
    $('#inTitleFormula').innerHTML = DATA.titles.map(function (t) { return '<option value="' + t.id + '">' + esc(t.id + ' · ' + t.name) + '</option>'; }).join('');
    $('#inTitleFormula').value = DATA.patterns[0].defaultTitle;
    $('#dataBadge').textContent = '패턴 ' + DATA.patterns.length + ' · 제목 ' + DATA.titles.length + ' · ' + DATA.meta.updatedAt;

    /* 추천 칩 */
    function renderChips(wrapSel, list, inputSel) {
      var wrap = $(wrapSel);
      wrap.innerHTML = list.map(function (v) { return '<button type="button" class="chip" data-val="' + esc(v) + '">' + esc(v) + '</button>'; }).join('');
      wrap.addEventListener('click', function (e) {
        var b = e.target.closest('.chip');
        if (!b) return;
        $(inputSel).value = b.getAttribute('data-val');
        $$('.chip', wrap).forEach(function (c) { c.classList.toggle('is-on', c === b); });
        updateKeywordHint();
      });
    }
    renderChips('#regionChips', DATA.regions, '#inRegion');
    renderChips('#industryChips', DATA.industries, '#inIndustry');

    ['#inRegion', '#inKeyword'].forEach(function (sel) {
      $(sel).addEventListener('input', function () {
        if (sel === '#inRegion') {
          var v = val('#inRegion');
          $$('#regionChips .chip').forEach(function (c) { c.classList.toggle('is-on', c.getAttribute('data-val') === v); });
        }
        updateKeywordHint();
      });
    });
    $('#inIndustry').addEventListener('input', function () {
      var v = val('#inIndustry');
      $$('#industryChips .chip').forEach(function (c) { c.classList.toggle('is-on', c.getAttribute('data-val') === v); });
    });

    $('#inPattern').addEventListener('change', onPatternChange);
    $('#inTitleFormula').addEventListener('change', function () { updateTitleRule(); updateTabChip(); });
    $('#btnRecommend').addEventListener('click', recommendPattern);
    $('#btnGenerate').addEventListener('click', generate);

    $('#modeFeeExcluded').addEventListener('click', function () { setFeeMode('excluded'); });
    $('#modeFeeIncluded').addEventListener('click', function () { setFeeMode('included'); });

    $('#titleOptions').addEventListener('click', function (e) {
      var b = e.target.closest('.title-btn');
      if (!b) return;
      var idx = Number(b.getAttribute('data-idx')) || 0;
      writerState.selectedTitleIdx = idx;
      var t = writerState.titles[idx];
      if (t) {
        $('#outTitle').value = t.text;
        renderTitleOptions(writerState.titles);
        updateCounts();
        runCheck();
      }
    });

    ['#outTitle', '#outBody', '#outHashtags'].forEach(function (sel) {
      $(sel).addEventListener('input', function () { updateCounts(); runCheck(); });
    });
    $('#btnCopyTitle').addEventListener('click', function () { doCopy('title'); });
    $('#btnCopyAll').addEventListener('click', function () { doCopy('all'); });
    $('#btnCopyAll2').addEventListener('click', function () { doCopy('all'); });
    $('#btnGoExport').addEventListener('click', function () { switchTab('export'); });

    updatePatternDesc();
    updateTitleRule();
    updateTabChip();
    updateKeywordHint();
    renderTitleOptions([]);
    updateCounts();
    runCheck();
  }

  /* =========================================================
     ③ 내보내기 · ZIP
     ========================================================= */
  function cleanPart(s) {
    return String(s || '').replace(/\s+/g, '').replace(/[\\/:*?"<>|]/g, '').slice(0, 16) || '지역';
  }
  function exportFileName(ext) {
    var region = cleanPart(val('#inRegion') || '지역');
    var industry = String(val('#inIndustry') || '업종').replace(/\s+/g, '').replace(/[\\/:*?"<>|]/g, '').slice(0, 12) || '업종';
    return '카피온블로그_' + todayStr() + '_' + region + '_' + industry + '.' + ext;
  }

  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 800);
  }

  function crc32(buf) {
    var table = crc32.table;
    if (!table) {
      table = crc32.table = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c >>> 0;
      }
    }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function makeZip(files) {
    var enc = new TextEncoder();
    var parts = [], central = [], offset = 0;
    var now = new Date();
    var dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
    var dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
    files.forEach(function (f) {
      var nameBytes = enc.encode(f.name);
      var crc = crc32(f.data);
      var size = f.data.length;
      var lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true);      /* UTF-8 파일명 */
      lh.setUint16(8, 0, true);           /* 저장(무압축) */
      lh.setUint16(10, dosTime, true);
      lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, size, true);
      lh.setUint32(22, size, true);
      lh.setUint16(26, nameBytes.length, true);
      lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), nameBytes, f.data);

      var ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true);
      ch.setUint16(14, dosDate, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, size, true);
      ch.setUint32(24, size, true);
      ch.setUint16(28, nameBytes.length, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), nameBytes);
      offset += 30 + nameBytes.length + size;
    });
    var cdStart = offset, cdSize = 0;
    central.forEach(function (c) { cdSize += c.length; });
    var eocd = new DataView(new ArrayBuffer(22));
    eocd.setUint32(0, 0x06054b50, true);
    eocd.setUint16(8, files.length, true);
    eocd.setUint16(10, files.length, true);
    eocd.setUint32(12, cdSize, true);
    eocd.setUint32(16, cdStart, true);
    var all = parts.concat(central, [new Uint8Array(eocd.buffer)]);
    return new Blob(all, { type: 'application/zip' });
  }

  function updateExportSummary() {
    var dl = $('#expSummary');
    if (!dl) return;
    var p = getPattern(), f = getFormula();
    var title = val('#outTitle').trim();
    var body = val('#outBody') || '';
    var photos = photoState.photos.length;
    var mos = photoState.photos.reduce(function (a, x) { return a + x.ops.length; }, 0);
    var chk = writerState.checkSummary || { level: 'idle', chip: '대기' };
    var chkClass = chk.level === 'ok' ? 'ok' : (chk.level === 'bad' ? 'bad' : (chk.level === 'warn' ? 'warn' : ''));
    var html = '';
    html += '<dt>제목</dt><dd>' + (title ? esc(title) : '<span style="color:#8492A6">제목 없음</span>') + '</dd>';
    html += '<dt>패턴</dt><dd>' + esc(p.id + ' · ' + p.name) + '</dd>';
    html += '<dt>제목 공식</dt><dd>' + esc(f.id + ' · ' + f.name) + '</dd>';
    html += '<dt>본문</dt><dd>' + body.length.toLocaleString('ko-KR') + '자</dd>';
    html += '<dt>사진</dt><dd>' + photos + '장 · 모자이크 ' + mos + '곳</dd>';
    html += '<dt>검사</dt><dd class="' + chkClass + '">' + esc(chk.chip) + '</dd>';
    html += '<dt>파일명</dt><dd><code>' + esc(exportFileName('zip')) + '</code></dd>';
    dl.innerHTML = html;

    var list = $('#expPhotos');
    var photoCount = $('#expPhotoCount');
    if (photoCount) photoCount.textContent = photos + '장';
    var empty = $('#expPhotoEmpty');
    if (empty) empty.hidden = photos > 0;
    if (list) {
      list.innerHTML = photoState.photos.map(function (ph, i) {
        return '<li class="exp-item" data-exp-idx="' + i + '">' +
          (ph.thumbUrl ? '<img class="exp-thumb" src="' + ph.thumbUrl + '" alt="">' : '') +
          '<span class="exp-meta"><b>[사진 ' + (i + 1) + '] ' + pad(i + 1) + '.jpg</b><span>' + ph.width + '×' + ph.height + ' · 모자이크 ' + ph.ops.length + '곳</span></span>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-exp-save="' + i + '">⬇ 저장</button></li>';
      }).join('');
    }
  }

  function renderExport() {
    updateExportSummary();
  }

  function exportTxt() {
    var text = fullManuscript();
    if (!text.trim()) { toast('먼저 원고를 생성해 주세요.'); return; }
    var blob = new Blob(['\ufeff' + text], { type: 'text/plain;charset=utf-8' });
    downloadBlob(blob, exportFileName('txt'));
    toast('원고 .txt를 내려받았습니다 (UTF-8 BOM).');
  }

  function exportZip() {
    var text = fullManuscript();
    if (!text.trim()) { toast('먼저 원고를 생성해 주세요.'); return; }
    var btn = $('#btnExpZip');
    var old = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'ZIP 만드는 중…';
    var enc = new TextEncoder();
    var entries = [{ name: '원고.txt', data: enc.encode('\ufeff' + text) }];
    var chain = Promise.resolve();
    photoState.photos.forEach(function (ph, i) {
      chain = chain.then(function () {
        return photoToJpegBlob(ph, 0.92).then(function (blob) {
          return blob.arrayBuffer();
        }).then(function (buf) {
          entries.push({ name: pad(i + 1) + '.jpg', data: new Uint8Array(buf) });
        });
      });
    });
    chain.then(function () {
      var zipBlob = makeZip(entries);
      downloadBlob(zipBlob, exportFileName('zip'));
      toast('ZIP을 내려받았습니다 (원고.txt + 사진 ' + photoState.photos.length + '장)');
    }).catch(function () {
      toast('ZIP을 만들지 못했습니다. 사진별 저장을 이용해 주세요.');
    }).then(function () {
      btn.disabled = false;
      btn.textContent = old;
    });
  }

  function initExport() {
    $('#btnExpTxt').addEventListener('click', exportTxt);
    $('#btnExpZip').addEventListener('click', exportZip);
    $('#expPhotos').addEventListener('click', function (e) {
      var b = e.target.closest('[data-exp-save]');
      if (!b) return;
      savePhotoByIndex(Number(b.getAttribute('data-exp-save')));
    });
  }

  /* =========================================================
     시작
     ========================================================= */
  function init() {
    initTabs();
    initPhoto();
    initWriter();
    initExport();
    initGate();
    updatePhotoBadges();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
