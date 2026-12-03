  const esc = PMShield.esc;
  let currentLang = 'ar';
  let currentUser = null;
  let storeCache = { employees: [], ratings: [] };
  let draftRatings = {};

  function loadStore() {
    return storeCache;
  }

  const i18n = {
    ar: {
      dir: 'rtl',
      toggleBtn: 'EN',
      title: 'بتـرومنت | تقييم الزملاء الشهري',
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
      noPeersTitle: 'لا يوجد زملاء آخرون للتقييم حالياً',
      noPeersDesc: 'تتم إضافة حسابات الموظفين من قبل الإدارة.',
      alreadyRated: '✅ لقد قمت بالتصويت لهذا الشهر بالفعل. لا يمكنك التصويت مرة أخرى إلا إذا قامت الإدارة بإعادة ضبط صوتك.',
      teamwork: 'العمل الجماعي (Teamwork)',
      hardworking: 'الاجتهاد في العمل (Hardworking)',
      g1: 'جيد',
      g2: 'جيد جداً',
      g3: 'ممتاز',
      done: 'تم التقييم ✓',
      submit: 'إرسال التقييم الشهري',
      incomplete: 'يرجى تقييم جميع الزملاء في كلا المعيارين قبل الإرسال.',
      submitted: '✅ تم تسجيل تصويتك لهذا الشهر بنجاح!'
    },
    en: {
      dir: 'ltr',
      toggleBtn: 'AR',
      title: 'Petromaint | Monthly Peer Rating',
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
      noPeersTitle: 'No other coworkers available to rate yet',
      noPeersDesc: 'Employee accounts are added by Management.',
      alreadyRated: '✅ You have already voted for this month. You cannot vote again unless Management resets your vote.',
      teamwork: 'Teamwork',
      hardworking: 'Hardworking',
      g1: 'Good (جيد)',
      g2: 'Very Good (جيد جداً)',
      g3: 'Excellent (ممتاز)',
      done: 'Rated ✓',
      submit: 'Submit Monthly Ratings',
      incomplete: 'Please rate all coworkers on both criteria before submitting.',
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
    storeCache = { employees: [], ratings: [] };
    draftRatings = {};
    document.getElementById('ratingView').style.display = 'none';
    document.getElementById('loginView').style.display = 'block';
    document.getElementById('logoutBtn').style.display = 'none';
    document.getElementById('statusMsg').textContent = '';
  }

  function hasVotedInMonth(store, raterId, monthIndex) {
    return store.ratings.some(r => r.raterId === raterId && r.monthIndex === monthIndex);
  }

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
    container.innerHTML = '';
    statusEl.textContent = '';

    const peers = store.employees.filter(emp => emp.id !== currentUser.id);

    if (peers.length === 0) {
      submitBtn.style.display = 'none';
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
      container.innerHTML = `
        <div class="empty-state" style="color:#15803D; border-color:#86EFAC; background:#F0FDF4;">
          <strong>${t.alreadyRated}</strong>
        </div>
      `;
      return;
    }

    submitBtn.style.display = 'block';
    const doneCount = peers.filter(e => draftRatings[e.id]?.teamwork && draftRatings[e.id]?.hardworking).length;
    // progress bar at the top of the list
    const prog = document.createElement('div');
    prog.className = 'progress';
    prog.innerHTML = `<span>${doneCount} / ${peers.length}</span><i><b style="width:${Math.round(100 * doneCount / peers.length)}%"></b></i>`;
    container.appendChild(prog);

    peers.forEach(emp => {
      const r = draftRatings[emp.id] || {};
      const isComplete = r.teamwork && r.hardworking;
      const name = currentLang === 'ar'
        ? (emp.nameAr || emp.nameEn)
        : (emp.nameEn || emp.nameAr);

      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML = `
        <div class="worker-header">
          <div class="worker-name">${esc(name)}</div>
          <span class="badge-done" style="display:${isComplete ? 'inline-block' : 'none'}">${t.done}</span>
        </div>

        <div class="criterion">
          <span class="criterion-label">${t.teamwork}</span>
          <div class="rating-group">
            ${[1, 2, 3].map(val => `
              <div class="rate-option ${r.teamwork === val ? 'selected' : ''}"
                   data-val="${val}"
                   onclick="setRating('${emp.id}', 'teamwork', ${val})">
                ${t['g' + val]}
              </div>
            `).join('')}
          </div>
        </div>

        <div class="criterion" style="margin-bottom:0;">
          <span class="criterion-label">${t.hardworking}</span>
          <div class="rating-group">
            ${[1, 2, 3].map(val => `
              <div class="rate-option ${r.hardworking === val ? 'selected' : ''}"
                   data-val="${val}"
                   onclick="setRating('${emp.id}', 'hardworking', ${val})">
                ${t['g' + val]}
              </div>
            `).join('')}
          </div>
        </div>
      `;
      container.appendChild(card);
    });
  }

  function setRating(empId, criterion, value) {
    if (!draftRatings[empId]) draftRatings[empId] = {};
    draftRatings[empId][criterion] = value;
    renderList();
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

    const peers = store.employees.filter(emp => emp.id !== currentUser.id);
    const allDone = peers.every(emp => draftRatings[emp.id]?.teamwork && draftRatings[emp.id]?.hardworking);
    const statusEl = document.getElementById('statusMsg');

    if (!allDone) {
      statusEl.style.color = '#C8102E';
      statusEl.textContent = t.incomplete;
      return;
    }

    // votes can't be changed afterwards, so ask first
    if (!confirm(currentLang === 'ar' ? 'هل تريد إرسال التقييم؟ لا يمكنك تعديله بعد الإرسال.' : 'Submit now? You cannot change your vote afterwards.')) return;

    const entries = peers.map(emp => ({
      targetEmployeeId: emp.id,
      teamwork: draftRatings[emp.id].teamwork,
      hardworking: draftRatings[emp.id].hardworking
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
