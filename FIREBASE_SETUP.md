# Firebase setup and recovery

The app's employee accounts and ratings are stored in Firestore. Firebase Authentication handles passwords; passwords are never stored in Firestore or returned to the dashboard. All data operations are callable Cloud Functions, and direct client access to Firestore and Storage is denied by rules.

## Create and configure a Firebase project

1. Create a Firebase project and register a Web app. Enable **Authentication → Email/Password**, set the password policy to require at least 12 characters, and create a **Cloud Firestore** database in production mode.
2. Copy the Web app config from **Project settings → Your apps** into `firebase-config.js`. This browser config is public; do not put service-account keys in the project. Add the live website hostname under **Authentication → Settings → Authorized domains**.
3. Install the Firebase CLI, sign in with an account that administers the project, and select the project:

   ```sh
   npm install -g firebase-tools
   firebase login
   firebase use --add
   ```

4. Create a private Google Cloud Storage bucket for backups in the same project/region (for example `PROJECT_ID-petromaint-backups`). Enable uniform bucket-level access and public access prevention. Set `BACKUP_BUCKET` in `functions/.env.PROJECT_ID` to the bucket name, without `gs://`.
5. Grant the Cloud Functions runtime service account `roles/firebaseauth.admin`, `roles/datastore.user`, and `roles/datastore.importExportAdmin` on the project, plus `roles/storage.objectAdmin` on the backup bucket. Identify the deployed Functions runtime service account in Google Cloud; grant bucket access only on the private backup bucket.
6. Deploy the Firebase backend. The GitHub Actions workflow publishes only the current static-site files to GitHub Pages; it excludes the legacy browser-only copies and the Cloud Functions:

   ```sh
   cd functions && npm install && npm run check && cd ..
   firebase deploy --only firestore:rules,storage,functions
   ```

   Scheduled functions require the Blaze billing plan. Configure billing alerts and budget limits in Google Cloud Billing.
   In **Authentication → Settings → Authorized domains**, add `adhamhasy.github.io`.
7. Create the first HR login in **Authentication → Users** using username `hr` and email `hr@PROJECT_ID.firebaseapp.com`. Set a strong, unique password. Copy its UID, then grant the HR custom claim from a trusted administrator workstation:

   ```sh
   gcloud auth application-default login
   cd functions && npm install
   node scripts/set-hr-claim.js FIREBASE_AUTH_UID
   ```

   The account must sign out and sign in again for its ID token to include the new claim. Do not grant the HR claim from browser code.
8. Before publishing over the old app, use its HR dashboard's **Export JSON** on every browser that contains data and store those files encrypted with restricted access. The old export contains employee passwords in plain text, so treat it as highly sensitive and securely remove it after an approved migration. The old app's `localStorage` is per-browser; no automatic import is included here. Keep the existing site and those exports intact until the organization has decided how to recreate accounts and migrate ratings. Never copy old plaintext passwords into Firestore or send them in email/chat.

## Backups

The `dailyFirestoreBackup` scheduled function exports Firestore once per day to the private bucket and records a dated export prefix. `functions/.env.PROJECT_ID` must define `BACKUP_BUCKET`; deployment/runtime fails visibly if it is missing or the export fails. Apply a 90-day object lifecycle rule to the bucket and monitor Cloud Scheduler and function failures:

```sh
gcloud storage buckets update gs://PROJECT_ID-petromaint-backups \
  --lifecycle-file=backup-lifecycle.json
```

The bucket lifecycle policy is provided in `backup-lifecycle.json`. A Firestore export does not include Firebase Authentication credentials. The scheduled job also saves a private inventory of account IDs, emails, disabled status, and custom claims, but it does not back up passwords. After an Auth recovery, recreate/reset passwords and reapply HR claims from a trusted administrator account. Restore an export with `gcloud firestore import gs://BUCKET/EXPORT_PREFIX` after verifying the target project and data.

Perform a restore drill at least quarterly in a separate non-production project. Backups are only useful if the export succeeds and a restore has been tested. Configure Cloud Monitoring alerts for failed scheduled exports and review backup retention/costs.

## Security notes

- Firestore rules deny all direct client reads and writes. Functions verify Firebase Authentication and enforce the HR custom claim for administrative operations.
- Ratings are written server-side in a transaction, one immutable vote document per employee/month. HR reset is a separate privileged function.
- Keep HR access limited, require MFA for Google/Firebase administrators, and use unique employee passwords. Never add Admin SDK credentials to the website or commit them.
- Firebase Web API keys are public identifiers, not authorization controls. Keep the production Firebase Auth authorized domains restricted to the real app domains.
- HTTPS is provided by GitHub Pages. The `_headers` file is for static hosts that support it; GitHub Pages does not apply custom response headers from this file. Review hosting CSP/security-header support before moving to another host.
