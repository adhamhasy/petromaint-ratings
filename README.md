# Petromaint Ratings

Monthly rating website where workers sign in with accounts stored in Realtime Database and rate a list of names added by Management on Hardworking only. Management accounts still use Firebase Authentication. The site is designed to run on Firebase's free Spark plan and GitHub Pages.

## Test the website

After the first successful GitHub Pages deployment, the site will be available at:

<https://adhamhasy.github.io/petromaint-ratings/>

- Employee portal: open the link above.
- Management dashboard: open [`management.html`](https://adhamhasy.github.io/petromaint-ratings/management.html).

Management login requires Firebase Email/Password Authentication and an Auth UID allowlisted in `managers/UID`. Workers use simple username/password records in Realtime Database. Follow [FIREBASE_SETUP.md](FIREBASE_SETUP.md) to configure Firebase.

GitHub Pages publishes only the current site files. It does not publish credentials or database contents. The `functions/` folder contains the previous paid-backend implementation and is not used by this version.

## Names list

Workers rate names added by Management. Management can upload a `.txt` file on the Management page ("Names Workers Rate"), one name per line, optionally `Arabic | English`, or add names individually. See `names.example.txt`. Uploading again replaces the list; names that stay keep their votes. Tick "Also delete all existing votes" only when a full reset is intended.

## Manager account

Management signs in through Firebase Authentication; only Auth UIDs explicitly listed under `managers/` can open the dashboard. Create and authorize the first manager in Firebase Console as described in [FIREBASE_SETUP.md](FIREBASE_SETUP.md). Add workers in the dashboard by entering their names, username, and password. “Remember this device” uses Firebase Auth persistence for Management.

**Security warning:** worker login records and ratings use public Realtime Database access because workers do not use Firebase Auth. Password hashes are visible and ratings can be read, altered, or submitted by anyone. Do not use this setup for confidential or consequential evaluations.
