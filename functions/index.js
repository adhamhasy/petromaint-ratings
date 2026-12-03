'use strict';

const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { FieldValue, getFirestore } = require('firebase-admin/firestore');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { setGlobalOptions } = require('firebase-functions/v2');
const { Storage } = require('@google-cloud/storage');
const { v1 } = require('@google-cloud/firestore');

initializeApp();
setGlobalOptions({ region: 'us-central1', maxInstances: 10 });

const db = getFirestore();
const auth = getAuth();
const storage = new Storage();
const employees = db.collection('employees');
const votes = db.collection('votes');
const USERNAME_RE = /^[a-z0-9._-]{1,64}$/;
const SCORE_VALUES = new Set([1, 2, 3]);

function requireUser(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in is required.');
  return request.auth;
}

function requireHr(request) {
  const user = requireUser(request);
  if (user.token.hr !== true) throw new HttpsError('permission-denied', 'HR access is required.');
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

function employeeView(snapshot, includeUsername = true) {
  const data = snapshot.data();
  const view = {
    id: snapshot.id,
    nameAr: data.nameAr,
    nameEn: data.nameEn
  };
  if (includeUsername) view.username = data.username;
  return view;
}

function dateView(value) {
  return value && typeof value.toDate === 'function' ? value.toDate().toISOString() : null;
}

function flattenVote(snapshot) {
  const vote = snapshot.data();
  const createdAt = dateView(vote.createdAt);
  return vote.entries.map(entry => ({
    raterId: vote.raterId,
    targetEmployeeId: entry.targetEmployeeId,
    monthIndex: vote.monthIndex,
    teamwork: entry.teamwork,
    hardworking: entry.hardworking,
    createdAt
  }));
}

function voteId(uid, monthIndex) {
  return `${uid}_${monthIndex}`;
}

async function getEmployeeSnapshot(request) {
  const user = requireUser(request);
  const profileDoc = await employees.doc(user.uid).get();
  if (!profileDoc.exists) throw new HttpsError('permission-denied', 'No employee account is linked to this login.');

  const [employeeDocs, voteDocs] = await Promise.all([
    employees.get(),
    Promise.all(Array.from({ length: 12 }, (_, monthIndex) => votes.doc(voteId(user.uid, monthIndex)).get()))
  ]);
  return {
    profile: employeeView(profileDoc, false),
    employees: employeeDocs.docs.map(doc => employeeView(doc, false)),
    ratings: voteDocs.filter(doc => doc.exists).flatMap(flattenVote)
  };
}

async function getHrSnapshot(request) {
  requireHr(request);
  const [employeeDocs, voteDocs] = await Promise.all([employees.get(), votes.get()]);
  return {
    employees: employeeDocs.docs.map(employeeView),
    ratings: voteDocs.docs.flatMap(flattenVote)
  };
}

exports.getEmployeeSnapshot = onCall(getEmployeeSnapshot);
exports.getHrSnapshot = onCall(getHrSnapshot);

exports.createEmployee = onCall(async request => {
  requireHr(request);
  const username = normalizeUsername(request.data.username);
  const nameAr = cleanText(request.data.nameAr || request.data.nameEn, 'Employee name', 120);
  const nameEn = cleanText(request.data.nameEn || request.data.nameAr, 'Employee name', 120);
  const password = request.data.password;
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    throw new HttpsError('invalid-argument', 'Password must be between 12 and 128 characters.');
  }

  const email = `${username}@${process.env.GCLOUD_PROJECT}.firebaseapp.com`;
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
    await employees.doc(user.uid).create({
      username,
      nameAr,
      nameEn,
      createdAt: FieldValue.serverTimestamp()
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
  if (user.token.hr === true) throw new HttpsError('permission-denied', 'HR accounts cannot submit employee ratings.');
  const monthIndex = request.data.monthIndex;
  const entries = request.data.entries;
  if (!Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11 || !Array.isArray(entries)) {
    throw new HttpsError('invalid-argument', 'A valid month and ratings list are required.');
  }
  const [profile, employeeDocs] = await Promise.all([employees.doc(user.uid).get(), employees.get()]);
  if (!profile.exists) throw new HttpsError('permission-denied', 'Employee account is required.');

  const peers = employeeDocs.docs.filter(doc => doc.id !== user.uid);
  if (entries.length !== peers.length) {
    throw new HttpsError('invalid-argument', 'Submit one rating for every coworker.');
  }
  const peerIds = new Set(peers.map(doc => doc.id));
  const submittedIds = new Set();
  const normalizedEntries = entries.map(entry => {
    if (!entry || !peerIds.has(entry.targetEmployeeId) || submittedIds.has(entry.targetEmployeeId)) {
      throw new HttpsError('invalid-argument', 'Ratings must contain each coworker exactly once.');
    }
    if (!SCORE_VALUES.has(entry.teamwork) || !SCORE_VALUES.has(entry.hardworking)) {
      throw new HttpsError('invalid-argument', 'Each rating must be between 1 and 3.');
    }
    submittedIds.add(entry.targetEmployeeId);
    return {
      targetEmployeeId: entry.targetEmployeeId,
      teamwork: entry.teamwork,
      hardworking: entry.hardworking
    };
  });
  if (submittedIds.size !== peerIds.size) {
    throw new HttpsError('invalid-argument', 'Submit one rating for every coworker.');
  }

  const ref = votes.doc(voteId(user.uid, monthIndex));
  await db.runTransaction(async transaction => {
    const existing = await transaction.get(ref);
    if (existing.exists) throw new HttpsError('already-exists', 'A vote has already been submitted for this month.');
    transaction.create(ref, {
      raterId: user.uid,
      monthIndex,
      entries: normalizedEntries,
      createdAt: FieldValue.serverTimestamp()
    });
  });
  return { submitted: true };
});

exports.resetVote = onCall(async request => {
  requireHr(request);
  const raterId = cleanText(request.data.raterId, 'Employee', 128);
  const monthIndex = request.data.monthIndex;
  if (!Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    throw new HttpsError('invalid-argument', 'A valid month is required.');
  }
  const employee = await employees.doc(raterId).get();
  if (!employee.exists) throw new HttpsError('not-found', 'Employee was not found.');
  await votes.doc(voteId(raterId, monthIndex)).delete();
  return { reset: true };
});

async function commitInChunks(refs, makeOperation) {
  for (let offset = 0; offset < refs.length; offset += 400) {
    const batch = db.batch();
    refs.slice(offset, offset + 400).forEach(ref => makeOperation(batch, ref));
    await batch.commit();
  }
}

exports.deleteEmployee = onCall(async request => {
  requireHr(request);
  const employeeId = cleanText(request.data.employeeId, 'Employee', 128);
  if (employeeId === request.auth.uid) {
    throw new HttpsError('failed-precondition', 'The signed-in HR account cannot be deleted here.');
  }
  const profileRef = employees.doc(employeeId);
  const profile = await profileRef.get();
  if (!profile.exists) throw new HttpsError('not-found', 'Employee was not found.');

  const voteDocs = await votes.get();
  const changedVotes = [];
  voteDocs.docs.forEach(doc => {
    const vote = doc.data();
    if (vote.raterId === employeeId) {
      changedVotes.push({ ref: doc.ref, delete: true });
    } else if (vote.entries.some(entry => entry.targetEmployeeId === employeeId)) {
      const entries = vote.entries.filter(entry => entry.targetEmployeeId !== employeeId);
      changedVotes.push({ ref: doc.ref, delete: entries.length === 0, entries });
    }
  });
  await commitInChunks(changedVotes, (batch, item) => {
    if (item.delete) batch.delete(item.ref);
    else batch.update(item.ref, { entries: item.entries });
  });
  await profileRef.delete();
  await auth.deleteUser(employeeId);
  return { deleted: true };
});

exports.clearAllData = onCall(async request => {
  requireHr(request);
  const [employeeDocs, voteDocs] = await Promise.all([employees.get(), votes.get()]);
  await commitInChunks(employeeDocs.docs.map(doc => doc.ref), (batch, ref) => batch.delete(ref));
  await commitInChunks(voteDocs.docs.map(doc => doc.ref), (batch, ref) => batch.delete(ref));
  const employeeIds = employeeDocs.docs.map(doc => doc.id).filter(uid => uid !== request.auth.uid);
  for (let offset = 0; offset < employeeIds.length; offset += 1000) {
    await auth.deleteUsers(employeeIds.slice(offset, offset + 1000));
  }
  return { cleared: true };
});

exports.dailyFirestoreBackup = onSchedule({
  schedule: 'every day 02:00',
  timeZone: 'UTC',
  retryCount: 3,
  timeoutSeconds: 540,
  memory: '1GiB'
}, async () => {
  const bucketName = process.env.BACKUP_BUCKET;
  const projectId = process.env.GCLOUD_PROJECT;
  if (!bucketName || !projectId) {
    throw new Error('BACKUP_BUCKET and GCLOUD_PROJECT must be configured for scheduled backups.');
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const prefix = `gs://${bucketName}/firestore/${timestamp}`;
  const adminClient = new v1.FirestoreAdminClient();
  const [operation] = await adminClient.exportDocuments({
    name: `projects/${projectId}/databases/(default)`,
    outputUriPrefix: prefix
  });
  await operation.promise();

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

  await storage.bucket(bucketName).file(`auth-inventory/${timestamp}.json`).save(
    JSON.stringify(authInventory),
    { contentType: 'application/json', resumable: false, metadata: { cacheControl: 'no-store' } }
  );
  console.log(`Completed Firestore export and Auth inventory at ${prefix}.`);
});
