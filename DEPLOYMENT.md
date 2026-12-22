# HealthHub → Native App: Step-by-Step Runbook

Goal: take the existing HealthHub web app (index.html/app.js/config.js/styles.css)
and ship it as a real iOS + Android app, as a learning project — not for revenue.

This file assumes zero prior native-dev experience. Follow it top to bottom.
Everything below was prepared in a sandbox with no internet access for package
installs, so steps marked **[RUN LOCALLY]** must be run on your own computer,
where npm/Xcode/Android Studio actually exist.

---

## Phase 0 — What you need before starting

- **A computer** (Mac, Windows, or Linux) with [Node.js](https://nodejs.org) installed (v18+).
- **For iOS specifically: a Mac with Xcode.** This is non-negotiable — Apple only
  lets you build/sign iOS apps on macOS. If you don't have a Mac, options are:
  (a) borrow one, (b) a cloud Mac CI service (e.g. Codemagic's free tier can
  build + even submit to TestFlight without you owning a Mac), or (c) skip iOS
  for now and do Android first (works fine on Windows/Linux).
- **For Android: Android Studio** (free, runs on Windows/Mac/Linux) — it bundles
  the Android SDK you need.
- Your existing GitHub repo (`Sanjaykkukreja/healthhub`) cloned locally.

---

## Phase 1 — Turn the site into a Capacitor project **[RUN LOCALLY]**

This repo already has `package.json` and `capacitor.config.json`. The `www/`
folder that goes into the app is generated from the live site files each time
you run `npm run sync`, so always use that instead of `npx cap sync`. Run, in the repo root:

```bash
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios @capacitor/local-notifications
npm run build:web
npx cap add android
npx cap add ios
npm run sync
```

This generates `android/` and `ios/` folders — real native projects. You'll see
Gradle files and an Xcode project appear. This is the moment it stops being
"just a website." Note: `cap add ios` itself doesn't need a Mac — it's just
Capacitor's CLI copying a template project via npm, which runs fine on
Windows/Linux. Only *opening/building* that project needs Xcode-on-a-Mac,
which the CI setup in Phase 1.5 below works around.

**Commit `android/` and `ios/` to git once generated** — don't `.gitignore`
them. Capacitor projects are meant to be checked into source control and
edited directly (that's where the share-sheet native code in Phase 3 lives);
regenerating them from scratch would wipe that out.

```bash
git add android ios package.json package-lock.json capacitor.config.json
git commit -m "Add native Android/iOS projects via Capacitor"
```

**Important architecture note:** your app currently calls Supabase and the
Claude-proxy Edge Function directly over HTTPS from `config.js` — that keeps
working unchanged inside a Capacitor shell, since it's just a web view making
normal network calls. Nothing about your backend needs to change for this phase.

---

## Phase 1.5 — CI, so iOS builds without you owning a Mac

This repo includes `codemagic.yaml`, pre-configured with an Android workflow
and an iOS workflow. Once Phase 1's `android/`/`ios/` folders are committed:

1. Sign up at [codemagic.io](https://codemagic.io) with your GitHub login
   (free tier is enough to start — a few hundred build minutes/month).
2. "Add application" → pick `Sanjaykkukreja/healthhub` → it auto-detects
   `codemagic.yaml`.
3. Push to the `capacitor-wrap` branch (or `main`) and it builds both an
   Android debug APK and an iOS simulator build — unsigned, just to prove the
   pipeline works end-to-end without a Mac in sight.
4. Real device/App Store builds need code signing: once you have an Apple
   Developer account (Phase 5), add your certificate + provisioning profile
   in Codemagic's UI under the iOS workflow's signing settings, and it builds
   signed, installable, submittable IPAs from there — entirely in the cloud.

This is the actual workaround for "no Mac": Codemagic rents you Mac build time
by the minute instead of you owning the hardware.

---

## Phase 2 — Run it on your own device first (no store involved yet)

**Android:**
```bash
npx cap open android
```
Opens Android Studio. Plug your Android phone in (USB debugging on), hit Run.
No developer account needed for this step — this is just "install my own app
on my own phone," same as installing any app, except Studio does the signing
for you with a debug key.

**iOS (needs the Mac):**
```bash
npx cap open ios
```
Opens Xcode. Select your iPhone as the target device, hit Run. Xcode will ask
you to sign in with your Apple ID (free account is enough for this step — you
can run your own app on your own phone for 7 days at a time without paying
anything). This is where you'll first see the Share Sheet / folder code below
actually working on a real phone.

Do this step before spending a rupee on developer accounts. Confirm the wrapped
app behaves identically to the website first.

---

## Phase 3 — Auto-capture: receive files from WhatsApp/Mail/Files (the "share sheet" feature)

This is the fix you specifically asked for earlier, and native wrapping is what
finally makes it possible — a pure website can never appear in another app's
Share menu.

### Android (simpler — do this first)

After `cap add android` has run, edit
`android/app/src/main/AndroidManifest.xml`. Inside the `<activity>` block for
`MainActivity` (the one that already has the `MAIN`/`LAUNCHER` intent-filter),
add a second intent-filter:

```xml
<intent-filter>
    <action android:name="android.intent.action.SEND" />
    <category android:name="android.intent.category.DEFAULT" />
    <data android:mimeType="image/*" />
</intent-filter>
<intent-filter>
    <action android:name="android.intent.action.SEND" />
    <category android:name="android.intent.category.DEFAULT" />
    <data android:mimeType="application/pdf" />
</intent-filter>
<intent-filter>
    <action android:name="android.intent.action.SEND_MULTIPLE" />
    <category android:name="android.intent.category.DEFAULT" />
    <data android:mimeType="image/*" />
</intent-filter>
```

This alone makes "HealthHub" show up in Android's Share menu from WhatsApp,
Gmail, Files, etc. To actually *receive* the shared file inside your JS code,
add a small custom Capacitor plugin — create
`android/app/src/main/java/com/sanjaykukreja/healthhub/ShareReceiverPlugin.java`:

```java
package com.sanjaykukreja.healthhub;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ShareReceiver")
public class ShareReceiverPlugin extends Plugin {
    @PluginMethod
    public void getSharedFile(PluginCall call) {
        Intent intent = getActivity().getIntent();
        String action = intent.getAction();
        JSObject ret = new JSObject();
        if (Intent.ACTION_SEND.equals(action) && intent.getType() != null) {
            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            ret.put("uri", uri != null ? uri.toString() : null);
            ret.put("mimeType", intent.getType());
        }
        call.resolve(ret);
    }
}
```

Register it in `MainActivity.java` (`registerPlugin(ShareReceiverPlugin.class);`
before `super.onCreate()`), then from `app.js`, on app load, call
`Capacitor.Plugins.ShareReceiver.getSharedFile()` and — if a `uri` comes back —
feed it straight into your existing `handlePickedFile()` upload flow instead of
waiting for the file picker.

### iOS (needs a real native Share Extension target — do this second, in Xcode)

In Xcode: File → New → Target → **Share Extension**. This creates a second
mini-app bundle that iOS shows in the system Share Sheet. Its `ShareViewController.swift`
needs to write the shared file into an **App Group container** (a shared folder
both your main app and the extension can see — set this up under
Signing & Capabilities → App Groups on both targets), then your main app reads
it from there on next launch via a small native bridge, same pattern as Android
above. This is the part of the whole project that most needs an experienced-dev
sanity check before shipping — share extensions are the fiddliest part of iOS
app development. Budget real time for this one.

---

## Phase 4 — Auto-filing into named device folders

- **Android:** use the `@capacitor/filesystem` plugin's `Directory.Documents`
  for a first pass (no extra permission dialogs), or Storage Access Framework
  (`ACTION_OPEN_DOCUMENT_TREE`) if you want the user to pick a real visible
  folder once, the same way `UIDocumentPickerViewController` works on iOS.
- **iOS:** `UIDocumentPickerViewController(forOpeningContentTypes: [.folder])`
  once, store a security-scoped bookmark, then write renamed files
  (`2026-12-22_Dad_Thyroid_LabReport.pdf`) via `FileManager` — this needs a
  small native Swift plugin too, following the same bridge pattern as the share
  receiver above.
- Both reuse logic you already have: `ext.member`, `ext.category`/`threadTopic`,
  and the record's date are already extracted by your AI prompt — this phase
  is just "write the file where the share-capture phase decided to put it,"
  not a new extraction problem.

---

## Phase 5 — Developer accounts, store listings, and submission

**Decide this before paying for any account.** Google says health apps, "such as
Medical apps", must be published from an *Organization* account, not a personal
one. Apple says apps in regulated fields such as healthcare should come from a
legal entity rather than an individual. HealthHub manages records, medicines and
AI answers about them, so assume both rules apply. An organization account needs
a registered business and a D-U-N-S number. Phases 1–4 need no account at all:
installing the APK on family phones is a complete finish line by itself.

Sources: support.google.com/googleplay/android-developer/answer/10788890 and
Apple App Review Guidelines 5.1.1(ix).

1. Apple Developer Program — $99/yr, apple.com/developer, needs ID verification
   (can take a few days first time).
2. Google Play Console — $25 one-time, play.google.com/console.
3. In App Store Connect / Play Console: create the app record, write the store
   listing, upload screenshots (from your Phase-2 device run).
4. **Privacy work every health app needs, regardless of price:**
   - A hosted privacy policy page (plain static HTML is fine — one more thing
     to publish on GitHub Pages).
   - Apple's "App Privacy" questionnaire (what data you collect, why).
   - Google Play's "Data Safety" form (same idea, different form), plus its
     Health apps declaration.
   - **An AI consent screen**: before the first upload, say that the document is
     sent to Anthropic, and get a clear yes. Apple requires this (5.1.2(i)).
   - **Self-serve account deletion inside the app** — both stores require this
     now; an email request is not enough. Add a "Delete my account" action in
     Settings that calls Supabase to wipe the user's rows and deletes the auth
     user.
5. Submit to TestFlight (iOS) / an Internal Testing track (Android) first —
   invite just your own family as testers before any public review.
6. Only once that's smooth, submit for real review. Read whatever the reviewer
   flags — that feedback is the most concentrated lesson in this whole project.

---

## Phase 6 — The architecture gap a public listing forces you to close

Today, HealthHub is single-tenant: one owner login, multiple family profiles
under it. A store listing means strangers can download and sign up. Before
public release (not before your own TestFlight/Internal testing with family):

- Real self-serve sign-up (Supabase Auth already supports this — it's wiring,
  not a rebuild).
- A password-reset flow tested against the exact "cold free-tier project"
  failure mode you just lived through.
- Per-user metering on the Claude API calls, since every new sign-up shares
  your one Anthropic key today. Even a simple "N free scans/month" counter in
  Supabase is enough to stop a stranger from running up your bill.

---

## Appendix — Strong ideas worth stealing from other apps in this category

Worth considering once the above is stable, roughly in order of how well they
fit what you've already built:

1. **Chat over your own records, with citations** (seen in a couple of
   competitor apps) — "What changed with Dad's creatinine since August?"
   answered from his actual lab history, same honest/grounded tone you already
   use elsewhere, with a tap-through to the source report. This is a natural
   extension of the report-comparison engine you already built.
2. **Apple Health / Google Fit sync for vitals** (BP, weight, glucose, heart
   rate) so numbers appear automatically instead of manual entry — pairs well
   with your age-based milestone engine on the Home page.
3. **Voice capture for quick notes** ("log a meal," "Dad's BP was 130/85
   today") — lower friction than opening a form, and several competitors lead
   with this.
4. **Cross-family drug-interaction / duplicate-medication check** — you
   already have a `medicines` table per member; a simple rule-based or
   AI-assisted pass across everyone's active list before a new one is added is
   a small addition with real safety value.
5. Skip, for now: ABHA/government health-ID integration — real credibility
   boost in the Indian market, but it's its own multi-week integration and
   belongs in a "do we take this public" decision later, not this phase.
