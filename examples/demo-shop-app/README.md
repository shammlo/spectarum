# Demo: the store's app for its customers

A small [Expo](https://expo.dev) app over the [demo API](../demo-api)'s customer side,
`/api/customer/v1`. With the backend and the [dashboard](../demo-web-react) it is one product, and one
project tests all three: [examples/demo-qa](../demo-qa), whose [mobile/](../demo-qa/mobile) folder has
this app's suites.

- **Shop**: what is on sale, searched as you type, and each product's screen, also opened by
  `spectarum-shop://app/products/<id>`.
- **Basket**: what was picked, with a Remove for each, and where to send it. The API checks the address too.
- **Orders**: the signed-in customer's own, narrowed by status; `/orders` and `/orders/<id>` as links.
- **Account**: signing in, signing up, signing out.

The app says who it is, `SpectarumStore-App/2.0.0`, in its user agent (from `version` in `app.json`): the
API marks its orders as placed in the app, and turns a version it no longer serves away.

The [React Native](../demo-mobile-rn) and [Flutter](../demo-mobile-flutter) demos are another thing: every
kind of form field, in one app each.

## Run it

From the repository's root, with the Android SDK and Appium installed (the script says what is missing):

```bash
pnpm mobile shop                             # builds the APK once, starts an emulator, runs the suites
pnpm mobile shop --only basket --keep-emulator
pnpm mobile shop --rebuild                   # after changing the app
```

It runs the demo API on port 4010, which the emulator reaches as `10.0.2.2`. `EXPO_PUBLIC_API_URL`, set
before the build, points the app elsewhere.
