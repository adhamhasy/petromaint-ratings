# Firebase Free-Plan Setup

The site uses Firebase Authentication and Realtime Database directly from the browser. It does not need Cloud Functions, Turnstile, a secret key, or a billing plan. GitHub Pages hosts the public files.

## One-Time Firebase Setup

1. In Firebase Console, open project `aasah-d868b`. Confirm **Authentication → Sign-in method → Email/Password** is enabled, and add `adhamhasy.github.io` under **Authentication → Settings → Authorized domains**.
2. Keep the existing Firebase web configuration in `firebase-config.js`. It is public and is not an authorization secret.
3. Open **Realtime Database → Rules**. Replace the rules with the contents of `database.rules.json` and publish them. These rules restrict employees to their own profile and votes; only explicitly listed managers can read reports or administer data.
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
6. Existing employee Auth accounts and their `employees`, `names`, and `votes` data can remain in place. The previous database-stored `manager` username/password is no longer used. Create a replacement Management Auth account and allowlist it as above.
7. To add an employee, create an Email/Password user in **Authentication → Users → Add user**. Use `USERNAME@aasah-d868b.firebaseapp.com` as the email and a strong password of at least 12 characters. Copy the new UID, then sign in to Management and link that UID with the employee's username and names. Employees can sign in with either their username or full Firebase email. The browser cannot safely create another user's Auth account without a trusted backend.
8. The existing GitHub Pages workflow publishes the site when changes are pushed to `main`. No Firebase backend deployment is required.

## Security And Limits

- The database rules—not hidden browser code—protect employee profiles, names, manager actions, and votes. Do not grant public database access or allow browser writes to `managers`.
- Management access is determined by the Auth UID stored as `managers/UID: true`. Remove or change that value in the Firebase Console to revoke or grant access.
- Firebase Auth handles passwords. The app does not store passwords in Realtime Database. Use unique strong passwords and limit who can edit the Firebase project.
- This version has no CAPTCHA. Firebase Authentication and the database rules still enforce account access and data permissions, but there is less protection against automated login attempts.
- Firebase's browser Auth SDK cannot restrict account registration to Management. Create employee Auth users in Firebase Console, not from an untrusted public sign-up form. Unlinked Auth users cannot access employee data, but public Auth account creation may still allow username squatting or consume project quotas.
- On the free Firebase Spark plan, Firebase quotas and product limits apply. Check current usage in Firebase Console; do not enable billing if you require a hard no-payment setup.
- Management can remove employee profiles and votes, which blocks app access. Firebase Auth does not let a browser delete another user's Auth account, so the orphaned sign-in account remains until removed manually in **Authentication → Users**.
- Scheduled private backups require Cloud Functions and billing, so they are not used here. Export a JSON backup from the Management dashboard regularly and store it privately. Firebase Console can import a reviewed JSON backup if restoration is needed.
- The Turnstile site key and secret are no longer used. Rotate the secret that was previously shared before re-enabling it anywhere.
