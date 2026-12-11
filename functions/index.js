'use strict';

const crypto = require('crypto');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getDatabase } = require('firebase-admin/database');
const { Storage } = require('@google-cloud/storage');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { setGlobalOptions } = require('firebase-functions/v2');
const { defineSecret } = require('firebase-functions/params');

const firebaseConfig = JSON.parse(process.env.FIREBASE_CONFIG || '{}');
const projectId = process.env.GCLOUD_PROJECT || firebaseConfig.projectId;
const databaseURL = process.env.DATABASE_URL || firebaseConfig.databaseURL;
if (!databaseURL) throw new Error('Configure DATABASE_URL for the Firebase Realtime Database.');
if (!projectId) throw new Error('Firebase project ID is unavailable to this Cloud Function.');

initializeApp({ databaseURL });
setGlobalOptions({ region: 'us-central1', maxInstances: 10 });

const db = getDatabase();
const auth = getAuth();
const storage = new Storage();
const employees = db.ref('employees');
const names = db.ref('names');
const managerRef = db.ref('manager');
const managerLockRef = db.ref('managerLock');
const votes = db.ref('votes');
const turnstileSecret = defineSecret('TURNSTILE_SECRET_KEY');
const USERNAME_RE = /^[a-z0-9._-]{1,64}$/;
const SCORE_VALUES = new Set([1, 2, 3]);
const MAX_NAMES = 5000;

function requireUser(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in is required.');
  return request.auth;
}

async function requireManagement(request) {
  if (request.auth && request.auth.token.management === true) return;
  const creds = request.data && request.data.managerAuth;
  const result = creds ? await checkManager(creds.username, creds.password) : 'bad';
  if (result !== 'ok') {
    throw new HttpsError('permission-denied', 'Management access is required.');
  }
}

function cleanText(value, field, maxLength) {
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', `${field} is required.`);
  const text = value.trim();
  if (!text || text.length > maxLength) {
    throw new HttpsError('invalid-argument', `${field} must be between 1 and ${maxLength} characters.`);
  }
  return text;
}

function normalizeUsername(value) {
  const username = cleanText(value, 'Username', 64).toLowerCase();
  if (!USERNAME_RE.test(username)) {
    throw new HttpsError('invalid-argument', 'Username may contain only letters, numbers, dots, underscores, and hyphens.');
  }
  return username;
}

function employeeView(uid, data, includeUsername = true) {
  const employee = { id: uid, nameAr: data.nameAr, nameEn: data.nameEn };
  if (includeUsername) employee.username = data.username;
  return employee;
}

function normalizeEmployees(employeeTree, includeUsername = true) {
  return Object.entries(employeeTree || {}).map(([uid, data]) =>
    employeeView(uid, data, includeUsername));
}

// the names workers rate, in the same order as the txt file
function normalizeNames(nameTree) {
  return Object.entries(nameTree || {})
    .map(([id, data]) => ({ id, nameAr: data.nameAr, nameEn: data.nameEn, order: data.order || 0 }))
    .sort((a, b) => a.order - b.order);
}

// one line of the txt -> a name. "Arabic | English" or just a single name.
// blank lines and lines starting with # are skipped, repeats are dropped
function parseNameLines(lines) {
  if (!Array.isArray(lines)) throw new HttpsError('invalid-argument', 'A list of names is required.');
  const result = {};
  let order = 0;
  lines.forEach(raw => {
    if (typeof raw !== 'string') return;
    const line = raw.replace(/^\uFEFF/, '').trim();
    if (!line || line.startsWith('#')) return;
    const parts = line.split('|').map(part => part.trim().replace(/\s+/g, ' '));
    const nameAr = parts[0] || parts[1];
    const nameEn = parts[1] || parts[0];
    if (!nameAr || nameAr.length > 120 || nameEn.length > 120) {
      throw new HttpsError('invalid-argument', `Name is too long or empty: ${line.slice(0, 40)}`);
    }
    // the id comes from the text, so uploading the same list again keeps the old votes attached
    const id = crypto.createHash('sha1').update(`${nameAr}|${nameEn}`.toLowerCase()).digest('hex').slice(0, 16);
    if (result[id]) return;
    result[id] = { nameAr, nameEn, order: order++ };
  });
  if (order === 0) throw new HttpsError('invalid-argument', 'The file has no names in it.');
  if (order > MAX_NAMES) throw new HttpsError('invalid-argument', `Too many names (max ${MAX_NAMES}).`);
  return result;
}

