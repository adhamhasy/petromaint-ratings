# Firebase Free-Plan Setup

The site uses Firebase Authentication and Realtime Database directly from the browser. It does not need Cloud Functions, Turnstile, a secret key, or a billing plan. GitHub Pages hosts the public files.

## One-Time Firebase Setup

1. In Firebase Console, open project `aasah-d868b`. Confirm **Authentication → Sign-in method → Email/Password** is enabled, and add `adhamhasy.github.io` under **Authentication → Settings → Authorized domains**.
2. Keep the existing Firebase web configuration in `firebase-config.js`. It is public and is not an authorization secret.
3. Open **Realtime Database → Rules**. Replace the rules with the contents of `database.rules.json` and publish them. **Important:** because workers do not use Firebase Authentication, the rules allow public reads of worker records, names, and ratings, and public writes to ratings. Anyone can inspect worker password hashes, impersonate workers, and change or submit ratings. Use this only if that exposure is acceptable.
4. Create a new Management account at **Authentication → Users → Add user**. Use a username and the corresponding email `USERNAME@aasah-d868b.firebaseapp.com`, with a strong password of at least 12 characters. Copy the new user's **UID**.
5. In **Realtime Database → Data**, add a boolean `true` value at `managers/UID` (replace `UID` with the copied value). For example, the data shape is:

   ```json
   {
     "managers": {
       "PASTE_AUTH_UID_HERE": true
     }
   }
   ```

   The console owner can edit this allowlist; browser users cannot. Management can sign in with either the username or the full Firebase email and password from step 4.
6. Existing employee Auth accounts are no longer used for worker sign-in. Their old database profiles remain until removed; add each worker again through Management with a username and password. The previous database-stored `manager` username/password is no longer used.
7. To add a worker, sign in to Management and enter their Arabic/English name, username, and password. This saves the worker record directly in Realtime Database; workers sign in with username and password. Add rated people either by uploading a `.txt` file (`Arabic | English` or one name per line) or by using the individual add-name form.
8. The existing GitHub Pages workflow publishes the site when changes are pushed to `main`. No Firebase backend deployment is required.

## Security And Limits

- Manager records remain restricted: do not grant public access or allow browser writes to `managers`. Worker records and votes are intentionally public in this version to support password-based worker sign-in without Firebase Auth; they are not confidential or tamper-resistant.
- Management access is determined by the Auth UID stored as `managers/UID: true`. Remove or change that value in the Firebase Console to revoke or grant access.
- Firebase Auth handles Management passwords. Worker passwords are hashed in the browser with a random salt, but the hashes are public and can be attacked offline. This is not a secure authentication system.
- This version has no CAPTCHA. Firebase Authentication protects Management login only; worker sign-in uses public database records and has no trustworthy identity verification.
- Anyone can read worker records and ratings, impersonate a worker, submit or change ratings, or delete ratings. Do not use this setup for confidential or consequential evaluations.
- On the free Firebase Spark plan, Firebase quotas and product limits apply. Check current usage in Firebase Console; do not enable billing if you require a hard no-payment setup.
- Management can remove worker profiles and their votes from the dashboard. Old Firebase Auth worker accounts are independent and must be removed manually in **Authentication → Users** if no longer needed.
- Scheduled private backups require Cloud Functions and billing, so they are not used here. Export a JSON backup from the Management dashboard regularly and store it privately. Firebase Console can import a reviewed JSON backup if restoration is needed.
- The Turnstile site key and secret are no longer used. Rotate the secret that was previously shared before re-enabling it anywhere.
