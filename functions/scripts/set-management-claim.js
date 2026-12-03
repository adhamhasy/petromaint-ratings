'use strict';

const { applicationDefault, initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');

async function main() {
  const uid = process.argv[2];
  if (!uid) {
    throw new Error('Usage: node functions/scripts/set-management-claim.js <Firebase-Auth-UID>');
  }

  initializeApp({ credential: applicationDefault() });
  const user = await getAuth().getUser(uid);
  await getAuth().setCustomUserClaims(uid, {
    ...(user.customClaims || {}),
    management: true
  });
  console.log(`Granted the Management role to ${user.email || uid}. Have the user sign in again.`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
