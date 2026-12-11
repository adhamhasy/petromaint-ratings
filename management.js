  const esc = PMShield.esc;
  // Chart.js comes from a CDN, so skip the styling if it didn't load
  if (window.Chart) {
    Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
    Chart.defaults.plugins.legend.position = 'bottom';
    Chart.defaults.elements.bar.borderRadius = 6;
  }
  let lang = 'ar';
  let isManagementLoggedIn = false;
  let yearBarChart, yearTrendChart;
  let monthlyChartInstances = [];
  let storeCache = { employees: [], names: [], ratings: [] };

  function loadStore() {
    return storeCache;
  }

  function getEmpName(emp) {
    if (!emp) return '-';
    return lang === 'ar' ? (emp.nameAr || emp.nameEn) : (emp.nameEn || emp.nameAr);
  }

  function choiceLabel(val) {
    if (val === 3) return lang === 'ar' ? 'ممتاز (3)' : 'Excellent (3)';
    if (val === 2) return lang === 'ar' ? 'جيد جداً (2)' : 'Very Good (2)';
    if (val === 1) return lang === 'ar' ? 'جيد (1)' : 'Good (1)';
    return '-';
  }

  async function managementLogin() {
    const u = document.getElementById('managementUserInput').value.trim();
    const p = document.getElementById('managementPassInput').value;
    const r = await managementShield.attempt(async remember =>
      FirebaseData.loginManagement(u, p, remember));
    if (!r.ok) return;
    storeCache = r.value;
    managementEnter();
  }

  // same path for a fresh login and for a remembered device on page load
  function managementEnter() {
    isManagementLoggedIn = true;
    document.body.classList.add('management-in');
    document.getElementById('managementUserInput').value = '';
    document.getElementById('managementPassInput').value = '';
    document.getElementById('managementLoginView').style.display = 'none';
    document.getElementById('managementDashboardView').style.display = 'block';
    document.getElementById('exportBtn').style.display = 'inline-block';
    document.getElementById('clearAllBtn').style.display = 'inline-block';
    document.getElementById('managementLogoutBtn').style.display = 'inline-block';
    showManagerInfo();
    renderDashboard();
  }

  async function managementLogout() {
    try {
      await FirebaseData.logout();
    } catch (error) {
      document.getElementById('managementLoginError').textContent = lang === 'ar'
        ? 'تعذر تسجيل الخروج من الخدمة. حاول مرة أخرى.'
        : 'Could not sign out. Please try again.';
      return;
    }
    document.body.classList.remove('management-in');
    isManagementLoggedIn = false;
    document.getElementById('managementDashboardView').style.display = 'none';
    document.getElementById('managementLoginView').style.display = 'block';
    document.getElementById('exportBtn').style.display = 'none';
    document.getElementById('clearAllBtn').style.display = 'none';
    document.getElementById('managementLogoutBtn').style.display = 'none';
  }

  async function addEmployee() {
    const nameAr = document.getElementById('empNameAr').value.trim();
    const nameEn = document.getElementById('empNameEn').value.trim();
    const username = document.getElementById('empUsername').value.trim();
    const password = document.getElementById('empPassword').value;
    const errEl = document.getElementById('addEmpError');

    if ((!nameAr && !nameEn) || !username || !password) {
      errEl.textContent = lang === 'ar'
        ? 'يرجى إدخال الاسم واسم المستخدم وكلمة المرور.'
        : 'Enter the name, username, and worker password.';
      return;
    }

    errEl.textContent = '';
    try {
      await FirebaseData.call('createEmployee', {
        nameAr: nameAr || nameEn,
        nameEn: nameEn || nameAr,
        username,
        password
      });
      storeCache = await FirebaseData.call('getManagementSnapshot');
    } catch (error) {
      errEl.textContent = error.code === 'app/invalid-argument'
        ? (lang === 'ar' ? 'بيانات غير صالحة: ' + error.message : 'Invalid details: ' + error.message)
        : (lang === 'ar' ? 'تعذر حفظ العامل. تحقق من البيانات والاتصال.' : 'Could not save the worker. Check the details and connection.');
      return;
    }

    document.getElementById('empNameAr').value = '';
    document.getElementById('empNameEn').value = '';
    document.getElementById('empUsername').value = '';
    document.getElementById('empPassword').value = '';
    renderDashboard();
  }

  async function addRatedName() {
    const nameAr = document.getElementById('ratedNameAr').value.trim();
    const nameEn = document.getElementById('ratedNameEn').value.trim();
    const errorEl = document.getElementById('addRatedNameError');
    errorEl.textContent = '';
    try {
      await FirebaseData.call('addName', { nameAr, nameEn });
      storeCache = await FirebaseData.call('getManagementSnapshot');
    } catch (error) {
      errorEl.textContent = error.code === 'app/already-exists'
        ? (lang === 'ar' ? 'هذا الاسم موجود بالفعل.' : 'This rated name already exists.')
        : error.code === 'app/invalid-argument'
          ? (lang === 'ar' ? 'بيانات غير صالحة: ' + error.message : 'Invalid details: ' + error.message)
          : (lang === 'ar' ? 'تعذرت إضافة الاسم. حاول مرة أخرى.' : 'Could not add the name. Please try again.');
      return;
    }
    document.getElementById('ratedNameAr').value = '';
    document.getElementById('ratedNameEn').value = '';
    renderDashboard();
  }

  // Parse the uploaded list locally; database rules authorize the write.
  async function uploadNames() {
    const fileInput = document.getElementById('namesFile');
    const msg = document.getElementById('namesMsg');
    const say = (ar, en, ok) => { msg.style.color = ok ? '#15803D' : ''; msg.textContent = lang === 'ar' ? ar : en; };
    const file = fileInput.files[0];
    if (!file) return say('اختر ملف txt أولاً.', 'Choose a txt file first.');
    if (file.size > 2 * 1024 * 1024) return say('الملف كبير جداً.', 'The file is too big.');
    const lines = (await file.text()).split(/\r?\n/);
    const clearVotes = document.getElementById('namesClearVotes').checked;
    if (!window.confirm(lang === 'ar'
      ? 'سيتم استبدال قائمة الأسماء الحالية بهذا الملف. هل تريد المتابعة؟'
      : 'This replaces the current list of names with this file. Continue?')) return;
    try {
      const result = await FirebaseData.call('setNames', { lines, clearVotes });
      storeCache = await FirebaseData.call('getManagementSnapshot');
      fileInput.value = '';
      say(`تم حفظ ${result.count} اسم.`, `Saved ${result.count} names.`, true);
    } catch (error) {
      return say(error.code === 'app/invalid-argument'
        ? 'الملف غير صالح: ' + error.message
        : 'تعذر رفع الأسماء. حاول مرة أخرى.',
        error.code === 'app/invalid-argument'
        ? 'Invalid file: ' + error.message
        : 'Could not upload the names. Please try again.');
    }
    renderDashboard();
  }

  async function deleteEmployee(empId) {
    try {
      await FirebaseData.call('deleteEmployee', { employeeId: empId });
      storeCache = await FirebaseData.call('getManagementSnapshot');
    } catch (error) {
      window.alert(lang === 'ar' ? 'تعذر حذف الموظف. حاول مرة أخرى.' : 'Could not delete the employee. Please try again.');
      return;
    }
    renderDashboard();
  }

  async function resetEmployeeMonthVote() {
    const raterId = document.getElementById('resetVoterSelect').value;
    const monthIndex = parseInt(document.getElementById('resetMonthSelect').value, 10);
    if (!raterId) return;

    try {
      await FirebaseData.call('resetVote', { raterId, monthIndex });
      storeCache = await FirebaseData.call('getManagementSnapshot');
    } catch (error) {
      window.alert(lang === 'ar' ? 'تعذر إعادة ضبط التصويت. حاول مرة أخرى.' : 'Could not reset the vote. Please try again.');
      return;
    }
    renderDashboard();
  }

  function computeEmployeeStats(empId, ratings) {
    const empRatings = ratings.filter(r => r.targetId === empId);
    const count = empRatings.length;

    if (count === 0) {
      return {
        count: 0,
        teamwork: null,
        hardworking: null,
        overall: null,
        monthly: Array(12).fill(null)
      };
    }

    const teamSum = empRatings.reduce((acc, r) => acc + r.teamwork, 0);
    const hardSum = empRatings.reduce((acc, r) => acc + r.hardworking, 0);
    const teamwork = Number((teamSum / count).toFixed(2));
    const hardworking = Number((hardSum / count).toFixed(2));
    const overall = Number(((teamwork + hardworking) / 2).toFixed(2));

    const monthly = Array.from({ length: 12 }, (_, mIdx) => {
      const mList = empRatings.filter(r => r.monthIndex === mIdx);
      if (mList.length === 0) return null;
      const mAvg = mList.reduce((acc, r) => acc + ((r.teamwork + r.hardworking) / 2), 0) / mList.length;
      return Number(mAvg.toFixed(2));
    });

    return { count, teamwork, hardworking, overall, monthly };
  }

  function getGradeLabel(avg) {
    if (avg === null || avg === undefined) {
      return { text: lang === 'ar' ? 'لا يوجد تقييم' : 'No Ratings', cls: 'pill-none' };
    }
    if (avg >= 2.6) return { text: lang === 'ar' ? 'ممتاز' : 'Excellent', cls: 'pill-3' };
    if (avg >= 1.8) return { text: lang === 'ar' ? 'جيد جداً' : 'Very Good', cls: 'pill-2' };
    return { text: lang === 'ar' ? 'جيد' : 'Good', cls: 'pill-1' };
  }

  function populateSelects(employees, names) {
    const filterSelect = document.getElementById('employeeFilter');
    const prevFilter = filterSelect.value || 'ALL';
    filterSelect.innerHTML = `<option value="ALL">${lang === 'ar' ? 'كل الأسماء' : 'All Names'}</option>`;

    const resetSelect = document.getElementById('resetVoterSelect');
    const prevReset = resetSelect.value || '';
    resetSelect.innerHTML = '';

    // with a long list, build the options as one string instead of thousands of DOM calls
    filterSelect.insertAdjacentHTML('beforeend', names.map(n =>
      `<option value="${esc(n.id)}">${esc(getEmpName(n))}</option>`).join(''));
    resetSelect.innerHTML = employees.map(emp =>
      `<option value="${esc(emp.id)}">${esc(getEmpName(emp))}</option>`).join('');

    filterSelect.value = names.some(e => e.id === prevFilter) ? prevFilter : 'ALL';
    if (employees.some(e => e.id === prevReset)) resetSelect.value = prevReset;
  }

  // redraws everything: tiles, tables and charts
  function renderDashboard() {
    if (!isManagementLoggedIn) return;
    const store = loadStore();
    populateSelects(store.employees, store.names);
    renderStats(store);

    const selectedId = document.getElementById('employeeFilter').value;
    const filtered = selectedId === 'ALL'
      ? store.names
      : store.names.filter(e => e.id === selectedId);

    const rowsWithStats = filtered.map(emp => ({
      emp,
      stats: computeEmployeeStats(emp.id, store.ratings)
    }));

    // the names table: the numbers for every name in the txt
    const tbody = document.getElementById('managementTableBody');
    tbody.innerHTML = rowsWithStats.map(({ emp, stats }) => {
      const grade = getGradeLabel(stats.overall);
      return `
        <tr>
          <td><strong>${esc(getEmpName(emp))}</strong></td>
          <td>${stats.count}</td>
          <td>${stats.teamwork !== null ? stats.teamwork.toFixed(2) + ' / 3' : '-'}</td>
          <td>${stats.hardworking !== null ? stats.hardworking.toFixed(2) + ' / 3' : '-'}</td>
          <td><strong>${stats.overall !== null ? stats.overall.toFixed(2) + ' / 3' : '-'}</strong></td>
          <td><span class="pill ${grade.cls}">${grade.text}</span></td>
        </tr>
      `;
    }).join('');

    // the worker accounts (login only, nobody rates them anymore)
    document.getElementById('accountsTableBody').innerHTML = store.employees.map(emp => `
        <tr>
          <td><strong>${esc(getEmpName(emp))}</strong></td>
          <td><code>${esc(emp.username)}</code></td>
          <td><button class="btn-sm-del" onclick="deleteEmployee('${esc(emp.id)}')">${lang === 'ar' ? 'حذف' : 'Delete'}</button></td>
        </tr>
      `).join('');
    document.getElementById('namesCount').textContent = lang === 'ar'
      ? `الأسماء الحالية: ${store.names.length}`
      : `Names in the list: ${store.names.length}`;

    // the "who rated who" log
    const months = lang === 'ar'
      ? ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر']
      : ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

    const choicesBody = document.getElementById('choicesTableBody');
    choicesBody.innerHTML = '';

    const visibleChoices = selectedId === 'ALL'
      ? store.ratings
      : store.ratings.filter(r => r.targetId === selectedId || r.raterId === selectedId);

    const LOG_LIMIT = 500;
    visibleChoices.slice(0, LOG_LIMIT).forEach(r => {
      const rater = store.employees.find(e => e.id === r.raterId);
      const target = store.names.find(e => e.id === r.targetId);
      choicesBody.innerHTML += `
        <tr>
          <td>${months[r.monthIndex] || '-'}</td>
          <td><strong>${esc(getEmpName(rater))}</strong></td>
          <td>${esc(getEmpName(target))}</td>
          <td>${choiceLabel(r.teamwork)}</td>
          <td>${choiceLabel(r.hardworking)}</td>
        </tr>
      `;
    });

    // yearly charts
    if (yearBarChart) yearBarChart.destroy();
    if (yearTrendChart) yearTrendChart.destroy();

    // charts get unreadable past a few dozen names, so they show the first 30 (use the filter or the table for the rest)
    const chartRows = rowsWithStats.slice(0, 30);
    const labels = chartRows.map(({ emp }) => getEmpName(emp));

    yearBarChart = new Chart(document.getElementById('yearBarChart'), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: lang === 'ar' ? 'العمل الجماعي' : 'Teamwork', data: chartRows.map(x => x.stats.teamwork || 0), backgroundColor: '#2f65a1' },
          { label: lang === 'ar' ? 'الاجتهاد' : 'Hardworking', data: chartRows.map(x => x.stats.hardworking || 0), backgroundColor: '#cc1f25' }
        ]
      },
      options: { scales: { y: { min: 0, max: 3 } } }
    });

    const palette = ['#2f65a1', '#cc1f25', '#d9b800', '#16a34a', '#7c3aed', '#030f21'];
    yearTrendChart = new Chart(document.getElementById('yearTrendChart'), {
      type: 'line',
      data: {
        labels: months,
        datasets: chartRows.map(({ emp, stats }, idx) => ({
          label: getEmpName(emp),
          data: stats.monthly,
          borderColor: palette[idx % palette.length],
          spanGaps: true,
          tension: 0.3
        }))
      },
      options: { scales: { y: { min: 1, max: 3 } } }
    });

    // and one small chart for every month
    monthlyChartInstances.forEach(c => c.destroy());
    monthlyChartInstances = [];
    const monthGrid = document.getElementById('monthlyChartsGrid');
    monthGrid.innerHTML = '';

    months.forEach((mLabel, mIdx) => {
      const box = document.createElement('div');
      box.className = 'month-chart-card';
      const canvasId = `monthCanvas_${mIdx}`;
      box.innerHTML = `<h3>${mLabel}</h3><canvas id="${canvasId}"></canvas>`;
      monthGrid.appendChild(box);

      const mScores = chartRows.map(({ emp }) => {
        const list = store.ratings.filter(r => r.targetId === emp.id && r.monthIndex === mIdx);
        if (list.length === 0) return 0;
        const avg = list.reduce((acc, item) => acc + ((item.teamwork + item.hardworking) / 2), 0) / list.length;
        return Number(avg.toFixed(2));
      });

      const chart = new Chart(document.getElementById(canvasId), {
        type: 'bar',
        data: {
          labels,
          datasets: [{
            label: mLabel,
            data: mScores,
            backgroundColor: palette[mIdx % palette.length]
          }]
        },
        options: {
          plugins: { legend: { display: false } },
          scales: { y: { min: 0, max: 3 } }
        }
      });
      monthlyChartInstances.push(chart);
    });
  }

  // the four tiles at the top. "This month" follows the device clock
  function renderStats(store) {
    const m = new Date().getMonth(), n = store.employees.length, r = store.ratings;
    const voters = new Set(r.filter(x => x.monthIndex === m).map(x => x.raterId)).size;
    const avg = r.length ? (r.reduce((a, x) => a + (x.teamwork + x.hardworking) / 2, 0) / r.length).toFixed(2) : '-';
    const L = lang === 'ar' ? ['الموظفون', 'إجمالي التقييمات', 'المتوسط العام (من 3)', 'صوّتوا هذا الشهر'] : ['Employees', 'Total ratings', 'Overall average (of 3)', 'Voted this month'];
    document.getElementById('statsRow').innerHTML = [n, r.length, avg, voters + ' / ' + n].map((v, i) => `<div class="stat"><b>${v}</b><span>${L[i]}</span></div>`).join('');
  }

  // Update the signed-in Management Auth account.
  async function changeManagementPassword() {
    const msg = document.getElementById('pwMsg');
    const user = document.getElementById('pwUser').value.trim();
    const o = document.getElementById('pwOld').value, n = document.getElementById('pwNew').value, n2 = document.getElementById('pwNew2').value;
    const say = (ar, en, ok) => { msg.style.color = ok ? '#15803D' : ''; msg.textContent = lang === 'ar' ? ar : en; };
    if (!o) return say('أدخل كلمة المرور الحالية.', 'Enter the current password.');
    if (n && n.length < 12) return say('كلمة المرور الجديدة قصيرة (12 حرفاً على الأقل).', 'New password is too short (12+ characters).');
    if (n !== n2) return say('تأكيد كلمة المرور غير مطابق.', 'Passwords do not match.');
    if (!n && !user) return say('اكتب اسم مستخدم جديداً أو كلمة مرور جديدة.', 'Enter a new username or a new password.');
    try {
      const result = await FirebaseData.call('changeManagerCredentials', { currentPassword: o, username: user, newPassword: n });
      storeCache.manager = { username: result.username, mustChange: false };
    } catch (error) {
      return say(
        error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential'
          ? 'كلمة المرور الحالية غير صحيحة.'
          : error.code === 'auth/email-already-in-use'
            ? 'اسم المستخدم مستخدم بالفعل.'
          : error.code === 'app/invalid-argument'
            ? 'بيانات غير صالحة: ' + error.message
            : 'تعذر حفظ البيانات. حاول مرة أخرى.',
        error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential'
          ? 'Current password is incorrect.'
          : error.code === 'auth/email-already-in-use'
            ? 'That username is already in use.'
          : error.code === 'app/invalid-argument'
            ? 'Invalid details: ' + error.message
            : 'Could not save. Please try again.'
      );
    }
    ['pwOld', 'pwNew', 'pwNew2'].forEach(id => { document.getElementById(id).value = ''; });
    showManagerInfo();
    say('تم حفظ بيانات الإدارة.', 'Manager details saved.', true);
  }

  // shows the current username, and a warning while the default he / he is still in use
  function showManagerInfo() {
    const mgr = loadStore().manager;
    if (!mgr) return;
    document.getElementById('pwUser').placeholder = (lang === 'ar' ? 'اسم المستخدم الحالي: ' : 'Current username: ') + mgr.username;
    const warn = document.getElementById('pwWarn');
    warn.style.display = mgr.mustChange ? 'block' : 'none';
    warn.textContent = lang === 'ar'
      ? '⚠️ ما زلت تستخدم بيانات الدخول الافتراضية. غيّرها الآن.'
      : '⚠️ You are still using the default login. Change it now.';
  }

  // BOM at the start so Excel reads the Arabic properly.
  // A leading = + - or @ gets a quote in front so Excel never runs a name as a formula
  function exportCsv() {
    const s = loadStore();
    const q = v => '"' + String(v ?? '').replace(/^([=+\-@])/, "'$1").replace(/"/g, '""') + '"';
    const name = id => getEmpName(s.employees.find(e => e.id === id));
    const nameT = id => getEmpName(s.names.find(e => e.id === id));
    const rows = [['Month', 'Rater', 'Rated name', 'Teamwork', 'Hardworking']].concat(
      s.ratings.map(r => [r.monthIndex + 1, name(r.raterId), nameT(r.targetId), r.teamwork, r.hardworking]));
    const blob = new Blob(['\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `petromaint-ratings-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function exportJson() {
    const data = JSON.stringify(loadStore(), null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `petromaint-data-${new Date().toISOString().slice(0,10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function clearAllData() {
    const confirmed = window.confirm(lang === 'ar'
      ? 'سيتم حذف حسابات العمال والتقييمات. ستبقى قائمة الأسماء المراد تقييمها. هل تريد المتابعة؟'
      : 'This removes worker records and ratings. The rated-name list will remain. Continue?');
    if (!confirmed) return;
    try {
      await FirebaseData.call('clearAllData');
      storeCache = await FirebaseData.call('getManagementSnapshot');
    } catch (error) {
      window.alert(lang === 'ar' ? 'تعذر مسح البيانات. حاول مرة أخرى.' : 'Could not clear the data. Please try again.');
      return;
    }
    renderDashboard();
  }

  function toggleLang() {
    lang = lang === 'ar' ? 'en' : 'ar';
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.getElementById('managementLangBtn').textContent = lang === 'ar' ? 'EN' : 'AR';
    document.getElementById('managementLangBtn').setAttribute('aria-label',
      lang === 'ar' ? 'Switch language to English' : 'تغيير اللغة إلى العربية');
    document.getElementById('managementTitle').textContent = lang === 'ar' ? 'بتـرومنت | لوحة الإدارة والتقارير' : 'Petromaint Management | Ratings & Reports';
    document.getElementById('managementLoginHeading').textContent = lang === 'ar' ? 'تسجيل دخول الإدارة' : 'Management Sign In';
    document.getElementById('managementUserLabel').textContent = lang === 'ar' ? 'البريد الإلكتروني أو اسم المستخدم' : 'Email or username';
    document.getElementById('managementPassLabel').textContent = lang === 'ar' ? 'كلمة مرور الإدارة' : 'Management Password';
    document.getElementById('managementLoginBtn').textContent = lang === 'ar' ? 'دخول' : 'Sign In';
    document.getElementById('managementLogoutBtn').textContent = lang === 'ar' ? 'تسجيل خروج' : 'Logout';
    document.getElementById('exportBtn').textContent = lang === 'ar' ? 'تصدير JSON' : 'Export JSON';
    document.getElementById('clearAllBtn').textContent = lang === 'ar' ? 'مسح البيانات' : 'Clear Data';
    document.getElementById('namesTitle').textContent = lang === 'ar' ? 'قائمة الأسماء المراد تقييمها' : 'Names Workers Rate';
    document.getElementById('namesBtn').textContent = lang === 'ar' ? 'رفع القائمة' : 'Upload List';
    document.getElementById('addRatedNameTitle').textContent = lang === 'ar' ? 'إضافة اسم للتقييم' : 'Add One Rated Name';
    document.getElementById('addRatedNameBtn').textContent = lang === 'ar' ? 'إضافة الاسم' : 'Add Name';
    document.getElementById('accountsTitle').textContent = lang === 'ar' ? 'حسابات العمال' : 'Worker Accounts';
    document.getElementById('addEmpTitle').textContent = lang === 'ar' ? 'إضافة عامل' : 'Add Worker';
    document.getElementById('addEmpBtn').textContent = lang === 'ar' ? 'حفظ العامل' : 'Save Worker';
    document.getElementById('filterLabel').textContent = lang === 'ar' ? 'عرض بيانات اسم محدد:' : 'Inspect Name:';
    document.getElementById('resetLabel').textContent = lang === 'ar' ? 'إعادة ضبط تصويت:' : 'Reset Vote:';
    document.getElementById('resetVoteBtn').textContent = lang === 'ar' ? 'إعادة ضبط التصويت' : 'Reset Vote';
    document.getElementById('yearBarTitle').textContent = lang === 'ar' ? 'رسم السنة الكاملة: متوسط التقييم لكل اسم (من 3)' : 'Full Year Graph: Average Score per Name (out of 3)';
    document.getElementById('yearTrendTitle').textContent = lang === 'ar' ? 'رسم السنة الكاملة: تطور الأداء عبر الأشهر (يناير – ديسمبر)' : 'Full Year Graph: Monthly Trend (Jan – Dec)';
    document.getElementById('allMonthsTitle').textContent = lang === 'ar' ? 'رسم بياني مستقل لكل شهر (يناير – ديسمبر)' : 'Individual Graph for Each Month (Jan – Dec)';
    document.getElementById('choicesTitle').textContent = lang === 'ar' ? 'سجل الاختيارات (من اختار ماذا)' : 'Rating Choices Log (Who Chose What)';
    document.getElementById('thMonth').textContent = lang === 'ar' ? 'الشهر' : 'Month';
    document.getElementById('thRater').textContent = lang === 'ar' ? 'المُقيِّم (من اختار)' : 'Rater (Who Chose)';
    document.getElementById('thTarget').textContent = lang === 'ar' ? 'المُقيَّم (الزميل)' : 'Rated Coworker';
    document.getElementById('thChoiceTeam').textContent = lang === 'ar' ? 'العمل الجماعي' : 'Teamwork';
    document.getElementById('thChoiceHard').textContent = lang === 'ar' ? 'الاجتهاد' : 'Hardworking';
    document.getElementById('tableTitle').textContent = lang === 'ar' ? 'الأسماء والتقدير السنوي' : 'Names & Yearly Grade';
    document.getElementById('thName').textContent = lang === 'ar' ? 'الاسم' : 'Name';
    document.getElementById('thCount').textContent = lang === 'ar' ? 'عدد التقييمات' : 'Ratings';
    document.getElementById('thTeam').textContent = lang === 'ar' ? 'العمل الجماعي' : 'Teamwork';
    document.getElementById('thHard').textContent = lang === 'ar' ? 'الاجتهاد' : 'Hardworking';
    document.getElementById('thAvg').textContent = lang === 'ar' ? 'متوسط السنة' : 'Yearly Avg';
    document.getElementById('thGrade').textContent = lang === 'ar' ? 'التقدير' : 'Grade';
    if (isManagementLoggedIn) { renderDashboard(); showManagerInfo(); }
  }
  const managementShield = PMShield.mount({ box: '#managementLoginView', btn: '#managementLoginBtn', fields: ['#managementUserInput', '#managementPassInput'], err: '#managementLoginError' });
  (async function restore() {
    try {
      const snapshot = await FirebaseData.restore('management');
      if (snapshot) {
        storeCache = snapshot;
        managementEnter();
      }
    } catch (error) {
      document.getElementById('managementLoginError').textContent = lang === 'ar'
        ? 'تعذر الاتصال بالخدمة. تحقق من إعداد Firebase ثم حاول مرة أخرى.'
        : 'Unable to reach the service. Check the Firebase setup and try again.';
    }
  })();
