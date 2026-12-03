# Firebase Realtime Database setup and recovery

The application uses **Firebase Realtime Database as its only application database**. Firebase Authentication handles sign-in. Callable Cloud Functions validate every read/write and use the Admin SDK for Realtime Database operations. Scheduled backups are gzip-compressed JSON files in a separate private Google Cloud Storage bucket.

## Create and configure Firebase

1. Create a Firebase project and register a Web app. Enable **Authentication → Email/Password** and set a password policy of at least 12 characters. Create a **Realtime Database** in the production region you intend to use.
2. Copy the Web app config from **Project settings → Your apps** into `firebase-config.js`. This browser config is public; do not put service-account keys in the project. Add `adhamhasy.github.io` under **Authentication → Settings → Authorized domains**.
3. In Cloudflare, create a **Turnstile** widget for hostname `adhamhasy.github.io` using Managed mode. Put its **site key** in `firebase-config.js` as `PETROMAINT_TURNSTILE_SITE_KEY`. Keep the corresponding secret for the Firebase setup step; never put it in a browser file or repository.
4. Install the Firebase CLI, sign in, and select the new project:

   ```sh
   npm install -g firebase-tools
   firebase login
   firebase use --add
   ```

5. Add the Turnstile secret to Firebase Functions Secret Manager. The CLI prompts for the value; do not put it in the command line:

   ```sh
   firebase functions:secrets:set TURNSTILE_SECRET_KEY
   ```

   The deployed callable verifies the single-use token with Cloudflare Siteverify and checks the `login` action and `adhamhasy.github.io` hostname before the app signs in. If the site key or secret is missing, login fails closed.
6. In Firebase Console → Realtime Database, copy the database URL. Create `functions/.env.PROJECT_ID` containing:

   ```dotenv
   DATABASE_URL=https://PROJECT_ID-default-rtdb.REGION.firebasedatabase.app
   BACKUP_BUCKET=PROJECT_ID-petromaint-backups
   TURNSTILE_HOSTNAMES=adhamhasy.github.io
   ```

   Use the exact URL shown in the console. Older instances may use the `PROJECT_ID.firebaseio.com` domain.
7. Create the private `PROJECT_ID-petromaint-backups` Cloud Storage bucket. Enable uniform bucket-level access and public access prevention. Grant the Cloud Functions runtime service account `roles/firebasedatabase.admin` and `roles/firebaseauth.admin` in the project, plus `roles/storage.objectAdmin` on this private bucket. Never grant public access.
8. Deploy the Firebase backend. GitHub Actions separately publishes the public site; it does not deploy Functions:

   ```sh
   cd functions && npm install && npm run check && cd ..
   firebase deploy --only database,functions
   ```

   Scheduled backups require the Blaze billing plan. Configure billing budgets and alerts. For a live project, verify the site URL and database URL in Firebase Console.
9. Create the Management sign-in in **Authentication → Users**. Use the chosen Management username and the corresponding email `USERNAME@PROJECT_ID.firebaseapp.com`; use a unique strong password. Copy the user's Auth UID. From a trusted administrator workstation, grant the Management role:

   ```sh
   gcloud auth application-default login
   cd functions && npm install
   node scripts/set-management-claim.js FIREBASE_AUTH_UID
   ```

   The Management account signs out and signs in again for its ID token to include the new claim. Never grant the claim from browser code. Create employee accounts from the Management dashboard using unique usernames and passwords of at least 12 characters.
10. The old browser-only app stored separate data in each user's browser. Before replacing it, use its old dashboard to export JSON from each browser that contains data and store the files encrypted with restricted access. Those files include plaintext passwords: do not upload them to this repository, email/chat them, or import old passwords. There is no automatic import; retain the exports until an approved data migration is complete, then securely remove them.

## Security

- `database.rules.json` denies all direct client database reads and writes. The callable functions authenticate users, check the `management` custom claim for admin actions, and validate employee IDs, score values, and monthly vote uniqueness.
- Passwords are handled by Firebase Authentication and never stored in Realtime Database or displayed in the dashboard.
- Keep Management access limited, require MFA for project administrators, restrict Firebase Auth authorized domains, and never commit service-account credentials.
- Browser Firebase configuration is public and is not an authorization mechanism. Cloud Functions and database rules enforce access.
- The visible Turnstile challenge is not trusted by itself: the login functions submit its token to Cloudflare Siteverify, check the widget action/hostname, and reject expired or reused tokens before signing in. The Turnstile secret remains in Firebase Functions Secret Manager.
- GitHub Pages serves the static site over HTTPS. Its deployment artifact excludes legacy browser-only pages and backend credentials.

## Backups and recovery

`dailyRealtimeDatabaseBackup` runs daily at 02:00 UTC. It stores a compressed Realtime Database JSON snapshot and an Auth account/role inventory in the private bucket. The inventory does not include passwords. Set a 90-day retention lifecycle:

```sh
gcloud storage buckets update gs://PROJECT_ID-petromaint-backups \
  --lifecycle-file=backup-lifecycle.json
```

Monitor Cloud Scheduler and Function failures. Perform a restore drill at least quarterly in a separate non-production Firebase project.

To restore after downloading a snapshot, decompress it and review the target project before replacing the database:

```sh
gcloud storage cp gs://PROJECT_ID-petromaint-backups/realtime-database/TIMESTAMP/database.json .
gzip -d database.json
firebase database:set / database.json --project TARGET_PROJECT_ID
```

The restore replaces data at `/`; do not run it against production without an approved recovery plan. Firebase Authentication passwords cannot be recovered from backups; reset passwords and reapply Management claims using a trusted administrator account.
