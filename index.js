  const esc = PMShield.esc;
  let currentLang = 'ar';
  let currentUser = null;
  let storeCache = { names: [], ratings: [] };
  let searchText = '';
  let draftRatings = {};

  function loadStore() {
    return storeCache;
  }

  const i18n = {
    ar: {
      dir: 'rtl',
      toggleBtn: 'EN',
      title: 'بتـرومنت | تقييم الأسماء الشهري',
      sub: 'PETROMAINT • بوابة الموظفين',
      logout: 'تسجيل خروج',
      loginHeading: 'تسجيل دخول الموظف',
      userLabel: 'اسم المستخدم',
      passLabel: 'كلمة المرور',
      loginBtn: 'دخول',
      badLogin: 'اسم المستخدم أو كلمة المرور غير صحيحة.',
      serviceError: 'تعذر الاتصال بالخدمة. تحقق من إعداد Firebase ثم حاول مرة أخرى.',
      welcome: 'مرحباً، ',
      monthSelectLabel: 'الشهر:',
      anon: '🔒 <strong>تنويه:</strong> يُسمح بالتصويت مرة واحدة فقط لكل شهر ما لم تقم الإدارة بإعادة ضبط تصويتك.',
      noPeersTitle: 'لا توجد أسماء للتقييم حالياً',
      noPeersDesc: 'تقوم الإدارة برفع قائمة الأسماء.',
      searchPh: 'ابحث عن اسم...',
      noMatch: 'لا توجد نتائج مطابقة.',
      nextBtn: 'التالي غير المُقيَّم',
      draftNote: 'يتم حفظ تقدمك تلقائياً على هذا الجهاز.',
      alreadyRated: '✅ لقد قمت بالتصويت لهذا الشهر بالفعل. لا يمكنك التصويت مرة أخرى إلا إذا قامت الإدارة بإعادة ضبط صوتك.',
      teamwork: 'العمل الجماعي (Teamwork)',
      hardworking: 'الاجتهاد في العمل (Hardworking)',
      g1: 'جيد',
      g2: 'جيد جداً',
      g3: 'ممتاز',
      done: 'تم التقييم ✓',
      submit: 'إرسال التقييم الشهري',
      incomplete: 'يرجى تقييم جميع الأسماء في كلا المعيارين قبل الإرسال.',
      submitted: '✅ تم تسجيل تصويتك لهذا الشهر بنجاح!'
    },
    en: {
      dir: 'ltr',
      toggleBtn: 'AR',
      title: 'Petromaint | Monthly Name Rating',
      sub: 'PETROMAINT • Employee Portal',
      logout: 'Logout',
      loginHeading: 'Employee Sign In',
      userLabel: 'Username',
      passLabel: 'Password',
      loginBtn: 'Sign In',
      badLogin: 'Invalid username or password.',
      serviceError: 'Unable to reach the service. Check the Firebase setup and try again.',
      welcome: 'Welcome, ',
      monthSelectLabel: 'Month:',
      anon: '🔒 <strong>Notice:</strong> You can only vote once per month unless Management resets your vote for that month.',
      noPeersTitle: 'There are no names to rate yet',
      noPeersDesc: 'Management uploads the list of names.',
      searchPh: 'Search for a name...',
      noMatch: 'No matching names.',
      nextBtn: 'Next unrated',
      draftNote: 'Your progress is saved on this device automatically.',
      alreadyRated: '✅ You have already voted for this month. You cannot vote again unless Management resets your vote.',
      teamwork: 'Teamwork',
      hardworking: 'Hardworking',
      g1: 'Good (جيد)',
      g2: 'Very Good (جيد جداً)',
      g3: 'Excellent (ممتاز)',
      done: 'Rated ✓',
      submit: 'Submit Monthly Ratings',
      incomplete: 'Please rate every name on both criteria before submitting.',
      submitted: '✅ Your monthly vote has been recorded!'
    }
  };

  // The shield handles the human check; Firebase verifies the account credentials.
  async function login() {
    const u = document.getElementById('loginUser').value.trim();
    const p = document.getElementById('loginPass').value;
    const r = await shield.attempt(async (remember, turnstileToken) =>
      FirebaseData.loginEmployee(u, p, remember, turnstileToken));
    if (!r.ok) return;
    storeCache = r.value;
    enter(r.value.profile);
  }

  // one way in for both a fresh login and a remembered device
  function enter(emp) {
    currentUser = emp;
    draftRatings = {};
    document.getElementById('loginUser').value = '';
    document.getElementById('loginPass').value = '';
    document.getElementById('loginView').style.display = 'none';
    document.getElementById('ratingView').style.display = 'block';
    document.getElementById('logoutBtn').style.display = 'inline-block';
    renderList();
  }

  async function logout() {
    try {
      await FirebaseData.logout();
    } catch (error) {
      document.getElementById('statusMsg').textContent = i18n[currentLang].serviceError;
      return;
    }
    currentUser = null;
    storeCache = { names: [], ratings: [] };
    draftRatings = {};
    searchText = '';
    document.getElementById('ratingView').style.display = 'none';
    document.getElementById('loginView').style.display = 'block';
    document.getElementById('logoutBtn').style.display = 'none';
    document.getElementById('statusMsg').textContent = '';
  }

  function hasVotedInMonth(store, raterId, monthIndex) {
    return store.ratings.some(r => r.raterId === raterId && r.monthIndex === monthIndex);
  }

  // drafts are kept per worker and month, so a long list survives a refresh
  function draftKey(monthIndex) {
    return 'pm-draft-' + currentUser.id + '-' + monthIndex;
  }
  function saveDraft() {
    try {
      const m = parseInt(document.getElementById('monthSelect').value, 10);
      localStorage.setItem(draftKey(m), JSON.stringify(draftRatings));
    } catch (e) { /* storage can be off, the vote still works */ }
  }
  function loadDraft(monthIndex) {
    try {
      return JSON.parse(localStorage.getItem(draftKey(monthIndex))) || {};
    } catch (e) { return {}; }
  }
  function clearDraft(monthIndex) {
    try { localStorage.removeItem(draftKey(monthIndex)); } catch (e) { /* ignore */ }
  }

  function isDone(id) {
    return !!(draftRatings[id]?.teamwork && draftRatings[id]?.hardworking);
  }

  function nameOf(n) {
    return currentLang === 'ar' ? (n.nameAr || n.nameEn) : (n.nameEn || n.nameAr);
  }

  function optionsHtml(id, criterion, current, t) {
    return [1, 2, 3].map(val => `
      <div class="rate-option ${current === val ? 'selected' : ''}" data-val="${val}"
           onclick="setRating('${id}', '${criterion}', ${val})">${t['g' + val]}</div>`).join('');
  }

  function cardHtml(n, t) {
    const r = draftRatings[n.id] || {};
    return `
      <div class="worker-header">
        <div class="worker-name">${esc(nameOf(n))}</div>
        <span class="badge-done" style="display:${isDone(n.id) ? 'inline-block' : 'none'}">${t.done}</span>
      </div>
      <div class="criterion">
        <span class="criterion-label">${t.teamwork}</span>
        <div class="rating-group">${optionsHtml(n.id, 'teamwork', r.teamwork, t)}</div>
      </div>
      <div class="criterion" style="margin-bottom:0;">
        <span class="criterion-label">${t.hardworking}</span>
        <div class="rating-group">${optionsHtml(n.id, 'hardworking', r.hardworking, t)}</div>
      </div>`;
  }

  // full redraw: used when the month, language or search changes
  function renderList() {
    if (!currentUser) return;
    const store = loadStore();
    const t = i18n[currentLang];
    const myName = currentLang === 'ar'
      ? (currentUser.nameAr || currentUser.nameEn)
      : (currentUser.nameEn || currentUser.nameAr);
    document.getElementById('welcomeText').textContent = t.welcome + myName;

    const monthIndex = parseInt(document.getElementById('monthSelect').value, 10);
    const container = document.getElementById('coworkersList');
    const submitBtn = document.getElementById('submitAllBtn');
    const statusEl = document.getElementById('statusMsg');
    const tools = document.getElementById('listTools');
    container.innerHTML = '';
    statusEl.textContent = '';

    const list = store.names;

    if (list.length === 0) {
      submitBtn.style.display = 'none';
      tools.style.display = 'none';
      container.innerHTML = `
        <div class="empty-state">
          <div style="font-weight:700; font-size:1.05rem; color:#0F172A;">${t.noPeersTitle}</div>
          <div style="margin-top:6px;">${t.noPeersDesc}</div>
        </div>
      `;
      return;
    }

    if (hasVotedInMonth(store, currentUser.id, monthIndex)) {
      submitBtn.style.display = 'none';
      tools.style.display = 'none';
      container.innerHTML = `
        <div class="empty-state" style="color:#15803D; border-color:#86EFAC; background:#F0FDF4;">
          <strong>${t.alreadyRated}</strong>
        </div>
      `;
      return;
    }

    // pick the saved draft up again the first time this month is drawn
    if (draftRatings.__month !== monthIndex) {
      draftRatings = Object.assign(loadDraft(monthIndex), { __month: monthIndex });
    }

    submitBtn.style.display = 'block';
    tools.style.display = 'flex';
    document.getElementById('nameSearch').placeholder = t.searchPh;
    document.getElementById('nextBtn').textContent = t.nextBtn;
    document.getElementById('draftNote').textContent = t.draftNote;

    const prog = document.createElement('div');
    prog.className = 'progress';
    prog.id = 'progressBar';
    container.appendChild(prog);
    updateProgress();

    const q = searchText.trim().toLowerCase();
    const shown = q ? list.filter(n => (n.nameAr + ' ' + n.nameEn).toLowerCase().includes(q)) : list;
    if (shown.length === 0) {
      const none = document.createElement('div');
      none.className = 'empty-state';
      none.textContent = t.noMatch;
      container.appendChild(none);
      return;
    }
    // a big list is drawn in one go with a fragment, much lighter than appending one by one
    const frag = document.createDocumentFragment();
    shown.forEach(n => {
      const card = document.createElement('div');
      card.className = 'card';
      card.id = 'card-' + n.id;
      card.innerHTML = cardHtml(n, t);
      frag.appendChild(card);
    });
    container.appendChild(frag);
  }

  function updateProgress() {
    const bar = document.getElementById('progressBar');
    if (!bar) return;
    const total = loadStore().names.length;
    const done = loadStore().names.filter(n => isDone(n.id)).length;
    bar.innerHTML = `<span>${done} / ${total}</span><i><b style="width:${Math.round(100 * done / total)}%"></b></i>`;
  }

  // a click only redraws its own card, so scrolling never jumps on a long list
  function setRating(id, criterion, value) {
    if (!draftRatings[id]) draftRatings[id] = {};
    draftRatings[id][criterion] = value;
    saveDraft();
    const n = loadStore().names.find(x => x.id === id);
    const card = document.getElementById('card-' + id);
    if (n && card) card.innerHTML = cardHtml(n, i18n[currentLang]);
    updateProgress();
  }

  function onSearch(value) {
    searchText = value;
    renderList();
  }

  // scroll to the first name that still has no rating
  function goToNext() {
    const next = loadStore().names.find(n => !isDone(n.id));
    if (!next) return;
    if (searchText) {
      searchText = '';
      document.getElementById('nameSearch').value = '';
      renderList();
    }
    const card = document.getElementById('card-' + next.id);
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function submitRatings() {
    if (!currentUser) return;
    const store = loadStore();
    const t = i18n[currentLang];
    const monthIndex = parseInt(document.getElementById('monthSelect').value, 10);

    // one vote per person per month, no stuffing the ballot
    if (hasVotedInMonth(store, currentUser.id, monthIndex)) {
      renderList();
      return;
    }

    const list = store.names;
    const allDone = list.length > 0 && list.every(n => isDone(n.id));
    const statusEl = document.getElementById('statusMsg');

    if (!allDone) {
      statusEl.style.color = '#C8102E';
      statusEl.textContent = t.incomplete;
      goToNext();
      return;
    }

    // votes can't be changed afterwards, so ask first
    if (!confirm(currentLang === 'ar' ? 'هل تريد إرسال التقييم؟ لا يمكنك تعديله بعد الإرسال.' : 'Submit now? You cannot change your vote afterwards.')) return;

    const entries = list.map(n => ({
      targetId: n.id,
      teamwork: draftRatings[n.id].teamwork,
      hardworking: draftRatings[n.id].hardworking
    }));
    try {
      await FirebaseData.call('submitRatings', { monthIndex, entries });
      storeCache = await FirebaseData.call('getEmployeeSnapshot');
    } catch (error) {
      renderList();
      statusEl.style.color = '#C8102E';
      statusEl.textContent = error.code === 'functions/already-exists'
        ? t.alreadyRated
        : i18n[currentLang].serviceError;
      return;
    }
    clearDraft(monthIndex);
    draftRatings = {};
    renderList();
    document.getElementById('statusMsg').style.color = '#15803D';
    document.getElementById('statusMsg').textContent = t.submitted;
  }

  function toggleLanguage() {
    currentLang = currentLang === 'ar' ? 'en' : 'ar';
    const t = i18n[currentLang];
    document.documentElement.lang = currentLang;
    document.documentElement.dir = t.dir;
    document.getElementById('langToggle').textContent = t.toggleBtn;
    document.getElementById('langToggle').setAttribute('aria-label',
      currentLang === 'ar' ? 'Switch language to English' : 'تغيير اللغة إلى العربية');
    document.getElementById('appTitle').textContent = t.title;
    document.getElementById('subTitle').textContent = t.sub;
    document.getElementById('logoutBtn').textContent = t.logout;
    document.getElementById('loginHeading').textContent = t.loginHeading;
    document.getElementById('userLabel').textContent = t.userLabel;
    document.getElementById('passLabel').textContent = t.passLabel;
    document.getElementById('loginBtn').textContent = t.loginBtn;
    document.getElementById('monthSelectLabel').textContent = t.monthSelectLabel;
    document.getElementById('anonNotice').innerHTML = t.anon;
    document.getElementById('submitAllBtn').textContent = t.submit;
    if (currentUser) renderList();
  }
  const shield = PMShield.mount({ box: '#loginView', btn: '#loginBtn', fields: ['#loginUser', '#loginPass'], err: '#loginError' });
  (async function restore() {
    try {
      const snapshot = await FirebaseData.restore('employee');
      if (snapshot) {
        storeCache = snapshot;
        enter(snapshot.profile);
      }
    } catch (error) {
      document.getElementById('loginError').textContent = i18n[currentLang].serviceError;
    }
  })();
