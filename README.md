# Petromaint Ratings

Monthly rating website where employees rate a list of names uploaded by Management. It uses Firebase Authentication and Realtime Database directly, with database rules for access control. The site is designed to run on Firebase's free Spark plan and GitHub Pages.

## Test the website

After the first successful GitHub Pages deployment, the site will be available at:

<https://adhamhasy.github.io/petromaint-ratings/>

- Employee portal: open the link above.
- Management dashboard: open [`management.html`](https://adhamhasy.github.io/petromaint-ratings/management.html).

Login requires Firebase Email/Password Authentication, the Realtime Database rules, and a Management Auth account allowlisted in `managers/UID`. Follow [FIREBASE_SETUP.md](FIREBASE_SETUP.md) to configure these in Firebase Console. No Turnstile secret or Cloud Functions deployment is used.

GitHub Pages publishes only the current site files. It does not publish credentials or database contents. The `functions/` folder contains the previous paid-backend implementation and is not used by this version.

## Names list

Workers no longer rate each other. Management uploads a `.txt` file on the Management page ("Names Workers Rate"), one name per line, optionally `Arabic | English`. See `names.example.txt`. Uploading again replaces the list; names that stay keep their votes. Tick "Also delete all existing votes" the first time, because older votes were for coworkers.

## Manager account

Management signs in through Firebase Authentication, just like an employee, but only Auth UIDs explicitly listed under `managers/` can open the dashboard. Create and authorize the first manager in Firebase Console as described in [FIREBASE_SETUP.md](FIREBASE_SETUP.md). Employee Auth accounts must also be created in Firebase Console, then linked in the dashboard. The dashboard can change the manager's username and password. “Remember this device” uses Firebase Auth persistence on that browser.
