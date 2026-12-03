'use strict';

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
const votes = db.ref('votes');
const turnstileSecret = defineSecret('TURNSTILE_SECRET_KEY');
const USERNAME_RE = /^[a-z0-9._-]{1,64}$/;
const SCORE_VALUES = new Set([1, 2, 3]);

function requireUser(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in is required.');
  return request.auth;
}

function requireManagement(request) {
  const user = requireUser(request);
  if (user.token.management !== true) {
    throw new HttpsError('permission-denied', 'Management access is required.');
  }
  return user;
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

function flattenVotes(voteTree) {
  const flattened = [];
  Object.entries(voteTree || {}).forEach(([raterId, months]) => {
    Object.entries(months || {}).forEach(([month, vote]) => {
      Object.entries(vote.entries || {}).forEach(([targetEmployeeId, entry]) => {
        flattened.push({
          raterId,
          targetEmployeeId,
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
  const [employeeSnapshot, voteSnapshot] = await Promise.all([
    employees.get(),
    votes.child(user.uid).get()
  ]);
  const employeeTree = employeeSnapshot.val() || {};
  const profile = employeeTree[user.uid];
  if (!profile) throw new HttpsError('permission-denied', 'No employee account is linked to this login.');

  return {
    profile: employeeView(user.uid, profile, false),
    employees: normalizeEmployees(employeeTree, false),
    ratings: flattenVotes({ [user.uid]: voteSnapshot.val() || {} })
  };
});

exports.getManagementSnapshot = onCall(async request => {
  requireManagement(request);
  const [employeeSnapshot, voteSnapshot] = await Promise.all([employees.get(), votes.get()]);
  return {
    employees: normalizeEmployees(employeeSnapshot.val()),
    ratings: flattenVotes(voteSnapshot.val())
  };
});

exports.createEmployee = onCall(async request => {
  requireManagement(request);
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

  const [profile, employeeSnapshot] = await Promise.all([
    employees.child(user.uid).get(),
    employees.get()
  ]);
  if (!profile.exists()) throw new HttpsError('permission-denied', 'Employee account is required.');

  const peerIds = new Set(Object.keys(employeeSnapshot.val() || {}).filter(uid => uid !== user.uid));
  if (entries.length !== peerIds.size) {
    throw new HttpsError('invalid-argument', 'Submit one rating for every coworker.');
  }
  const normalizedEntries = {};
  entries.forEach(entry => {
    if (!entry || !peerIds.has(entry.targetEmployeeId) ||
        Object.hasOwn(normalizedEntries, entry.targetEmployeeId)) {
      throw new HttpsError('invalid-argument', 'Ratings must contain each coworker exactly once.');
    }
    if (!SCORE_VALUES.has(entry.teamwork) || !SCORE_VALUES.has(entry.hardworking)) {
      throw new HttpsError('invalid-argument', 'Each rating must be between 1 and 3.');
    }
    normalizedEntries[entry.targetEmployeeId] = {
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
  requireManagement(request);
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
  const [employeeSnapshot, voteSnapshot] = await Promise.all([
    employees.child(employeeId).get(),
    votes.get()
  ]);
  if (!employeeSnapshot.exists()) throw new HttpsError('not-found', 'Employee was not found.');

  const updates = { [`employees/${employeeId}`]: null };
  Object.entries(voteSnapshot.val() || {}).forEach(([raterId, months]) => {
    if (raterId === employeeId) {
      updates[`votes/${raterId}`] = null;
      return;
    }
    Object.entries(months || {}).forEach(([month, vote]) => {
      if (!vote.entries || !Object.hasOwn(vote.entries, employeeId)) return;
      const entriesAfterDelete = { ...vote.entries };
      delete entriesAfterDelete[employeeId];
      if (Object.keys(entriesAfterDelete).length === 0) {
        updates[`votes/${raterId}/${month}`] = null;
      } else {
        updates[`votes/${raterId}/${month}/entries`] = entriesAfterDelete;
      }
    });
  });
  await db.ref('/').update(updates);
  await auth.deleteUser(employeeId);
}

exports.deleteEmployee = onCall(async request => {
  requireManagement(request);
  const employeeId = cleanText(request.data.employeeId, 'Employee', 128);
  if (employeeId === request.auth.uid) {
    throw new HttpsError('failed-precondition', 'The signed-in Management account cannot be deleted here.');
  }
  await removeEmployeeData(employeeId);
  return { deleted: true };
});

exports.clearAllData = onCall(async request => {
  requireManagement(request);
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
