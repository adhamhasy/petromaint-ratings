(function() {
  'use strict';

  let app;
  let auth;
  let db;
  const USERNAME_RE = /^[a-z0-9._-]{1,64}$/;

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

  function normalizeEmployees(tree) {
    return Object.entries(tree || {}).map(([id, employee]) => ({
      id,
      username: employee.username,
      nameAr: employee.nameAr,
      nameEn: employee.nameEn
    }));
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

  async function employeeSnapshot(user) {
    const uid = user.uid;
    const employeeResult = await db.ref('employees/' + uid).once('value');
    const profile = employeeResult.val();
    if (!profile) throw appError('database/permission-denied', 'No employee profile is linked to this account.');
    const [namesResult, votesResult] = await Promise.all([
      db.ref('names').once('value'),
      db.ref('votes/' + uid).once('value')
    ]);
    const names = normalizeNames(namesResult.val());
    return {
      profile: { id: uid, nameAr: profile.nameAr, nameEn: profile.nameEn },
      names,
      ratings: flattenVotes({ [uid]: votesResult.val() || {} }, new Set(names.map(name => name.id)))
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

  async function loginEmployee(username, password, remember) {
    const user = await signIn(username, password, remember);
    try {
      return await employeeSnapshot(user);
    } catch (error) {
      await auth.signOut();
      throw error;
    }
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
    const user = auth.currentUser;
    if (!user) return null;
    try {
      return role === 'management'
        ? await managementSnapshot(user)
        : await employeeSnapshot(user);
    } catch (error) {
      await auth.signOut();
      if (error.code === 'database/permission-denied') return null;
      throw error;
    }
  }

  async function parseNameLines(lines) {
    if (!Array.isArray(lines)) throw appError('app/invalid-argument', 'A list of names is required.');
    const result = {};
    const encoder = new TextEncoder();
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
      const bytes = encoder.encode((nameAr + '|' + nameEn).toLowerCase());
      const digest = await crypto.subtle.digest('SHA-1', bytes);
      const id = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 16);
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
    const uid = String(data.uid || '').trim();
    if (!nameAr || !nameEn || nameAr.length > 120 || nameEn.length > 120) {
      throw appError('app/invalid-argument', 'Employee names must be between 1 and 120 characters.');
    }
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) {
      throw appError('app/invalid-argument', 'Enter a valid Firebase Authentication UID.');
    }
    const employeeRef = db.ref('employees/' + uid);
    if ((await employeeRef.once('value')).exists()) {
      throw appError('app/already-exists', 'An employee profile already exists for this account.');
    }
    await employeeRef.set({ username, nameAr, nameEn, createdAt: Date.now() });
    return { employee: { id: uid, username, nameAr, nameEn } };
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
    const user = auth.currentUser;
    const monthIndex = data.monthIndex;
    if (!Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11 || !Array.isArray(data.entries)) {
      throw appError('app/invalid-argument', 'A valid month and ratings list are required.');
    }
    const [profileResult, namesResult] = await Promise.all([
      db.ref('employees/' + user.uid).once('value'),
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
    const result = await db.ref('votes/' + user.uid + '/' + monthIndex).transaction(current => current === null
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
    if (name === 'getEmployeeSnapshot') return employeeSnapshot(auth.currentUser);
    if (name === 'getManagementSnapshot') return managementSnapshot(auth.currentUser);
    if (name === 'createEmployee') return createEmployee(payload);
    if (name === 'setNames') return setNames(payload);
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
    await auth.signOut();
  }

  window.FirebaseData = {
    loginEmployee,
    loginManagement,
    restore,
    logout,
    call
  };
})();
