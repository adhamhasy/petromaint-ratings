# Petromaint Ratings

Monthly rating website where employees rate a list of names (uploaded as a txt by Management) with Firebase Authentication, Realtime Database, and scheduled private backups.

## Test the website

After the first successful GitHub Pages deployment, the site will be available at:

<https://adhamhasy.github.io/petromaint-ratings/>

- Employee portal: open the link above.
- Management dashboard: open [`management.html`](https://adhamhasy.github.io/petromaint-ratings/management.html).

The public Firebase web configuration and Cloudflare Turnstile site key belong in `firebase-config.js`. A working login also requires the Turnstile secret in Firebase Functions Secret Manager, the Realtime Database, rules, Management account/claim, and employee accounts to be configured and deployed. See [FIREBASE_SETUP.md](FIREBASE_SETUP.md). Until then, the pages can be previewed, but login and data operations fail closed.

GitHub Pages publishes only the current site files. It does not publish the Cloud Functions, credentials, or old browser-only copies.

## Names list

Workers no longer rate each other. Management uploads a `.txt` file on the Management page ("Names Workers Rate"), one name per line, optionally `Arabic | English`. See `names.example.txt`. Uploading again replaces the list; names that stay keep their votes. Tick "Also delete all existing votes" the first time, because older votes were for coworkers. Deploy the updated functions (`firebase deploy --only functions`) for this to work.

## Manager account

The manager login is stored in the Realtime Database (`manager`: username plus a salted scrypt hash, never the plain password). First login is `he` / `he`, created automatically, and the dashboard warns until it is changed. Change the username and password in the "Management login" card. After 5 wrong tries the server locks manager login for 15 minutes. The Cloud Functions service account needs the **Service Account Token Creator** role so the server can issue the login token:

```sh
gcloud iam service-accounts add-iam-policy-binding PROJECT_NUMBER-compute@developer.gserviceaccount.com \
  --member="serviceAccount:PROJECT_NUMBER-compute@developer.gserviceaccount.com" \
  --role="roles/iam.serviceAccountTokenCreator"
```
