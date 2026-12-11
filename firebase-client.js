(function() {
  'use strict';

  let app;
  let auth;
  let functions;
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
      functions = firebase.app().functions('us-central1');
    }
  }

  function emailFor(username) {
    const normalized = String(username || '').trim().toLowerCase();
    if (!USERNAME_RE.test(normalized)) {
      throw new Error('Username may contain only letters, numbers, dots, underscores, and hyphens.');
    }
    return normalized + '@' + window.PETROMAINT_FIREBASE_CONFIG.projectId + '.firebaseapp.com';
  }

  // the manager has no Firebase Auth session: the username and password are
  // sent with each request and the server checks them against the database
  let managerCreds = null;
  const MGR_KEY = 'pm-manager';

  function storeCreds(creds, remember) {
    try {
      sessionStorage.removeItem(MGR_KEY);
      localStorage.removeItem(MGR_KEY);
      if (creds) (remember ? localStorage : sessionStorage).setItem(MGR_KEY, JSON.stringify(creds));
    } catch (e) { /* storage blocked: login just won't be remembered */ }
  }
  function readCreds() {
    try {
      return JSON.parse(sessionStorage.getItem(MGR_KEY) || localStorage.getItem(MGR_KEY));
    } catch (e) { return null; }
  }
  // after the manager changes the login, keep the saved copy in step
  function setManagerCreds(username, password) {
    const remembered = !!localStorage.getItem(MGR_KEY);
    managerCreds = { username: username, password: password };
    storeCreds(managerCreds, remembered);
  }

  async function call(name, data) {
    initialize();
    const payload = Object.assign({}, data || {});
    if (managerCreds && name !== 'verifyTurnstile' && !payload.managerAuth) payload.managerAuth = managerCreds;
    const result = await functions.httpsCallable(name)(payload);
    return result.data;
  }

  async function verifyTurnstile(token) {
    const result = await call('verifyTurnstile', { token: token });
    if (!result || result.verified !== true) {
      throw new Error('Cloudflare verification was not accepted.');
    }
  }

  async function signIn(username, password, remember, turnstileToken) {
    initialize();
    await verifyTurnstile(turnstileToken);
    await auth.setPersistence(remember
      ? firebase.auth.Auth.Persistence.LOCAL
      : firebase.auth.Auth.Persistence.SESSION);
    const credential = await auth.signInWithEmailAndPassword(emailFor(username), password);
    return credential.user;
  }

  async function loginEmployee(username, password, remember, turnstileToken) {
    await signIn(username, password, remember, turnstileToken);
    try {
      return await call('getEmployeeSnapshot');
    } catch (error) {
      await auth.signOut();
      throw error;
    }
  }

  // manager login: the server checks the details against the database
  async function loginManagement(username, password, remember, turnstileToken) {
    initialize();
    await verifyTurnstile(turnstileToken);
    const creds = { username: String(username || '').trim(), password: password };
    const result = await call('managerLogin', creds);
    if (!result || result.ok !== true) return null;
    managerCreds = creds;
    storeCreds(creds, remember);
    try {
      return await call('getManagementSnapshot');
    } catch (error) {
      managerCreds = null;
      storeCreds(null);
      throw error;
    }
  }

  async function restore(role) {
    initialize();
    if (role === 'management') {
      const saved = readCreds();
      if (!saved) return null;
      managerCreds = saved;
      try {
        return await call('getManagementSnapshot');
      } catch (error) {
        managerCreds = null;
        storeCreds(null);
        if (error && error.code === 'functions/permission-denied') return null;
        throw error;
      }
    }
    const user = auth.currentUser;
    if (!user) return null;
    try {
      const token = await user.getIdTokenResult();
      if ((role === 'management' && token.claims.management !== true) ||
          (role === 'employee' && token.claims.management === true)) {
        await auth.signOut();
        return null;
      }
      return await call(role === 'management' ? 'getManagementSnapshot' : 'getEmployeeSnapshot');
    } catch (error) {
      await auth.signOut();
      throw error;
    }
  }

  async function logout() {
    initialize();
    managerCreds = null;
    storeCreds(null);
    await auth.signOut();
  }

  window.FirebaseData = {
    loginEmployee: loginEmployee,
    loginManagement: loginManagement,
    restore: restore,
    logout: logout,
    call: call,
    setManagerCreds: setManagerCreds
  };
})();
