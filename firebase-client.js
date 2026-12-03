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

  async function call(name, data) {
    initialize();
    const result = await functions.httpsCallable(name)(data || {});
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

  async function loginManagement(username, password, remember, turnstileToken) {
    const user = await signIn(username, password, remember, turnstileToken);
    try {
      const token = await user.getIdTokenResult(true);
      if (token.claims.management !== true) {
        await auth.signOut();
        return null;
      }
      return await call('getManagementSnapshot');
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
    await auth.signOut();
  }

  async function changePassword(currentPassword, newPassword) {
    initialize();
    const user = auth.currentUser;
    if (!user) throw new Error('Your session has expired. Sign in again.');
    const credential = firebase.auth.EmailAuthProvider.credential(user.email, currentPassword);
    await user.reauthenticateWithCredential(credential);
    await user.updatePassword(newPassword);
  }

  window.FirebaseData = {
    loginEmployee: loginEmployee,
    loginManagement: loginManagement,
    restore: restore,
    logout: logout,
    changePassword: changePassword,
    call: call
  };
})();
