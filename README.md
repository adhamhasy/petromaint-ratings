# Petromaint Ratings

Monthly employee peer-rating website with Firebase Authentication, Realtime Database, and scheduled private backups.

## Test the website

After the first successful GitHub Pages deployment, the site will be available at:

<https://adhamhasy.github.io/petromaint-ratings/>

- Employee portal: open the link above.
- Management dashboard: open [`management.html`](https://adhamhasy.github.io/petromaint-ratings/management.html).

The public Firebase web configuration and Cloudflare Turnstile site key belong in `firebase-config.js`. A working login also requires the Turnstile secret in Firebase Functions Secret Manager, the Realtime Database, rules, Management account/claim, and employee accounts to be configured and deployed. See [FIREBASE_SETUP.md](FIREBASE_SETUP.md). Until then, the pages can be previewed, but login and data operations fail closed.

GitHub Pages publishes only the current site files. It does not publish the Cloud Functions, credentials, or old browser-only copies.