// votes that point at a name that is no longer in the list are ignored
function flattenVotes(voteTree, nameIds) {
  const flattened = [];
  Object.entries(voteTree || {}).forEach(([raterId, months]) => {
    Object.entries(months || {}).forEach(([month, vote]) => {
      Object.entries(vote.entries || {}).forEach(([targetId, entry]) => {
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

// ---- manager account: lives in the Realtime Database, not in Firebase Auth ----
// only a salted scrypt hash is stored, never the password itself
const DEFAULT_MANAGER = { username: 'he', password: 'he' };
const MANAGER_UID = 'manager';
const MAX_MANAGER_FAILS = 5;
const MANAGER_LOCK_MS = 15 * 60 * 1000;

function hashPassword(password, saltHex) {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return { salt: salt.toString('hex'), hash: hash.toString('hex') };
}

function passwordMatches(password, record) {
  const test = Buffer.from(hashPassword(password, record.salt).hash, 'hex');
  return crypto.timingSafeEqual(test, Buffer.from(record.hash, 'hex'));
}

// first run: nothing in the database yet, so create the default he / he account
async function loadManager() {
  const snapshot = await managerRef.get();
  if (snapshot.exists()) return snapshot.val();
  const record = {
    username: DEFAULT_MANAGER.username,
    ...hashPassword(DEFAULT_MANAGER.password),
    mustChange: true,
    updatedAt: Date.now()
  };
  await managerRef.set(record);
  return record;
}

// checks a username + password against the manager record, with a lockout
// returns 'ok', 'bad' or 'locked'
async function checkManager(rawUsername, rawPassword) {
  const username = String(rawUsername || '').trim().toLowerCase();
  const password = typeof rawPassword === 'string' ? rawPassword : '';
  if (!username || !password || password.length > 128) return 'bad';

  const lock = (await managerLockRef.get()).val() || {};
  if (lock.until && lock.until > Date.now()) return 'locked';

  const manager = await loadManager();
  // hash either way so a wrong username takes as long as a wrong password
  const passwordOk = passwordMatches(password, manager);
  if (!(passwordOk && username === manager.username)) {
    const fails = (lock.until && lock.until <= Date.now() ? 0 : lock.fails || 0) + 1;
    await managerLockRef.set(fails >= MAX_MANAGER_FAILS
      ? { fails: 0, until: Date.now() + MANAGER_LOCK_MS }
      : { fails });
    return 'bad';
  }
  if (lock.fails || lock.until) await managerLockRef.remove();
  return 'ok';
}

exports.managerLogin = onCall(async request => {
  const result = await checkManager(request.data.username, request.data.password);
  return { ok: result === 'ok', locked: result === 'locked' };
});

exports.changeManagerCredentials = onCall(async request => {
  await requireManagement(request);
  const currentPassword = typeof request.data.currentPassword === 'string' ? request.data.currentPassword : '';
  const manager = await loadManager();
  if (!currentPassword || !passwordMatches(currentPassword, manager)) {
    throw new HttpsError('permission-denied', 'The current password is incorrect.');
  }
  const username = request.data.username ? normalizeUsername(request.data.username) : manager.username;
  let credentials = { salt: manager.salt, hash: manager.hash };
  if (request.data.newPassword) {
    const newPassword = request.data.newPassword;
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
      throw new HttpsError('invalid-argument', 'Password must be between 8 and 128 characters.');
    }
    credentials = hashPassword(newPassword);
  }
  await managerRef.set({
    username,
    ...credentials,
    mustChange: false,
    updatedAt: Date.now()
  });
  return { username };
});

exports.verifyTurnstile = onCall({ secrets: [turnstileSecret] }, async request => {
  const token = cleanText(request.data.token, 'Cloudflare token', 2048);
  const secret = turnstileSecret.value();
  if (!secret) throw new HttpsError('failed-precondition', 'Cloudflare verification is not configured.');

  let response;
  try {
    response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        secret,
        response: token,
        remoteip: request.rawRequest.ip || ''
      })
    });
  } catch (error) {
    console.error('Cloudflare Siteverify request failed.', error);
    throw new HttpsError('unavailable', 'Cloudflare verification is temporarily unavailable.');
  }
  if (!response.ok) {
    throw new HttpsError('unavailable', 'Cloudflare verification is temporarily unavailable.');
  }

  const result = await response.json();
  const permittedHostnames = (process.env.TURNSTILE_HOSTNAMES || 'adhamhasy.github.io')
    .split(',').map(hostname => hostname.trim().toLowerCase()).filter(Boolean);
  if (!result.success || result.action !== 'login' ||
      !permittedHostnames.includes(String(result.hostname || '').toLowerCase())) {
    throw new HttpsError('unauthenticated', 'Complete the Cloudflare challenge and try again.');
  }
  return { verified: true };
});

exports.getEmployeeSnapshot = onCall(async request => {
  const user = requireUser(request);
  const [employeeSnapshot, nameSnapshot, voteSnapshot] = await Promise.all([
    employees.get(),
    names.get(),
    votes.child(user.uid).get()
  ]);
  const employeeTree = employeeSnapshot.val() || {};
  const profile = employeeTree[user.uid];
  if (!profile) throw new HttpsError('permission-denied', 'No employee account is linked to this login.');

  const nameList = normalizeNames(nameSnapshot.val());
  return {
    profile: employeeView(user.uid, profile, false),
    names: nameList,
    ratings: flattenVotes({ [user.uid]: voteSnapshot.val() || {} }, new Set(nameList.map(n => n.id)))
  };
});

exports.getManagementSnapshot = onCall(async request => {
  await requireManagement(request);
  const [employeeSnapshot, nameSnapshot, voteSnapshot] = await Promise.all([employees.get(), names.get(), votes.get()]);
  const nameList = normalizeNames(nameSnapshot.val());
  const manager = await loadManager();
  return {
    manager: { username: manager.username, mustChange: manager.mustChange === true },
    employees: normalizeEmployees(employeeSnapshot.val()),
    names: nameList,
    ratings: flattenVotes(voteSnapshot.val(), new Set(nameList.map(n => n.id)))
  };
});

// Management uploads the txt: replaces the whole list of names workers rate
exports.setNames = onCall(async request => {
  await requireManagement(request);
  const newNames = parseNameLines(request.data.lines);
  const clearVotes = request.data.clearVotes === true;

  const updates = { names: newNames };
  if (clearVotes) {
    updates.votes = null;
  } else {
    // names that were taken out of the list lose their votes too
    const voteSnapshot = await votes.get();
    Object.entries(voteSnapshot.val() || {}).forEach(([raterId, months]) => {
      Object.entries(months || {}).forEach(([month, vote]) => {
        Object.keys((vote && vote.entries) || {}).forEach(targetId => {
          if (!Object.hasOwn(newNames, targetId)) {
            updates[`votes/${raterId}/${month}/entries/${targetId}`] = null;
          }
        });
      });
    });
  }
  await db.ref('/').update(updates);
  return { count: Object.keys(newNames).length };
});

exports.createEmployee = onCall(async request => {
  await requireManagement(request);
  const username = normalizeUsername(request.data.username);
  const nameAr = cleanText(request.data.nameAr || request.data.nameEn, 'Employee name', 120);
  const nameEn = cleanText(request.data.nameEn || request.data.nameAr, 'Employee name', 120);
  const password = request.data.password;
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    throw new HttpsError('invalid-argument', 'Password must be between 12 and 128 characters.');
  }

  const email = `${username}@${projectId}.firebaseapp.com`;
  let user;
  try {
    user = await auth.createUser({ email, password, displayName: nameEn });
  } catch (error) {
    if (error.code === 'auth/email-already-exists') {
      throw new HttpsError('already-exists', 'That username is already in use.');
    }
    throw error;
  }

  try {
    await employees.child(user.uid).set({
      username,
      nameAr,
      nameEn,
      createdAt: Date.now()
    });
  } catch (error) {
    try {
      await auth.deleteUser(user.uid);
    } catch (cleanupError) {
      console.error('Failed to remove an Auth user after employee profile creation failed.', cleanupError);
    }
    throw error;
  }
  return { employee: { id: user.uid, username, nameAr, nameEn } };
});

exports.submitRatings = onCall(async request => {
  const user = requireUser(request);
  if (user.token.management === true) {
    throw new HttpsError('permission-denied', 'Management accounts cannot submit employee ratings.');
  }
  const monthIndex = request.data.monthIndex;
  const entries = request.data.entries;
  if (!Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11 || !Array.isArray(entries)) {
    throw new HttpsError('invalid-argument', 'A valid month and ratings list are required.');
  }

  const [profile, nameSnapshot] = await Promise.all([
    employees.child(user.uid).get(),
    names.get()
  ]);
  if (!profile.exists()) throw new HttpsError('permission-denied', 'Employee account is required.');

  const nameIds = new Set(Object.keys(nameSnapshot.val() || {}));
  if (nameIds.size === 0) throw new HttpsError('failed-precondition', 'There are no names to rate yet.');
  if (entries.length !== nameIds.size) {
    throw new HttpsError('invalid-argument', 'Submit one rating for every name.');
  }
  const normalizedEntries = {};
  entries.forEach(entry => {
    if (!entry || !nameIds.has(entry.targetId) ||
        Object.hasOwn(normalizedEntries, entry.targetId)) {
      throw new HttpsError('invalid-argument', 'Ratings must contain each name exactly once.');
    }
    if (!SCORE_VALUES.has(entry.teamwork) || !SCORE_VALUES.has(entry.hardworking)) {
      throw new HttpsError('invalid-argument', 'Each rating must be between 1 and 3.');
    }
    normalizedEntries[entry.targetId] = {
      teamwork: entry.teamwork,
      hardworking: entry.hardworking
    };
  });

  const voteRef = votes.child(`${user.uid}/${monthIndex}`);
  const result = await voteRef.transaction(current => current === null ? {
    entries: normalizedEntries,
    createdAt: Date.now()
  } : undefined);
  if (!result.committed) {
    throw new HttpsError('already-exists', 'A vote has already been submitted for this month.');
  }
  return { submitted: true };
});

exports.resetVote = onCall(async request => {
  await requireManagement(request);
  const raterId = cleanText(request.data.raterId, 'Employee', 128);
  const monthIndex = request.data.monthIndex;
  if (!Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    throw new HttpsError('invalid-argument', 'A valid month is required.');
  }
  const employee = await employees.child(raterId).get();
  if (!employee.exists()) throw new HttpsError('not-found', 'Employee was not found.');
  await votes.child(`${raterId}/${monthIndex}`).remove();
  return { reset: true };
});

async function removeEmployeeData(employeeId) {
  const employeeSnapshot = await employees.child(employeeId).get();
  if (!employeeSnapshot.exists()) throw new HttpsError('not-found', 'Employee was not found.');
  // workers are not rated anymore, so only their own account and votes go
  await db.ref('/').update({ [`employees/${employeeId}`]: null, [`votes/${employeeId}`]: null });
  await auth.deleteUser(employeeId);
}

exports.deleteEmployee = onCall(async request => {
  await requireManagement(request);
  const employeeId = cleanText(request.data.employeeId, 'Employee', 128);
  if (employeeId === request.auth.uid) {
    throw new HttpsError('failed-precondition', 'The signed-in Management account cannot be deleted here.');
  }
  await removeEmployeeData(employeeId);
  return { deleted: true };
});

exports.clearAllData = onCall(async request => {
  await requireManagement(request);
  const [employeeSnapshot, authUsers] = await Promise.all([
    employees.get(),
    (async () => {
      const users = [];
      let pageToken;
      do {
        const page = await auth.listUsers(1000, pageToken);
        users.push(...page.users);
        pageToken = page.pageToken;
      } while (pageToken);
      return users;
    })()
  ]);

  const employeeTree = employeeSnapshot.val() || {};
  const managementIds = new Set(authUsers
    .filter(user => user.customClaims && user.customClaims.management === true)
    .map(user => user.uid));
  const retainedManagement = {};
  Object.keys(employeeTree).filter(uid => managementIds.has(uid))
    .forEach(uid => { retainedManagement[uid] = employeeTree[uid]; });
  const updates = { employees: Object.keys(retainedManagement).length ? retainedManagement : null, votes: null };
  await db.ref('/').update(updates);

  const employeeIds = authUsers
    .filter(user => !managementIds.has(user.uid) && employeeTree[user.uid])
    .map(user => user.uid);
  for (let offset = 0; offset < employeeIds.length; offset += 1000) {
    const result = await auth.deleteUsers(employeeIds.slice(offset, offset + 1000));
    if (result.failureCount) {
      console.error('Some employee Authentication accounts could not be deleted.', result.errors);
      throw new HttpsError('internal', 'Data was cleared, but some employee accounts need manual cleanup.');
    }
  }
  return { cleared: true };
});

exports.dailyRealtimeDatabaseBackup = onSchedule({
  schedule: 'every day 02:00',
  timeZone: 'UTC',
  retryCount: 3,
  timeoutSeconds: 540,
  memory: '1GiB'
}, async () => {
  const bucketName = process.env.BACKUP_BUCKET;
  if (!bucketName) throw new Error('BACKUP_BUCKET must be configured for scheduled backups.');

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const prefix = `realtime-database/${timestamp}`;
  const databaseSnapshot = await db.ref('/').get();
  await storage.bucket(bucketName).file(`${prefix}/database.json`).save(
    JSON.stringify(databaseSnapshot.val() || {}),
    { gzip: true, contentType: 'application/json', resumable: false, metadata: { cacheControl: 'no-store' } }
  );

  const authInventory = [];
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    page.users.forEach(user => {
      authInventory.push({
        uid: user.uid,
        email: user.email || null,
        disabled: user.disabled,
        emailVerified: user.emailVerified,
        customClaims: user.customClaims || {},
        creationTime: user.metadata.creationTime
      });
    });
    pageToken = page.pageToken;
  } while (pageToken);

  await storage.bucket(bucketName).file(`${prefix}/auth-inventory.json`).save(
    JSON.stringify(authInventory),
    { gzip: true, contentType: 'application/json', resumable: false, metadata: { cacheControl: 'no-store' } }
  );
  console.log(`Completed Realtime Database export and Auth inventory at gs://${bucketName}/${prefix}.`);
});
