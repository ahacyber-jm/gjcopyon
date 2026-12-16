/* =========================================================
   카피온 COPYON — app.js
   외부 라이브러리 없이 동작하는 정적 페이지 스크립트
   ========================================================= */
(function () {
  'use strict';

  var header = document.getElementById('siteHeader');
  var navToggle = document.getElementById('navToggle');
  var drawer = document.getElementById('mobileDrawer');
  var navLinks = document.querySelectorAll('.nav a');
  var prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- 스크롤 상태 ---------- */
  function onScroll() {
    if (!header) return;
    header.classList.toggle('is-scrolled', window.scrollY > 8);
  }
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  /* ---------- 로고 · 맨 위로 : 항상 문서 맨 위(y=0)로 ----------
     #top 앵커는 헤더 아래(78px)에 있어서 해시 이동만 하면 그만큼 아래에서 멈춥니다.
     클릭을 직접 받아 scrollY 0까지 올립니다. */
  document.addEventListener('click', function (e) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (e.button && e.button !== 0)) return;
    var link = e.target.closest ? e.target.closest('a[href="#top"]') : null;
    if (!link) return;
    e.preventDefault();
    window.scrollTo({ top: 0, left: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
    if (history.replaceState) history.replaceState(null, '', window.location.pathname + window.location.search + '#top');
  });

  /* ---------- 모바일 메뉴 ---------- */
  function closeDrawer() {
    if (!drawer) return;
    drawer.hidden = true;
    navToggle.setAttribute('aria-expanded', 'false');
    navToggle.setAttribute('aria-label', '메뉴 열기');
    document.body.style.overflow = '';
    document.documentElement.classList.remove('drawer-open');
  }
  function openDrawer() {
    if (!drawer) return;
    drawer.hidden = false;
    navToggle.setAttribute('aria-expanded', 'true');
    navToggle.setAttribute('aria-label', '메뉴 닫기');
    document.body.style.overflow = 'hidden';
    document.documentElement.classList.add('drawer-open');
  }
  if (navToggle) {
    navToggle.addEventListener('click', function () {
      if (navToggle.getAttribute('aria-expanded') === 'true') closeDrawer();
      else openDrawer();
    });
  }
  if (drawer) {
    drawer.addEventListener('click', function (e) {
      if (e.target.closest('a')) closeDrawer();
    });
  }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeDrawer();
  });
  window.addEventListener('resize', function () {
    if (window.innerWidth > 940) closeDrawer();
  });

  /* ---------- 현재 섹션 표시 ---------- */
  var sections = ['lineup', 'why', 'process', 'cases', 'area', 'faq']
    .map(function (id) { return document.getElementById(id); })
    .filter(Boolean);

  if ('IntersectionObserver' in window && sections.length) {
    var navObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        navLinks.forEach(function (a) {
          a.classList.toggle('is-active', a.getAttribute('href') === '#' + entry.target.id);
        });
      });
    }, { rootMargin: '-45% 0px -50% 0px', threshold: 0 });
    sections.forEach(function (s) { navObserver.observe(s); });
  }

  /* ---------- 등장 애니메이션 ---------- */
  var revealTargets = document.querySelectorAll(
    '.section-head, .promise-card, .machine, .step, .case-card, .industry-card, .area-card, .faq-item, .fee-band, .cases-more, .compare, .other-services, .blogband-inner'
  );
  if (!prefersReduced && 'IntersectionObserver' in window) {
    revealTargets.forEach(function (el) { el.classList.add('reveal'); });
    var revealObserver = new IntersectionObserver(function (entries, obs) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-in');
        obs.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    revealTargets.forEach(function (el) { revealObserver.observe(el); });
  }

  /* ---------- FAQ 한 번에 하나만 열기 ---------- */
  var faqItems = document.querySelectorAll('.faq-item');
  faqItems.forEach(function (item) {
    item.addEventListener('toggle', function () {
      if (!item.open) return;
      faqItems.forEach(function (other) {
        if (other !== item && other.open) other.open = false;
      });
    });
  });

  /* ---------- 견적 버튼 → 관심 항목 자동 선택 ---------- */
  var interest = document.getElementById('fInterest');
  document.querySelectorAll('[data-fill]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var wanted = btn.getAttribute('data-fill');
      if (!interest || !wanted) return;
      Array.prototype.forEach.call(interest.options, function (opt) {
        if (opt.value === wanted) interest.value = wanted;
      });
    });
  });

  /* ---------- 지역 칩 → 견적 폼 「설치 지역」 자동 입력 ----------
     칩은 각각 #quote 앵커라 JS가 없어도 견적 폼으로 이동합니다. */
  var areaField = document.getElementById('fArea');
  var areaChips = document.querySelectorAll('.area-chip');
  if (areaField && areaChips.length) {
    Array.prototype.forEach.call(areaChips, function (chip) {
      chip.addEventListener('click', function () {
        var wanted = chip.getAttribute('data-area');
        if (!wanted) return;
        areaField.value = wanted;

        Array.prototype.forEach.call(areaChips, function (other) {
          other.classList.toggle('is-selected', other === chip);
        });

        var mark = function () {
          areaField.classList.add('is-flash');
          if (window.innerWidth > 940) areaField.focus({ preventScroll: true });
        };
        if (prefersReduced) mark();
        else window.setTimeout(mark, 420);
        window.setTimeout(function () { areaField.classList.remove('is-flash'); }, 2400);
      });
    });
  }

  /* ---------- 기종 상세 페이지에서 넘어온 기종 자동 선택 (?model=c5560i) ---------- */
  var MODEL_PARAM = {
    'c5550i': 'iR ADV C5550i',
    'c5560i': 'iR ADV C5560i',
    'dx-c5750i': 'iR ADV DX C5750i',
    'dx-c5760i': 'iR ADV DX C5760i'
  };
  (function () {
    var matched = window.location.search.match(/[?&]model=([^&#]*)/);
    if (!interest || !matched) return;
    var wanted = MODEL_PARAM[decodeURIComponent(matched[1]).toLowerCase()];
    if (!wanted) return;
    Array.prototype.forEach.call(interest.options, function (opt) {
      if (opt.value === wanted) interest.value = wanted;
    });
  })();

  /* ---------- 견적 문의 폼 (정적 페이지 → 메일 앱) ---------- */
  var form = document.getElementById('quoteForm');
  var help = document.getElementById('formHelp');

  function setHelp(text, state) {
    if (!help) return;
    help.textContent = text;
    help.classList.remove('is-error', 'is-done');
    if (state) help.classList.add(state);
  }

  if (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();

      var name = form.elements.name.value.trim();
      var phone = form.elements.phone.value.trim();
      var area = form.elements.area.value.trim();
      var item = form.elements.interest.value;
      var message = form.elements.message.value.trim();
      var agree = document.getElementById('fAgree');

      if (!name) {
        form.elements.name.focus();
        setHelp('이름 또는 업체명을 적어 주세요.', 'is-error');
        return;
      }
      if (!phone || phone.replace(/[^0-9]/g, '').length < 8) {
        form.elements.phone.focus();
        setHelp('연락 받으실 번호를 정확히 적어 주세요.', 'is-error');
        return;
      }
      if (!agree.checked) {
        agree.focus();
        setHelp('개인정보 수집·이용에 동의해 주셔야 문의를 보낼 수 있습니다.', 'is-error');
        return;
      }

      var subject = '[카피온 견적문의] ' + name + (area ? ' / ' + area : '');
      var body = [
        '이름 / 업체명: ' + name,
        '연락처: ' + phone,
        '설치 지역: ' + (area || '-'),
        '관심 항목: ' + (item || '추천 받기'),
        '',
        '문의 내용:',
        (message || '-'),
        '',
        '---',
        'gjcopyon.co.kr 견적 문의 폼에서 보냄'
      ].join('\n');

      var mailto = 'mailto:copy-on@naver.com'
        + '?subject=' + encodeURIComponent(subject)
        + '&body=' + encodeURIComponent(body);

      setHelp('메일 앱이 열리면 그대로 보내 주세요. 열리지 않으면 010-6822-9088로 전화 주시면 바로 도와드립니다.', 'is-done');
      window.location.href = mailto;
    });
  }

  /* =========================================================
     기종 상세 팝업 (요금제 · 약정 선택)
     ========================================================= */
  var MODELS = {
    'c5550i': {
      id: 'c5550i',
      name: 'iR ADV C5550i',
      select: 'iR ADV C5550i',
      series: '캐논 imageRUNNER ADVANCE C5500 시리즈',
      speed: 50,
      sub: 'A3 컬러 · 1패스 양면 스캔 150매 · 10.1인치 터치패널',
      img: 'assets/img/model-c5550i.webp',
      imgW: 471, imgH: 884,
      alt: '캐논 iR ADV C5550i A3 컬러 복합기',
      feature: 'A3 컬러 복합기의 기준을 갖춘 기종입니다. 복사·출력·스캔을 한 대로 쓰면서 토너와 소모품, 정기 점검은 카피온이 맡습니다. 원고 150매를 한 번에 넣고 양면을 동시에 읽는 1패스 양면 스캔(분당 160면)과 10.1인치 터치패널을 갖춰, 하루 출력이 많지 않은 사무실·학원·병원에 맞습니다.',
      chips: ['A3 · SRA3', '1,200 × 1,200 dpi', '1패스 양면 스캔', '10.1인치 터치패널'],
      specs: [
        ['출력 속도', '흑백·컬러 분당 50매 (A4)'],
        ['첫 장 출력', '흑백 3.5초 · 컬러 5.2초'],
        ['원고 급지(ADF)', '1패스 양면 150매'],
        ['양면 스캔', '분당 160면 (300dpi)'],
        ['조작부', '10.1인치 컬러 터치패널'],
        ['출력 해상도', '최대 1,200 × 1,200 dpi'],
        ['기본 급지', '1,200매 (최대 6,350매)']
      ],
      full: [
        ['기본 정보 · 출력', [
          ['제품 구분', 'A3 컬러 레이저 복합기'],
          ['주요 기능', '복사·인쇄·스캔·전송·저장 (팩스 옵션)'],
          ['조작부', '10.1인치 컬러 터치 패널'],
          ['메모리', '4GB'],
          ['저장장치', '250GB HDD'],
          ['출력 속도', '분당 50매 (A4, 흑백·컬러)'],
          ['첫 장 출력', '흑백 3.5초 / 컬러 5.2초'],
          ['출력 해상도', '최대 1,200 × 1,200dpi'],
          ['확대·축소', '25~400% (1% 단위)']
        ]],
        ['스캔 · 용지 · 크기', [
          ['원고 급지', '150매 (1패스 양면 자동 원고 이송)'],
          ['양면 스캔', '분당 160면 (300dpi, 흑백·컬러)'],
          ['스캔 해상도', '600 × 600dpi'],
          ['전송', '이메일·SMB·FTP·WebDAV·박스 저장'],
          ['파일 형식', 'PDF·검색 가능 PDF·Word·PowerPoint·XPS'],
          ['기본 급지', '1,200매 (550매 카세트 2단 + 100매 수동)'],
          ['최대 급지', '6,350매 (옵션 구성)'],
          ['용지 무게', '카세트 52~256g/㎡ · 수동 52~300g/㎡'],
          ['본체 크기', '620 × 742 × 950mm'],
          ['무게', '약 142kg (토너 포함)'],
          ['전원·소비전력', '220~240V, 50/60Hz · 최대 1,800W 이하']
        ]]
      ],
      fit: ['소규모 사무실', '1인·소수 인원 사무실', '학원·교습소']
    },
    'c5560i': {
      id: 'c5560i',
      name: 'iR ADV C5560i',
      select: 'iR ADV C5560i',
      series: '캐논 imageRUNNER ADVANCE C5500 시리즈',
      speed: 60,
      sub: 'A3 컬러 · 1패스 양면 스캔 150매 · 10.1인치 터치패널',
      img: 'assets/img/model-c5560i.webp',
      imgW: 471, imgH: 884,
      alt: '캐논 iR ADV C5560i A3 고속 컬러 복합기',
      feature: 'C5550i와 같은 본제에 출력 속도만 올린 기종입니다. 같은 원고를 더 빨리, 첫 장이 흑백 2.9초·컬러 4.5초에 나옵니다. 원고 150매 1패스 양면 스캔(분당 160면)과 10.1인치 터치패널은 같고, 출력이 꾸준히 몰리는 사무실에서 가장 많이 제안하는 구성입니다.',
      chips: ['A3 · SRA3', '1,200 × 1,200 dpi', '1패스 양면 스캔', '10.1인치 터치패널'],
      specs: [
        ['출력 속도', '흑백·컬러 분당 60매 (A4)'],
        ['첫 장 출력', '흑백 2.9초 · 컬러 4.5초'],
        ['원고 급지(ADF)', '1패스 양면 150매'],
        ['양면 스캔', '분당 160면 (300dpi)'],
        ['조작부', '10.1인치 컬러 터치패널'],
        ['출력 해상도', '최대 1,200 × 1,200 dpi'],
        ['기본 급지', '1,200매 (최대 6,350매)']
      ],
      full: [
        ['기본 정보 · 출력', [
          ['제품 구분', 'A3 컬러 레이저 복합기'],
          ['주요 기능', '복사·인쇄·스캔·전송·저장 (팩스 옵션)'],
          ['조작부', '10.1인치 컬러 터치 패널'],
          ['메모리', '4GB'],
          ['저장장치', '250GB HDD'],
          ['출력 속도', '분당 60매 (A4, 흑백·컬러)'],
          ['첫 장 출력', '흑백 2.9초 / 컬러 4.5초'],
          ['출력 해상도', '최대 1,200 × 1,200dpi'],
          ['확대·축소', '25~400% (1% 단위)']
        ]],
        ['스캔 · 용지 · 크기', [
          ['원고 급지', '150매 (1패스 양면 자동 원고 이송)'],
          ['양면 스캔', '분당 160면 (300dpi, 흑백·컬러)'],
          ['스캔 해상도', '600 × 600dpi'],
          ['전송', '이메일·SMB·FTP·WebDAV·박스 저장'],
          ['파일 형식', 'PDF·검색 가능 PDF·Word·PowerPoint·XPS'],
          ['기본 급지', '1,200매 (550매 카세트 2단 + 100매 수동)'],
          ['최대 급지', '6,350매 (옵션 구성)'],
          ['용지 무게', '카세트 52~256g/㎡ · 수동 52~300g/㎡'],
          ['본체 크기', '620 × 742 × 950mm'],
          ['무게', '약 142kg (토너 포함)'],
          ['전원·소비전력', '220~240V, 50/60Hz · 최대 1,800W 이하']
        ]]
      ],
      fit: ['보험·법무·세무', '병·의원', '학원·교습소']
    },
    'dx-c5750i': {
      id: 'dx-c5750i',
      name: 'iR ADV DX C5750i',
      select: 'iR ADV DX C5750i',
      series: '캐논 imageRUNNER ADVANCE DX C5700 시리즈',
      speed: 50,
      sub: 'A3 컬러 · 1패스 양면 스캔 200매 · 10.1인치 터치패널',
      img: 'assets/img/model-dx-c5750i.webp',
      imgW: 474, imgH: 884,
      alt: '캐논 iR ADV DX C5750i A3 컬러 복합기',
      feature: '출력보다 쌓인 종이를 파일로 만드는 일이 많은 사무실을 위한 기종입니다. 원고를 200매까지 넣고 양면을 분당 270면으로 읽어, 계약서·증빙·교재를 대량으로 파일화하는 곳에 맞습니다. 10.1인치 터치패널과 최대 1,200 × 1,200 dpi 출력을 갖췄고, 스캔한 문서를 네트워크·USB·박스로 바로 보낼 수 있습니다.',
      chips: ['A3 · SRA3', '1,200 × 1,200 dpi', '양면 스캔 270면', '10.1인치 터치패널'],
      specs: [
        ['출력 속도', '흑백·컬러 분당 50매 (A4)'],
        ['첫 장 출력', '흑백 3.5초 · 컬러 5.2초'],
        ['원고 급지(ADF)', '1패스 양면 200매'],
        ['양면 스캔', '분당 270면 (300dpi)'],
        ['조작부', '10.1인치 컬러 터치패널'],
        ['출력 해상도', '최대 1,200 × 1,200 dpi'],
        ['기본 급지', '1,200매 (최대 6,350매)']
      ],
      full: [
        ['기본 정보 · 출력', [
          ['제품 구분', 'A3 컬러 레이저 복합기 (DX 시리즈)'],
          ['주요 기능', '복사·인쇄·스캔·전송·저장 (팩스 옵션)'],
          ['조작부', '10.1인치 컬러 터치 패널'],
          ['메모리', '4GB'],
          ['저장장치', '320GB (사용 가능 250GB)'],
          ['출력 속도', '분당 50매 (A4, 흑백·컬러)'],
          ['첫 장 출력', '흑백 3.5초 / 컬러 5.2초'],
          ['출력 해상도', '최대 1,200 × 1,200dpi'],
          ['확대·축소', '25~400% (1% 단위)']
        ]],
        ['스캔 · 용지 · 크기', [
          ['원고 급지', '200매 (1패스 양면 자동 원고 이송)'],
          ['양면 스캔', '분당 270면 (300dpi 전송, 흑백·컬러)'],
          ['스캔 해상도', '600 × 600dpi'],
          ['전송', '이메일·SMB·FTP·WebDAV·박스 저장'],
          ['파일 형식', 'PDF·검색 가능 PDF·Word·PowerPoint·XPS'],
          ['기본 급지', '1,200매 (550매 카세트 2단 + 100매 수동)'],
          ['최대 급지', '6,350매 (옵션 구성)'],
          ['용지 무게', '카세트 52~256g/㎡ · 수동 52~300g/㎡'],
          ['본체 크기', '620 × 722 × 937mm'],
          ['무게', '약 143kg (토너 포함)'],
          ['전원', '220~240V, 50/60Hz']
        ]]
      ],
      fit: ['법무·세무·회계', '관공서·기업', '병원 원무·검진']
    },
    'dx-c5760i': {
      id: 'dx-c5760i',
      name: 'iR ADV DX C5760i',
      select: 'iR ADV DX C5760i',
      series: '캐논 imageRUNNER ADVANCE DX C5700 시리즈',
      speed: 60,
      sub: 'A3 컬러 · 1패스 양면 스캔 200매 · 10.1인치 터치패널',
      img: 'assets/img/model-dx-c5760i.webp',
      imgW: 474, imgH: 884,
      alt: '캐논 iR ADV DX C5760i A3 고속 컬러 복합기',
      feature: '출력과 스캔이 모두 많은 곳을 위한 조합입니다. 분당 60매 출력에 원고 200매, 양면 스캔 분당 270면. 여러 부서가 한 대를 함께 쓰는 사무실에서 줄을 세우지 않는 구성입니다. 첫 장이 흑백 2.9초·컬러 4.5초로 빨라 대기 시간이 짧고, 스캔 문서를 네트워크·USB·박스로 바로 전송할 수 있습니다.',
      chips: ['A3 · SRA3', '1,200 × 1,200 dpi', '양면 스캔 270면', '10.1인치 터치패널'],
      specs: [
        ['출력 속도', '흑백·컬러 분당 60매 (A4)'],
        ['첫 장 출력', '흑백 2.9초 · 컬러 4.5초'],
        ['원고 급지(ADF)', '1패스 양면 200매'],
        ['양면 스캔', '분당 270면 (300dpi)'],
        ['조작부', '10.1인치 컬러 터치패널'],
        ['출력 해상도', '최대 1,200 × 1,200 dpi'],
        ['기본 급지', '1,200매 (최대 6,350매)']
      ],
      full: [
        ['기본 정보 · 출력', [
          ['제품 구분', 'A3 컬러 레이저 복합기 (DX 시리즈)'],
          ['주요 기능', '복사·인쇄·스캔·전송·저장 (팩스 옵션)'],
          ['조작부', '10.1인치 컬러 터치 패널'],
          ['메모리', '4GB'],
          ['저장장치', '320GB (사용 가능 250GB)'],
          ['출력 속도', '분당 60매 (A4, 흑백·컬러)'],
          ['첫 장 출력', '흑백 2.9초 / 컬러 4.5초'],
          ['출력 해상도', '최대 1,200 × 1,200dpi'],
          ['확대·축소', '25~400% (1% 단위)']
        ]],
        ['스캔 · 용지 · 크기', [
          ['원고 급지', '200매 (1패스 양면 자동 원고 이송)'],
          ['양면 스캔', '분당 270면 (300dpi 전송, 흑백·컬러)'],
          ['스캔 해상도', '600 × 600dpi'],
          ['전송', '이메일·SMB·FTP·WebDAV·박스 저장'],
          ['파일 형식', 'PDF·검색 가능 PDF·Word·PowerPoint·XPS'],
          ['기본 급지', '1,200매 (550매 카세트 2단 + 100매 수동)'],
          ['최대 급지', '6,350매 (옵션 구성)'],
          ['용지 무게', '카세트 52~256g/㎡ · 수동 52~300g/㎡'],
          ['본체 크기', '620 × 722 × 937mm'],
          ['무게', '약 143kg (토너 포함)'],
          ['전원', '220~240V, 50/60Hz']
        ]]
      ],
      fit: ['기업·관공서', '아파트 관리사무소', '대형 학원·교습소']
    }
  };

  var PLANS = [
    { id: 'basic', name: '기본', badge: '', pages: [3000, 300] },
    { id: 'popular', name: '인기', badge: '인기', pages: [5000, 500] },
    { id: 'biz', name: '비즈니스', badge: '', pages: [7000, 1000] }
  ];
  var TERMS = [
    { id: 36, label: '3년 약정', short: '3년', note: '표준' },
    { id: 24, label: '2년 약정', short: '2년', note: '짧은 약정' },
    { id: 12, label: '1년 약정', short: '1년', note: '짧은 약정' }
  ];

  /* 월 이용료 — 어썸오피스(asome.co.kr)가 공개한 4기종 요금표를 기준으로 정리했습니다.
     (2026-12-13 확인, 부가세 별도) 기준가는 '3년 약정 · 기본 요금제'입니다.
       요금제 가중 : 기본 +0원 / 인기 +20,000원 / 비즈니스 +40,000원
       약정 가중   : 3년 +0원 / 2년 +10,000원 / 1년 +20,000원
     숫자를 바꾸면 팝업 금액 카드 · 요금제·약정 카드 · 3×3 표 · 견적 문의 문구가 함께 바뀝니다. */
  var PRICING = {
    'c5550i': {
      basic:   { 36: 100000, 24: 110000, 12: 120000 },
      popular: { 36: 120000, 24: 130000, 12: 140000 },
      biz:     { 36: 140000, 24: 150000, 12: 160000 }
    },
    'c5560i': {
      basic:   { 36: 110000, 24: 120000, 12: 130000 },
      popular: { 36: 130000, 24: 140000, 12: 150000 },
      biz:     { 36: 150000, 24: 160000, 12: 170000 }
    },
    'dx-c5750i': {
      basic:   { 36: 110000, 24: 120000, 12: 130000 },
      popular: { 36: 130000, 24: 140000, 12: 150000 },
      biz:     { 36: 150000, 24: 160000, 12: 170000 }
    },
    'dx-c5760i': {
      basic:   { 36: 120000, 24: 130000, 12: 140000 },
      popular: { 36: 140000, 24: 150000, 12: 160000 },
      biz:     { 36: 160000, 24: 170000, 12: 180000 }
    }
  };

  /* 월 기본 매수 초과 사용 단가 (부가세 별도) — 네 기종 공통, 흑백 장당 10원 · 컬러 장당 100원 */
  var OVERAGE = {
    'c5550i': { bw: 10, color: 100 },
    'c5560i': { bw: 10, color: 100 },
    'dx-c5750i': { bw: 10, color: 100 },
    'dx-c5760i': { bw: 10, color: 100 }
  };

  var mm = document.getElementById('modelModal');
  var mmInner = document.getElementById('mmInner');
  var mmLastFocus = null;
  var mmModel = null;
  var mmPlan = 'basic';
  var mmTerm = 36;

  function num(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function isQuote(v) { return v === null || v === undefined; }
  function priceText(v) { return isQuote(v) ? '맞춤 견적' : num(v) + '원'; }
  function ovrRate(id) { return OVERAGE[id] || { bw: 10, color: 100 }; }
  function planById(id) {
    for (var i = 0; i < PLANS.length; i++) { if (PLANS[i].id === id) return PLANS[i]; }
    return PLANS[0];
  }
  function termById(id) {
    for (var i = 0; i < TERMS.length; i++) { if (TERMS[i].id === id) return TERMS[i]; }
    return TERMS[0];
  }
  function deltaText(d) {
    return (d < 0 ? '−' : '+') + num(Math.abs(d)) + '원';
  }
  function planExtra(m, plan) {
    var base = PRICING[m.id].basic[mmTerm];
    var v = PRICING[m.id][plan.id][mmTerm];
    if (isQuote(v) || isQuote(base)) return '상담에서 안내';
    return deltaText(v - base);
  }
  function termExtra(m, term) {
    var base = PRICING[m.id][mmPlan][36];
    var v = PRICING[m.id][mmPlan][term.id];
    if (isQuote(v) || isQuote(base)) return '상담에서 안내';
    return deltaText(v - base);
  }

  function renderModal(m) {
    var planBtns = PLANS.map(function (p) {
      return '<button type="button" class="mm-opt" data-plan="' + p.id + '" aria-pressed="' + (p.id === mmPlan) + '">'
        + (p.badge ? '<span class="mm-opt__badge">' + p.badge + '</span>' : '')
        + '<span class="mm-opt__name">' + p.name + '</span>'
        + '<span class="mm-opt__meta">흑백 ' + num(p.pages[0]) + ' · 컬러 ' + num(p.pages[1]) + '</span>'
        + '<span class="mm-opt__extra">' + planExtra(m, p) + '</span>'
        + '</button>';
    }).join('');

    var termBtns = TERMS.map(function (t) {
      return '<button type="button" class="mm-opt" data-term="' + t.id + '" aria-pressed="' + (t.id === mmTerm) + '">'
        + '<span class="mm-opt__name">' + t.label + '</span>'
        + '<span class="mm-opt__extra">' + termExtra(m, t) + '</span>'
        + '</button>';
    }).join('');

    var specsHtml = m.specs.map(function (row) {
      return '<li><span class="k">' + row[0] + '</span><span class="v">' + row[1] + '</span></li>';
    }).join('');

    var fullHtml = m.full.map(function (group) {
      return '<tr class="is-group"><th colspan="2">' + group[0] + '</th></tr>'
        + group[1].map(function (row) {
          return '<tr><th scope="row">' + row[0] + '</th><td>' + row[1] + '</td></tr>';
        }).join('');
    }).join('');

    var tableHtml = PLANS.map(function (p) {
      return '<tr data-row="' + p.id + '"><th scope="row">' + p.name
        + '<span>흑백 ' + num(p.pages[0]) + ' · 컬러 ' + num(p.pages[1]) + '</span></th>'
        + TERMS.map(function (t) {
          return '<td data-cell="' + p.id + ':' + t.id + '">' + priceText(PRICING[m.id][p.id][t.id]) + '</td>';
        }).join('')
        + '</tr>';
    }).join('');

    var switchHtml = Object.keys(MODELS).filter(function (k) { return k !== m.id; }).map(function (k) {
      return '<li><button type="button" data-switch="' + k + '">' + MODELS[k].name + '</button></li>';
    }).join('');

    mmInner.innerHTML =
      '<div class="mm-head">'
      + '<p class="mm-series">' + m.series + '</p>'
      + '<h3 class="mm-title" id="mmTitle">' + m.name + '<span class="mm-speed">분당 ' + m.speed + '매</span></h3>'
      + '<p class="mm-sub" id="mmSub">' + m.sub + '</p>'
      + '<button type="button" class="mm-close" data-mm-close aria-label="상세 보기 닫기">'
      + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg>'
      + '</button></div>'
      + '<div class="mm-body">'
      + '<div class="mm-col mm-col--info">'
      + '<figure class="mm-photo">'
      + '<span class="mm-photo__flag">A3 컬러 · 분당 ' + m.speed + '매</span>'
      + '<img src="' + m.img + '" width="' + m.imgW + '" height="' + m.imgH + '" alt="' + m.alt + '" loading="lazy" decoding="async">'
      + '<figcaption class="mm-photo__cap">제품 이미지에 옵션(피니셔 등)이 포함될 수 있습니다.</figcaption>'
      + '</figure>'
      + '<h4 class="mm-h4">제품 특징 <span>캐논 공식 사양 기준</span></h4>'
      + '<p class="mm-feature">' + m.feature + '</p>'
      + '<ul class="mm-chips">' + m.chips.map(function (c) { return '<li>' + c + '</li>'; }).join('') + '</ul>'
      + '<h4 class="mm-h4 mm-specs-h">주요 사양</h4>'
      + '<ul class="mm-specs">' + specsHtml + '</ul>'
      + '<details class="mm-more"><summary>전체 사양 보기</summary>'
      + '<div class="mm-more__scroll"><table><caption class="sr-only">' + m.name + ' 전체 사양</caption><tbody>' + fullHtml + '</tbody></table></div>'
      + '</details>'
      + '<div class="mm-fit"><p class="mm-fit__label">이런 사무실에 맞습니다</p>'
      + '<ul>' + m.fit.map(function (f) { return '<li>' + f + '</li>'; }).join('') + '</ul></div>'
      + '<div class="mm-switch"><p>다른 기종 보기</p><ul>' + switchHtml + '</ul></div>'
      + '</div>'
      + '<div class="mm-col mm-col--order">'
      + '<div class="mm-price">'
      + '<p class="mm-price__head">월 이용료 <em id="mmBasis"></em></p>'
      + '<p class="mm-price__main" id="mmPriceWrap"><span id="mmPriceText">' + priceText(PRICING[m.id][planById(mmPlan).id][mmTerm]) + '</span><span class="mm-price__unit">/ 월</span></p>'
      + '<p class="mm-price__sub" id="mmPriceSub"></p>'
      + '<span class="mm-price__inc" id="mmPriceInc"></span>'
      + '<dl class="mm-price__rows">'
      + '<div><dt class="k">기종 기준가 <span>3년·기본</span></dt><dd class="v" id="mmBase"></dd></div>'
      + '<div><dt class="k">요금제</dt><dd class="v" id="mmPlanTxt"></dd></div>'
      + '<div><dt class="k">약정</dt><dd class="v" id="mmTermTxt"></dd></div>'
      + '</dl>'
      + '<p class="mm-price__note">예상 기준 금액입니다. 설치 환경·월 출력량·세부 구성에 따라 <b>상담에서 최종 안내·확정</b>해 드립니다.</p>'
      + '</div>'
      + '<h4 class="mm-label" data-for="plan">요금제 <span>월 기본 제공 매수</span></h4>'
      + '<div class="mm-opts" role="group" aria-label="요금제 선택" data-opts="plan">' + planBtns + '</div>'
      + '<h4 class="mm-label" data-for="term">약정 기간 <span>약정 기간에 따라 월 금액이 달라집니다</span></h4>'
      + '<div class="mm-opts" role="group" aria-label="약정 기간 선택" data-opts="term">' + termBtns + '</div>'
      + '<div class="mm-include" role="note" aria-label="초과 사용 단가와 포함 항목">'
      + '<div class="mm-include__head">'
      + '<span class="mm-include__badge">초과 사용 단가</span>'
      + '<span class="mm-include__top" id="mmIncludeTop"></span>'
      + '</div>'
      + '<div class="mm-include__rates">'
      + '<div class="mm-include__rate"><span class="mm-include__k">흑백</span>'
      + '<span class="mm-include__v"><strong>' + num(ovrRate(m.id).bw) + '</strong>원<i>장당</i></span></div>'
      + '<div class="mm-include__rate mm-include__rate--c"><span class="mm-include__k">컬러</span>'
      + '<span class="mm-include__v"><strong>' + num(ovrRate(m.id).color) + '</strong>원<i>장당</i></span></div>'
      + '</div>'
      + '<p class="mm-include__free"><b>토너·소모품 무상 지원</b><span>(용지 제외 무상)</span> · 정기 점검·전 지역 A/S 포함</p>'
      + '</div>'
      + '<h4 class="mm-label" data-for="table">요금제 · 약정별 월 이용료 <span>부가세 별도</span></h4>'
      + '<table class="mm-table"><caption class="sr-only">요금제와 약정 기간에 따른 월 이용료</caption>'
      + '<thead><tr><th scope="col">요금제</th><th scope="col">3년</th><th scope="col">2년</th><th scope="col">1년</th></tr></thead>'
      + '<tbody>' + tableHtml + '</tbody></table>'
      + '<p class="mm-fine"><b>예상 기준 요금</b>입니다. 설치 환경·월 출력량·세부 구성에 따라 <b>상담에서 최종 안내·확정</b>해 드립니다. 표시 금액은 부가세 별도 기준입니다.</p>'
      + '</div></div>'
      + '<div class="mm-foot">'
      + '<button type="button" class="btn btn-primary mm-quote" data-mm-quote>이 조건으로 견적 문의</button>'
      + '<a class="btn btn-kakao" id="mmKakao" href="https://open.kakao.com/o/sTONqg1i" target="_blank" rel="noopener">'
      + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c-5 0-9 3.2-9 7.1 0 2.4 1.6 4.6 4 5.9l-.9 3.2c-.1.4.3.7.7.5l3.7-2.4c.5.1 1 .1 1.5.1 5 0 9-3.2 9-7.1S17 3 12 3Z" fill="currentColor"/></svg>'
      + '카카오톡 상담</a>'
      + '<a class="btn btn-ghost" href="tel:+821068229088">전화 상담</a>'
      + '</div>';
  }

  function updateModal() {
    if (!mm || !mmModel) return;
    var m = MODELS[mmModel];
    var plan = planById(mmPlan);
    var term = termById(mmTerm);
    var price = PRICING[m.id][plan.id][term.id];
    var q = isQuote(price);

    var wrap = document.getElementById('mmPriceWrap');
    var text = document.getElementById('mmPriceText');
    if (wrap && text) {
      text.textContent = q ? '맞춤 견적' : num(price) + '원';
      wrap.classList.toggle('is-quote', q);
    }
    var set = function (id, value) { var el = document.getElementById(id); if (el) el.textContent = value; };
    var basePrice = PRICING[m.id].basic[36];
    var planPrice36 = PRICING[m.id][plan.id][36];
    set('mmBasis', term.short + ' 약정 · ' + plan.name + ' 요금제 기준');
    set('mmPriceSub', q ? '선택하신 조건으로 상담에서 안내드립니다 · 부가세 별도'
                        : term.short + ' 약정 · ' + plan.name + ' 요금제 · 부가세 별도');
    set('mmPriceInc', '월 기본 흑백 ' + num(plan.pages[0]) + '매 · 컬러 ' + num(plan.pages[1]) + '매 포함');
    set('mmBase', priceText(basePrice));
    set('mmPlanTxt', plan.name + ' ' + deltaText(planPrice36 - basePrice));
    set('mmTermTxt', term.short + ' ' + deltaText(price - planPrice36));
    set('mmIncludeTop', '기본 흑백 ' + num(plan.pages[0]) + '매 · 컬러 ' + num(plan.pages[1]) + '매 초과분');

    Array.prototype.forEach.call(mmInner.querySelectorAll('[data-plan]'), function (btn) {
      var p = planById(btn.getAttribute('data-plan'));
      var extra = btn.querySelector('.mm-opt__extra');
      if (extra) extra.textContent = planExtra(m, p);
      btn.setAttribute('aria-pressed', String(p.id === plan.id));
    });
    Array.prototype.forEach.call(mmInner.querySelectorAll('[data-term]'), function (btn) {
      var t = termById(parseInt(btn.getAttribute('data-term'), 10));
      var extra = btn.querySelector('.mm-opt__extra');
      if (extra) extra.textContent = termExtra(m, t);
      btn.setAttribute('aria-pressed', String(t.id === term.id));
    });

    Array.prototype.forEach.call(mmInner.querySelectorAll('.mm-table td'), function (td) {
      var key = td.getAttribute('data-cell').split(':');
      td.textContent = priceText(PRICING[m.id][key[0]][key[1]]);
      td.classList.toggle('is-on', key[0] === plan.id && String(key[1]) === String(term.id));
    });
    Array.prototype.forEach.call(mmInner.querySelectorAll('.mm-table tbody tr'), function (tr) {
      tr.classList.toggle('is-on', tr.getAttribute('data-row') === plan.id);
    });
  }

  function openModal(id, trigger) {
    if (!mm || !MODELS[id]) return;
    mmModel = id;
    mmPlan = 'basic';
    mmTerm = 36;
    if (trigger) mmLastFocus = trigger;
    else if (!mmLastFocus) mmLastFocus = document.activeElement;

    renderModal(MODELS[id]);
    var sbw = window.innerWidth - document.documentElement.clientWidth;
    document.documentElement.style.setProperty('--mm-sbw', (sbw > 0 ? sbw : 0) + 'px');
    mm.hidden = false;
    document.body.classList.add('mm-lock');
    document.documentElement.classList.add('mm-lock');
    updateModal();
    window.requestAnimationFrame(function () { mm.classList.add('is-open'); });

    var dialogEl = mm.querySelector('.mm__dialog');
    if (dialogEl) dialogEl.focus({ preventScroll: true });
  }

  function closeModal() {
    if (!mm || mm.hidden) return;
    mm.classList.remove('is-open');
    document.body.classList.remove('mm-lock');
    document.documentElement.classList.remove('mm-lock');
    var finish = function () {
      mm.hidden = true;
      mmInner.innerHTML = '';
      mmModel = null;
      if (mmLastFocus && mmLastFocus.focus) mmLastFocus.focus({ preventScroll: true });
    };
    if (prefersReduced) finish();
    else window.setTimeout(finish, 200);
  }

  function conditionLineFor(modelId, planId, termId) {
    var m = MODELS[modelId];
    if (!m) return '';
    var plan = planById(planId);
    var term = termById(termId);
    var price = PRICING[m.id][plan.id][term.id];
    var ovr = ovrRate(m.id);
    return '요금 조건: 캐논 ' + m.name
      + ' · ' + plan.name + ' 요금제(흑백 ' + num(plan.pages[0]) + '매·컬러 ' + num(plan.pages[1]) + '매)'
      + ' · ' + term.label
      + ' · ' + (isQuote(price) ? '월 이용료 상담 안내(부가세 별도)' : '예상 월 ' + num(price) + '원(부가세 별도·상담에서 최종 확정)')
      + ' · 초과 흑백 ' + num(ovr.bw) + '원/장·컬러 ' + num(ovr.color) + '원/장';
  }

  function conditionLine() {
    return conditionLineFor(mmModel, mmPlan, mmTerm);
  }

  function showToast(message) {
    var el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.textContent = message;
    document.body.appendChild(el);
    window.requestAnimationFrame(function () { el.classList.add('is-in'); });
    window.setTimeout(function () {
      el.classList.remove('is-in');
      window.setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 300);
    }, 3600);
  }

  function applyConditionToQuote(modelId, planId, termId) {
    var m = MODELS[modelId];
    if (!m) return;
    var line = conditionLineFor(modelId, planId, termId);
    var msg = document.getElementById('fMessage');

    if (interest) {
      Array.prototype.forEach.call(interest.options, function (opt) {
        if (opt.value === m.select) interest.value = m.select;
      });
    }
    if (msg) {
      var lines = msg.value.split('\n').filter(function (l) {
        if (!l.trim()) return false;
        return l.indexOf('요금 조건:') !== 0;
      });
      lines.unshift(line);
      msg.value = lines.join('\n');
    }
    setHelp('선택하신 기종과 요금 조건이 문의 내용에 담겼습니다. 이름과 연락처만 적어 보내 주세요.', 'is-done');

    var target = document.getElementById('quote');
    if (target) target.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' });
    if (msg) {
      window.setTimeout(function () { msg.classList.add('is-flash'); }, 420);
      window.setTimeout(function () { msg.classList.remove('is-flash'); }, 2200);
    }
    setQuoteCondition(modelId, planId, termId);
  }

  function sendConditionToQuote() {
    if (!mmModel) return;
    var id = mmModel, plan = mmPlan, term = mmTerm;
    closeModal();
    applyConditionToQuote(id, plan, term);
  }

  function copyText(text, okMessage) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          showToast(okMessage);
        }, function () {
          showToast('복사하지 못했습니다. 채팅창에 기종과 조건만 적어 주셔도 됩니다.');
        });
        return;
      }
    } catch (err) { /* clipboard는 보안 환경에서만 동작합니다 */ }
    showToast('복사가 지원되지 않는 환경입니다. ' + text);
  }

  function copyCondition() {
    copyText(conditionLine(), '선택하신 요금 조건을 복사했습니다. 카카오톡 채팅창에 붙여넣으면 상담이 빨라집니다.');
  }

  if (mm) {
    document.addEventListener('click', function (e) {
      if (e.target === mm) { closeModal(); return; }

      var detail = e.target.closest('[data-detail]');
      if (detail) {
        e.preventDefault();
        openModal(detail.getAttribute('data-detail'), detail);
        return;
      }
      if (e.target.closest('[data-mm-close]')) { closeModal(); return; }
      if (e.target.closest('[data-mm-quote]')) { sendConditionToQuote(); return; }

      var planBtn = e.target.closest('[data-plan]');
      if (planBtn) { mmPlan = planBtn.getAttribute('data-plan'); updateModal(); return; }

      var termBtn = e.target.closest('[data-term]');
      if (termBtn) { mmTerm = parseInt(termBtn.getAttribute('data-term'), 10); updateModal(); return; }

      var switchBtn = e.target.closest('[data-switch]');
      if (switchBtn) { openModal(switchBtn.getAttribute('data-switch')); return; }

      if (e.target.closest('#mmKakao')) { copyCondition(); return; }
    });

    document.addEventListener('keydown', function (e) {
      if (mm.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); closeModal(); return; }
      if (e.key !== 'Tab') return;

      var focusables = mmInner.querySelectorAll('a[href], button, summary, [tabindex="0"]');
      var list = Array.prototype.filter.call(focusables, function (el) {
        return !el.disabled && el.offsetParent !== null;
      });
      if (!list.length) return;
      var first = list[0];
      var last = list[list.length - 1];
      var idx = Array.prototype.indexOf.call(list, document.activeElement);

      if (idx === -1) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    /* ?model=c5560i 로 들어오면 popup으로 바로 보여 줍니다 (예전 상세 페이지 링크 호환) */
    (function () {
      var matched = window.location.search.match(/[?&]model=([^&#]*)/);
      if (!matched) return;
      if (window.location.hash && window.location.hash !== '#top') return;
      var key = decodeURIComponent(matched[1]).toLowerCase();
      if (MODELS[key]) window.setTimeout(function () { openModal(key); }, 260);
    })();
  }

  /* =========================================================
     14차 — 요금 사다리 · 맞춤 계산기 · 견적 폼 조건 요약
     ========================================================= */

  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- B. 기종 카드 요금 사다리 (PRICING 단일 출처) ---------- */
  function renderPriceLadders() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-ladder]'), function (box) {
      var id = box.getAttribute('data-ladder');
      if (!PRICING[id]) return;
      box.innerHTML = PLANS.map(function (p) {
        return '<li class="price-ladder-row">'
          + '<span class="pl-name">' + p.name + '</span>'
          + '<span class="pl-pages">' + num(p.pages[0]) + '/' + num(p.pages[1]) + '매</span>'
          + '<span class="pl-price">' + priceText(PRICING[id][p.id][36]) + '</span>'
          + '</li>';
      }).join('') + '<li class="price-ladder-cap">흑백/컬러 기본 매수 · 3년 약정 · 부가세 별도</li>';
    });
  }

  /* ---------- E. 견적 폼 「선택한 조건」 요약 박스 ---------- */
  var quoteSel = { model: '', planId: '', termId: '', industry: '' };
  var summaryChips = document.getElementById('formSummaryChips');
  var summaryEmpty = document.getElementById('formSummaryEmpty');

  function setQuoteCondition(modelId, planId, termId) {
    quoteSel.model = modelId || '';
    quoteSel.planId = planId || '';
    quoteSel.termId = termId || '';
    renderFormSummary();
  }

  function renderFormSummary() {
    if (!summaryChips) return;
    var interestValue = interest ? interest.value : '';
    var modelName = (quoteSel.model && MODELS[quoteSel.model]) ? MODELS[quoteSel.model].name : interestValue;
    var plan = quoteSel.planId ? planById(quoteSel.planId) : null;
    var term = quoteSel.termId ? termById(quoteSel.termId) : null;
    var area = areaField ? areaField.value.trim() : '';
    var out = [];

    out.push('<li class="fs-chip' + (modelName ? '' : ' is-empty') + '"><span>기종</span><b>'
      + escHtml(modelName || '추천 받기') + '</b></li>');
    if (plan) {
      out.push('<li class="fs-chip"><span>요금제</span><b>' + plan.name + '</b><i>흑백 '
        + num(plan.pages[0]) + ' · 컬러 ' + num(plan.pages[1]) + '</i></li>');
    }
    if (term) out.push('<li class="fs-chip"><span>약정</span><b>' + term.label + '</b></li>');
    if (area) out.push('<li class="fs-chip"><span>지역</span><b>' + escHtml(area) + '</b></li>');
    if (quoteSel.industry) out.push('<li class="fs-chip"><span>업종</span><b>' + escHtml(quoteSel.industry) + '</b></li>');

    summaryChips.innerHTML = out.join('');
    if (summaryEmpty) summaryEmpty.hidden = !!(modelName || area || quoteSel.industry);
  }

  if (interest) {
    interest.addEventListener('change', function () {
      quoteSel.model = '';
      quoteSel.planId = '';
      quoteSel.termId = '';
      renderFormSummary();
    });
  }
  if (areaField) areaField.addEventListener('input', renderFormSummary);

  /* 지역 칩은 값을 프로그램으로 넣기 때문에 input 이벤트가 나지 않습니다. */
  Array.prototype.forEach.call(document.querySelectorAll('.area-chip'), function (chip) {
    chip.addEventListener('click', renderFormSummary);
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-fill]'), function (btn) {
    btn.addEventListener('click', function () {
      /* 다른 기종으로 바뀌었을 때만 팝업에서 고른 요금제·약정을 지웁니다. */
      var picked = interest ? interest.value : '';
      var tracked = (quoteSel.model && MODELS[quoteSel.model]) ? MODELS[quoteSel.model].select : '';
      if (picked !== tracked) {
        quoteSel.model = '';
        quoteSel.planId = '';
        quoteSel.termId = '';
      }
      renderFormSummary();
    });
  });

  /* 업종 카드 「이 업종으로 견적 문의」 → 문의 내용에 업종 기입 */
  Array.prototype.forEach.call(document.querySelectorAll('[data-industry]'), function (link) {
    link.addEventListener('click', function () {
      var name = link.getAttribute('data-industry');
      if (!name) return;
      quoteSel.industry = name;
      var msg = document.getElementById('fMessage');
      if (msg) {
        var kept = msg.value.split('\n').filter(function (l) { return l.indexOf('업종:') !== 0; });
        while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
        kept.push('업종: ' + name);
        msg.value = kept.join('\n');
      }
      renderFormSummary();
    });
  });

  /* ---------- A. #finder 3문항 맞춤 기종·예상 요금 계산기 ---------- */
  var finderForm = document.getElementById('finderForm');
  var finderResult = document.getElementById('finderResult');
  var finderPlanOverride = '';

  var F_VOLUME_NOTE = {
    unknown: '출력량을 모르시면 인원 × 200매로 잡아 기준을 세웁니다.',
    u1000: '월 1,000매 이하라면 기본 요금제(흑백 3,000매) 안에서 대부분 처리됩니다.',
    '1000-3000': '월 1,000~3,000매는 기본 요금제(흑백 3,000매) 기준으로 안내합니다.',
    '3000-5000': '월 3,000~5,000매는 인기 요금제(흑백 5,000매) 기준입니다.',
    '5000-7000': '월 5,000~7,000매는 비즈니스 요금제(흑백 7,000매) 기준입니다.',
    over7000: '월 7,000매를 넘으면 한 대로 버티기보다 두 대 구성을 함께 계산해 보시길 권합니다.'
  };
  var F_PEOPLE_NOTE = {
    solo: '한두 명이 쓰는 사무실이라 복사·출력·스캔을 한 대로 처리하는 구성이 맞습니다.',
    team: '여러 명이 한 대를 함께 쓰기 때문에 출력 속도와 첫 장 대기 시간이 짧은 쪽이 낫습니다.',
    scan: '스캔·파일화가 많은 편이라 원고를 200매까지 넣고 양면을 분당 270면으로 읽는 DX 시리즈에서 골랐습니다.'
  };

  function readFinderAnswers() {
    var a = { volume: 'unknown', color: 'rare', people: 'solo' };
    if (!finderForm) return a;
    ['volume', 'color', 'people'].forEach(function (name) {
      var el = finderForm.querySelector('input[name="' + name + '"]:checked');
      if (el) a[name] = el.value;
    });
    return a;
  }

  function finderRecommend(a) {
    var plan = 'basic';
    var model = 'c5560i';
    var alt = 'dx-c5750i';

    if (a.volume === 'u1000') {
      model = 'c5550i'; alt = 'c5560i';
    } else if (a.volume === '1000-3000') {
      model = (a.people === 'solo') ? 'c5550i' : 'c5560i';
      alt = 'dx-c5750i';
    } else if (a.volume === '3000-5000') {
      plan = 'popular'; model = 'c5560i'; alt = 'dx-c5760i';
    } else if (a.volume === '5000-7000') {
      plan = 'biz'; model = 'dx-c5760i'; alt = 'c5560i';
    } else if (a.volume === 'over7000') {
      plan = 'biz'; model = 'dx-c5760i'; alt = '';
    } else {
      model = (a.people === 'solo') ? 'c5550i' : 'c5560i';
      alt = (a.people === 'solo') ? 'c5560i' : 'c5550i';
    }

    if (a.people === 'scan') {
      model = (a.volume === '5000-7000' || a.volume === 'over7000') ? 'dx-c5760i' : 'dx-c5750i';
      alt = (model === 'dx-c5760i') ? 'dx-c5750i' : 'dx-c5760i';
    }

    var basePlan = plan;
    if (finderPlanOverride) plan = finderPlanOverride;
    return { model: model, alt: alt, plan: plan, basePlan: basePlan };
  }

  function renderFinder() {
    if (!finderResult) return;
    var a = readFinderAnswers();
    var rec = finderRecommend(a);
    var m = MODELS[rec.model];
    if (!m) return;
    var plan = planById(rec.plan);
    var term = termById(36);
    var price = PRICING[m.id][plan.id][36];
    var ovr = ovrRate(m.id);
    var adf = '', duplex = '';
    m.specs.forEach(function (row) {
      if (row[0].indexOf('원고 급지') === 0) adf = row[1];
      if (row[0] === '양면 스캔') duplex = row[1];
    });
    var adfM = adf.match(/(\d+)\s*매/);
    var scanM = duplex.match(/(\d+)\s*면/);
    var total = (typeof price === 'number') ? price * 36 : null;
    var why = F_VOLUME_NOTE[a.volume] + ' ' + F_PEOPLE_NOTE[a.people];

    var colorHtml = '';
    if (a.color === 'heavy') {
      var popPrice = PRICING[m.id].popular[36];
      if (rec.basePlan === 'basic') {
        colorHtml = '<p class="fr-color">컬러 출력이 많은 편입니다. 컬러 500매까지 담기는 인기 요금제(예상 월 '
          + priceText(popPrice) + ')도 함께 비교해 보세요. '
          + (finderPlanOverride === 'popular'
            ? '<button type="button" class="fr-link" data-finder-plan="">기본 요금제로 돌아가기</button>'
            : '<button type="button" class="fr-link" data-finder-plan="popular">인기 요금제로 보기</button>')
          + '</p>';
      } else {
        colorHtml = '<p class="fr-color">컬러 출력이 많은 편이라 컬러 '
          + num(plan.pages[1]) + '매까지 담기는 ' + plan.name + ' 요금제로 안내했습니다.</p>';
      }
    }

    var altHtml = '';
    if (rec.alt && MODELS[rec.alt]) {
      altHtml = '<span class="fr-alt-k">2순위</span>'
        + '<button type="button" class="fr-alt-btn" data-detail="' + rec.alt + '">' + MODELS[rec.alt].name + '</button>';
    } else if (a.volume === 'over7000') {
      altHtml = '<span class="fr-alt-k">함께 볼 것</span>'
        + '<span class="fr-alt-txt">두 대 구성 상담 — 한 대로는 버거운 출력량입니다</span>';
    }

    var priceCap = term.label + ' · ' + plan.name + ' 요금제 · 흑백 ' + num(plan.pages[0])
      + '매 · 컬러 ' + num(plan.pages[1]) + '매 포함 · 부가세 별도';

    finderResult.innerHTML =
      '<div class="fr">'
      + '<div class="fr-head">'
      + '<p class="fr-kicker">추천 조합<span>3년 약정 · 부가세 별도 · 예상 기준</span></p>'
      + '<p class="fr-why">' + why + '</p>'
      + '</div>'
      + '<div class="fr-body">'
      + '<figure class="fr-photo"><img src="' + m.img + '" width="' + m.imgW + '" height="' + m.imgH
      + '" alt="' + m.alt + '" loading="lazy" decoding="async"></figure>'
      + '<div class="fr-info">'
      + '<p class="fr-series">' + m.series + '</p>'
      + '<p class="fr-name">' + m.name + '</p>'
      + '<ul class="fr-specs"><li>분당 ' + m.speed + '매</li><li>원고 ' + (adfM ? adfM[1] + '매' : adf) + '</li>'
      + '<li>양면 스캔 ' + (scanM ? scanM[1] + '면/분' : duplex) + '</li></ul>'
      + '</div></div>'
      + '<div class="fr-price">'
      + '<p class="fr-price-main"><span class="fr-price-num">' + priceText(price) + '</span><span class="fr-price-unit">/ 월</span></p>'
      + '<p class="fr-price-cap">' + priceCap + '</p>'
      + (total ? '<p class="fr-total">3년 총액 <b>' + num(total) + '원</b><span>월 ' + num(price) + '원 × 36개월</span></p>' : '')
      + '</div>'
      + '<ul class="fr-facts">'
      + '<li>기본 매수 초과 시 <b>흑백 ' + num(ovr.bw) + '원</b> · <b>컬러 ' + num(ovr.color) + '원</b> / 장 (부가세 별도)</li>'
      + '<li>토너 · 소모품 · 정기 점검 · A/S 포함 (용지 제외)</li>'
      + '</ul>'
      + colorHtml
      + '<div class="fr-actions">'
      + '<button type="button" class="btn btn-primary" data-finder-quote="' + m.id + '|' + plan.id + '|36">이 조건으로 견적 문의</button>'
      + '<a class="btn btn-kakao" href="https://open.kakao.com/o/sTONqg1i" target="_blank" rel="noopener" data-finder-kakao="'
      + m.id + '|' + plan.id + '|36">카톡으로 조건 복사</a>'
      + '</div>'
      + '<p class="fr-note">예상 기준 금액입니다. 설치 환경과 실제 출력량에 따라 <b>상담에서 최종 확정</b>합니다.'
      + (a.volume === 'u1000' ? ' 출력이 적더라도 표시 금액은 기본 요금제(흑백 3,000매 포함) 기준입니다.' : '') + '</p>'
      + (altHtml ? '<p class="fr-alt">' + altHtml + '</p>' : '')
      + '</div>';
  }

  if (finderForm && finderResult) {
    finderForm.addEventListener('change', function (e) {
      if (e.target && e.target.name === 'volume') finderPlanOverride = '';
      renderFinder();
    });

    finderResult.addEventListener('click', function (e) {
      var quoteBtn = e.target.closest('[data-finder-quote]');
      if (quoteBtn) {
        var q = quoteBtn.getAttribute('data-finder-quote').split('|');
        applyConditionToQuote(q[0], q[1], parseInt(q[2], 10));
        return;
      }
      var kakao = e.target.closest('[data-finder-kakao]');
      if (kakao) {
        var k = kakao.getAttribute('data-finder-kakao').split('|');
        copyText(conditionLineFor(k[0], k[1], parseInt(k[2], 10)),
          '선택하신 요금 조건을 복사했습니다. 카카오톡 채팅창에 붙여넣으면 상담이 빨라집니다.');
        return;
      }
      var planBtn = e.target.closest('[data-finder-plan]');
      if (planBtn) {
        finderPlanOverride = planBtn.getAttribute('data-finder-plan') === 'popular' ? 'popular' : '';
        renderFinder();
      }
    });
  }

  /* 견적 폼의 「카톡으로 바로 보내기」 — 작성 중인 조건을 복사하고 오픈채팅으로 이동 */
  function formConditionText() {
    var name = form && form.elements.name ? form.elements.name.value.trim() : '';
    var phone = form && form.elements.phone ? form.elements.phone.value.trim() : '';
    var area = areaField ? areaField.value.trim() : '';
    var item = interest ? interest.value : '';
    var msg = document.getElementById('fMessage');
    var lines = ['[카피온 견적 문의]'];

    if (name) lines.push('이름 / 업체명: ' + name);
    if (phone) lines.push('연락처: ' + phone);
    if (area) lines.push('설치 지역: ' + area);
    if (item) lines.push('관심 항목: ' + item);
    if (quoteSel.industry) lines.push('업종: ' + quoteSel.industry);
    if (quoteSel.model) {
      lines.push(conditionLineFor(quoteSel.model, quoteSel.planId || 'basic', quoteSel.termId || 36));
    }
    if (msg) {
      var rest = msg.value.split('\n').filter(function (l) {
        return l.trim() && l.indexOf('요금 조건:') !== 0 && l.indexOf('업종:') !== 0;
      }).join('\n').trim();
      if (rest) { lines.push(''); lines.push(rest); }
    }
    return lines.join('\n');
  }

  var formKakao = document.getElementById('formKakao');
  if (formKakao) {
    formKakao.addEventListener('click', function () {
      copyText(formConditionText(), '조건을 복사했습니다. 열린 오픈채팅 창에 붙여넣어 보내 주세요.');
    });
  }

  /* ---------- G. 휴대폰 하단 바 — 견적 폼을 가리지 않게 ---------- */
  var mobileBar = document.getElementById('mobileBar');
  if (mobileBar) {
    var quoteFormWrap = document.querySelector('.quote-form-wrap');
    var barHide = function (hide) {
      document.documentElement.classList.toggle('bar-hide', !!hide);
    };
    if ('IntersectionObserver' in window && quoteFormWrap) {
      new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) { barHide(entry.isIntersecting); });
      }, { threshold: 0.05 }).observe(quoteFormWrap);
    }
  }

  /* ---------- 14차 초기 렌더 ---------- */
  renderPriceLadders();
  renderFormSummary();
  renderFinder();

  /* ---------- 연도 ---------- */
  var year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());
})();
