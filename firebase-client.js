(function() {
  'use strict';

  let app;
  let auth;
  let db;
  let currentEmployeeId = null;
  const USERNAME_RE = /^[a-z0-9._-]{1,64}$/;
  const EMPLOYEE_LOCAL_KEY = 'pm-employee-id';
  const EMPLOYEE_SESSION_KEY = 'pm-employee-session-id';

  function initialize() {
    const config = window.PETROMAINT_FIREBASE_CONFIG;
    if (!config || ['apiKey', 'authDomain', 'projectId', 'appId'].some(key =>
      !config[key] || config[key].indexOf('REPLACE_') === 0)) {
      throw new Error('Firebase is not configured. Follow FIREBASE_SETUP.md and update firebase-config.js.');
    }
    if (!window.firebase) {
      throw new Error('Firebase SDK failed to load. Check the network and the Firebase script configuration.');
    }
    if (!app) {
      app = firebase.initializeApp(config);
      auth = firebase.auth();
      db = firebase.database();
    }
  }

  function normalizeUsername(value) {
    const normalized = String(value || '').trim().toLowerCase();
    if (!USERNAME_RE.test(normalized)) {
      throw new Error('Username may contain only letters, numbers, dots, underscores, and hyphens.');
    }
    return normalized;
  }

  function emailFor(username) {
    return normalizeUsername(username) + '@' + window.PETROMAINT_FIREBASE_CONFIG.projectId + '.firebaseapp.com';
  }

  function emailForSignIn(identifier) {
    const value = String(identifier || '').trim();
    return value.includes('@') ? value : emailFor(value);
  }

  function appError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  function normalizeNames(tree) {
    return Object.entries(tree || {}).map(([id, name]) => ({
      id,
      nameAr: name.nameAr,
      nameEn: name.nameEn,
      order: name.order || 0
    })).sort((left, right) => left.order - right.order);
  }

  async function nameId(nameAr, nameEn) {
    const bytes = new TextEncoder().encode((nameAr + '|' + nameEn).toLowerCase());
    const digest = await crypto.subtle.digest('SHA-1', bytes);
    return Array.from(new Uint8Array(digest), byte =>
      byte.toString(16).padStart(2, '0')).join('').slice(0, 16);
  }

  function normalizeEmployees(tree) {
    return Object.entries(tree || {}).map(([id, employee]) => ({
      id,
      username: employee.username,
      nameAr: employee.nameAr,
      nameEn: employee.nameEn
    }));
  }

  function digestPassword(salt, password) {
    return crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(salt + ':' + password)
    ).then(buffer => Array.from(new Uint8Array(buffer), byte =>
      byte.toString(16).padStart(2, '0')).join(''));
  }

  function makePasswordSalt() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
      byte.toString(16).padStart(2, '0')).join('');
  }

  function persistEmployeeId(employeeId, remember) {
    try {
      localStorage.removeItem(EMPLOYEE_LOCAL_KEY);
      sessionStorage.removeItem(EMPLOYEE_SESSION_KEY);
      (remember ? localStorage : sessionStorage).setItem(
        remember ? EMPLOYEE_LOCAL_KEY : EMPLOYEE_SESSION_KEY,
        employeeId
      );
    } catch (error) {
      console.warn('Worker sign-in will not persist in this browser.', error);
    }
  }

  function flattenVotes(tree, nameIds) {
    const flattened = [];
    Object.entries(tree || {}).forEach(([raterId, months]) => {
      Object.entries(months || {}).forEach(([month, vote]) => {
        Object.entries((vote && vote.entries) || {}).forEach(([targetId, entry]) => {
          if (nameIds && !nameIds.has(targetId)) return;
          flattened.push({
            raterId,
            targetId,
            monthIndex: Number(month),
            teamwork: entry.teamwork,
            hardworking: entry.hardworking,
            createdAt: vote.createdAt ? new Date(vote.createdAt).toISOString() : null
          });
        });
      });
    });
    return flattened;
  }

  async function signIn(username, password, remember) {
    initialize();
    await auth.setPersistence(remember
      ? firebase.auth.Auth.Persistence.LOCAL
      : firebase.auth.Auth.Persistence.SESSION);
    const credential = await auth.signInWithEmailAndPassword(emailForSignIn(username), password);
    return credential.user;
  }

  async function employeeSnapshot(employeeId, knownProfile) {
    const employeeResult = knownProfile
      ? null
      : await db.ref('employees/' + employeeId).once('value');
    const profile = knownProfile || employeeResult.val();
    if (!profile) throw appError('auth/invalid-credential', 'Invalid username or password.');
    const [namesResult, votesResult] = await Promise.all([
      db.ref('names').once('value'),
      db.ref('votes/' + employeeId).once('value')
    ]);
    const names = normalizeNames(namesResult.val());
    return {
      profile: { id: employeeId, username: profile.username, nameAr: profile.nameAr, nameEn: profile.nameEn },
      names,
      ratings: flattenVotes({ [employeeId]: votesResult.val() || {} }, new Set(names.map(name => name.id)))
    };
  }

  async function managementSnapshot(user) {
    const uid = user.uid;
    const managerResult = await db.ref('managers/' + uid).once('value');
    if (managerResult.val() !== true) {
      throw appError('database/permission-denied', 'This account is not authorized for Management.');
    }
    const [employeeResult, namesResult, votesResult] = await Promise.all([
      db.ref('employees').once('value'),
      db.ref('names').once('value'),
      db.ref('votes').once('value')
    ]);
    const names = normalizeNames(namesResult.val());
    return {
      manager: { username: (user.email || '').split('@')[0], mustChange: false },
      employees: normalizeEmployees(employeeResult.val()),
      names,
      ratings: flattenVotes(votesResult.val(), new Set(names.map(name => name.id)))
    };
  }

  async function loginEmployee(usernameInput, password, remember) {
    initialize();
    const username = normalizeUsername(usernameInput);
    const employees = (await db.ref('employees').once('value')).val() || {};
    const match = Object.entries(employees).find(([, profile]) =>
      String(profile.username || '').trim().toLowerCase() === username);
    if (!match || !match[1].passwordSalt || !match[1].passwordHash ||
        await digestPassword(match[1].passwordSalt, password) !== match[1].passwordHash) {
      throw appError('auth/invalid-credential', 'Invalid username or password.');
    }
    currentEmployeeId = match[0];
    persistEmployeeId(currentEmployeeId, remember);
    return employeeSnapshot(currentEmployeeId, match[1]);
  }

  async function loginManagement(username, password, remember) {
    const user = await signIn(username, password, remember);
    try {
      return await managementSnapshot(user);
    } catch (error) {
      await auth.signOut();
      throw error;
    }
  }

  async function restore(role) {
    initialize();
    if (role !== 'management') {
      let employeeId = null;
      try {
        employeeId = localStorage.getItem(EMPLOYEE_LOCAL_KEY) ||
          sessionStorage.getItem(EMPLOYEE_SESSION_KEY);
      } catch (error) {
        console.warn('Worker sign-in could not be restored in this browser.', error);
      }
      if (!employeeId) return null;
      currentEmployeeId = employeeId;
      try {
        return await employeeSnapshot(employeeId);
      } catch (error) {
        currentEmployeeId = null;
        if (error.code === 'auth/invalid-credential') {
          try {
            localStorage.removeItem(EMPLOYEE_LOCAL_KEY);
            sessionStorage.removeItem(EMPLOYEE_SESSION_KEY);
          } catch (storageError) {
            console.warn('Worker sign-in could not be cleared from this browser.', storageError);
          }
          return null;
        }
        throw error;
      }
    }
    const user = auth.currentUser;
    if (!user) return null;
    try {
      return await managementSnapshot(user);
    } catch (error) {
      await auth.signOut();
      if (error.code === 'database/permission-denied') return null;
      throw error;
    }
  }

  async function parseNameLines(lines) {
    if (!Array.isArray(lines)) throw appError('app/invalid-argument', 'A list of names is required.');
    const result = {};
    let order = 0;
    for (const raw of lines) {
      if (typeof raw !== 'string') continue;
      const line = raw.replace(/^\uFEFF/, '').trim();
      if (!line || line.startsWith('#')) continue;
      const parts = line.split('|').map(part => part.trim().replace(/\s+/g, ' '));
      const nameAr = parts[0] || parts[1];
      const nameEn = parts[1] || parts[0];
      if (!nameAr || nameAr.length > 120 || nameEn.length > 120) {
        throw appError('app/invalid-argument', 'A name is empty or longer than 120 characters.');
      }
      const id = await nameId(nameAr, nameEn);
      if (result[id]) continue;
      result[id] = { nameAr, nameEn, order: order++ };
    }
    if (order === 0) throw appError('app/invalid-argument', 'The file has no names in it.');
    if (order > 5000) throw appError('app/invalid-argument', 'Too many names (max 5000).');
    return result;
  }

  async function createEmployee(data) {
    const username = normalizeUsername(data.username);
    const nameAr = String(data.nameAr || data.nameEn || '').trim();
    const nameEn = String(data.nameEn || data.nameAr || '').trim();
    const password = typeof data.password === 'string' ? data.password : '';
    if (!nameAr || !nameEn || nameAr.length > 120 || nameEn.length > 120) {
      throw appError('app/invalid-argument', 'Employee names must be between 1 and 120 characters.');
    }
    if (password.length < 6 || password.length > 128) {
      throw appError('app/invalid-argument', 'Worker password must be between 6 and 128 characters.');
    }
    const employeesRef = db.ref('employees');
    const employees = (await employeesRef.once('value')).val() || {};
    const existing = Object.entries(employees).find(([, employee]) =>
      String(employee.username || '').toLowerCase() === username);
    const employeeId = existing ? existing[0] : employeesRef.push().key;
    if (!employeeId) throw appError('app/internal-error', 'Could not create a worker record.');
    const passwordSalt = makePasswordSalt();
    const passwordHash = await digestPassword(passwordSalt, password);
    await db.ref('employees/' + employeeId).set({
      username,
      nameAr,
      nameEn,
      passwordSalt,
      passwordHash,
      createdAt: existing ? existing[1].createdAt || Date.now() : Date.now()
    });
    return { employee: { id: employeeId, username, nameAr, nameEn } };
  }

  async function setNames(data) {
    const newNames = await parseNameLines(data.lines);
    const updates = { names: newNames };
    if (data.clearVotes === true) {
      updates.votes = null;
    } else {
      const voteTree = (await db.ref('votes').once('value')).val() || {};
      Object.entries(voteTree).forEach(([raterId, months]) => {
        Object.entries(months || {}).forEach(([month, vote]) => {
          Object.keys((vote && vote.entries) || {}).forEach(targetId => {
            if (!Object.hasOwn(newNames, targetId)) {
              updates['votes/' + raterId + '/' + month + '/entries/' + targetId] = null;
            }
          });
        });
      });
    }
    await db.ref().update(updates);
    return { count: Object.keys(newNames).length };
  }

  async function submitRatings(data) {
    const employeeId = currentEmployeeId;
    const monthIndex = data.monthIndex;
    if (!employeeId || !Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11 || !Array.isArray(data.entries)) {
      throw appError('app/invalid-argument', 'A valid month and ratings list are required.');
    }
    const [profileResult, namesResult] = await Promise.all([
      db.ref('employees/' + employeeId).once('value'),
      db.ref('names').once('value')
    ]);
    if (!profileResult.exists()) throw appError('database/permission-denied', 'An employee account is required.');
    const nameTree = namesResult.val() || {};
    const ids = Object.keys(nameTree);
    if (!ids.length || data.entries.length !== ids.length) {
      throw appError('app/invalid-argument', 'Submit one rating for every name.');
    }
    const entries = {};
    data.entries.forEach(entry => {
      if (!entry || !Object.hasOwn(nameTree, entry.targetId) || Object.hasOwn(entries, entry.targetId)) {
        throw appError('app/invalid-argument', 'Ratings must contain each name exactly once.');
      }
      if (![1, 2, 3].includes(entry.teamwork) || ![1, 2, 3].includes(entry.hardworking)) {
        throw appError('app/invalid-argument', 'Each rating must be between 1 and 3.');
      }
      entries[entry.targetId] = { teamwork: entry.teamwork, hardworking: entry.hardworking };
    });
    const result = await db.ref('votes/' + employeeId + '/' + monthIndex).transaction(current => current === null
      ? { entries, createdAt: Date.now() }
      : undefined);
    if (!result.committed) throw appError('app/already-exists', 'A vote has already been submitted for this month.');
    return { submitted: true };
  }

  async function changeManagerCredentials(data) {
    const user = auth.currentUser;
    const currentPassword = typeof data.currentPassword === 'string' ? data.currentPassword : '';
    if (!currentPassword) throw appError('app/invalid-argument', 'Enter the current password.');
    const username = data.username ? normalizeUsername(data.username) : (user.email || '').split('@')[0];
    const newPassword = data.newPassword || '';
    if (newPassword && (newPassword.length < 12 || newPassword.length > 128)) {
      throw appError('app/invalid-argument', 'Password must be between 12 and 128 characters.');
    }
    const credential = firebase.auth.EmailAuthProvider.credential(user.email, currentPassword);
    await user.reauthenticateWithCredential(credential);
    const nextEmail = emailFor(username);
    if (nextEmail !== user.email) await user.updateEmail(nextEmail);
    if (newPassword) await user.updatePassword(newPassword);
    return { username };
  }

  async function call(name, data) {
    initialize();
    const payload = data || {};
    if (name === 'getEmployeeSnapshot') {
      if (!currentEmployeeId) throw appError('database/permission-denied', 'Sign in as a worker first.');
      return employeeSnapshot(currentEmployeeId);
    }
    if (name === 'getManagementSnapshot') return managementSnapshot(auth.currentUser);
    if (name === 'createEmployee') return createEmployee(payload);
    if (name === 'setNames') return setNames(payload);
    if (name === 'addName') {
      const nameAr = String(payload.nameAr || payload.nameEn || '').trim().replace(/\s+/g, ' ');
      const nameEn = String(payload.nameEn || payload.nameAr || '').trim().replace(/\s+/g, ' ');
      if (!nameAr || !nameEn || nameAr.length > 120 || nameEn.length > 120) {
        throw appError('app/invalid-argument', 'Rated names must be between 1 and 120 characters.');
      }
      const id = await nameId(nameAr, nameEn);
      const nameRef = db.ref('names/' + id);
      if ((await nameRef.once('value')).exists()) {
        throw appError('app/already-exists', 'This rated name already exists.');
      }
      const names = (await db.ref('names').once('value')).val() || {};
      await nameRef.set({ nameAr, nameEn, order: Object.keys(names).length });
      return { added: true };
    }
    if (name === 'submitRatings') return submitRatings(payload);
    if (name === 'changeManagerCredentials') return changeManagerCredentials(payload);
    if (name === 'resetVote') {
      if (!Number.isInteger(payload.monthIndex) || payload.monthIndex < 0 || payload.monthIndex > 11) {
        throw appError('app/invalid-argument', 'A valid month is required.');
      }
      await db.ref('votes/' + payload.raterId + '/' + payload.monthIndex).remove();
      return { reset: true };
    }
    if (name === 'deleteEmployee') {
      const employeeRef = db.ref('employees/' + payload.employeeId);
      if (!(await employeeRef.once('value')).exists()) throw appError('database/not-found', 'Employee was not found.');
      await db.ref().update({
        ['employees/' + payload.employeeId]: null,
        ['votes/' + payload.employeeId]: null
      });
      return { deleted: true };
    }
    if (name === 'clearAllData') {
      await db.ref().update({ employees: null, votes: null });
      return { cleared: true };
    }
    throw appError('app/unsupported-operation', 'This operation is not available.');
  }

  async function logout() {
    initialize();
    currentEmployeeId = null;
    try {
      localStorage.removeItem(EMPLOYEE_LOCAL_KEY);
      sessionStorage.removeItem(EMPLOYEE_SESSION_KEY);
    } catch (error) {
      console.warn('Worker sign-in could not be cleared from this browser.', error);
    }
    if (auth.currentUser) await auth.signOut();
  }

  window.FirebaseData = {
    loginEmployee,
    loginManagement,
    restore,
    logout,
    call
  };
})();
