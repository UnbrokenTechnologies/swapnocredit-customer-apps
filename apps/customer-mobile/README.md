# Swapno Credit Customer Mobile App (`apps/customer-mobile`)

Native React Native (Expo SDK 58, TypeScript strict mode) borrower application for **Swapno Credit**, integrated with the existing Swapno Credit Supabase Auth, database, and private storage.

> **Important Scope & View-Only Repayment Policy**
> - Borrowers use this app to register, verify email, submit KYC & loan applications, track review/corrections, and view approved loans, EMI schedules, payment history, and PDF agreements/receipts.
> - **EMI payments are view-only in this version.** Repayments, adjustments, loan approvals, and disbursements are performed exclusively by authorised Swapno Credit staff.
> - Live selfie (front camera) and handwritten signature (rear camera) captures are evidence for human review by staff. Camera-only capture does not constitute certified biometric liveness or a legally certified electronic signature.

---

## 1. Windows PowerShell Setup (Beginner-Friendly)

1. **Install Node.js (LTS v22 or v24 recommended) & Git**:
   ```powershell
   node -v
   npm -v
   git --version
   ```
2. **Install dependencies**:
   ```powershell
   cd D:\swapnocredit-customer-apps\apps\customer-mobile
   npm install
   ```
3. **Configure client-safe environment variables**:
   ```powershell
   Copy-Item .env.example .env
   ```
   Edit `.env` with your **test/staging** Supabase project URL and publishable/anon key:
   - `EXPO_PUBLIC_SUPABASE_URL`
   - `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   Never put `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, or staff credentials in `.env` or the mobile bundle.

---

## 2. Test Supabase Setup, Migrations & Edge Functions

> **Never reset, reseed, or run unreviewed migrations against production.** Always test against local Supabase or a designated staging project first.

1. **Migration order** (apply after `20261228000400_partner_investment_month.sql`):
   1. `supabase/migrations/20261229000100_customer_mobile_core.sql`
   2. `supabase/migrations/20261229000200_customer_mobile_rpcs.sql`
   3. `supabase/migrations/20261229000300_customer_mobile_storage_and_rls.sql`
   ```powershell
   cd D:\swapnocredit-customer-apps
   supabase link --project-ref YOUR_TEST_PROJECT_REF
   supabase db push
   ```
2. **Private storage buckets**:
   - `member-documents` (existing private bucket)
   - `customer-draft-evidence` (created automatically by `20261229000300`, `public = false`, max 300 KB JPEG/PNG)
3. **Deploy Edge Functions**:
   ```powershell
   supabase functions deploy customer-evidence-upload
   supabase functions deploy customer-cleanup-abandoned-drafts
   ```
   Set `CRON_SECRET` in Supabase Edge Function secrets for `customer-cleanup-abandoned-drafts`.
4. **Supabase Auth Redirect URLs**:
   In Supabase Dashboard → Authentication → URL Configuration → Redirect URLs, add:
   - `swapnocredit://auth/callback`
   - `swapnocredit://auth/reset-password`
   Enable email verification so newly registered borrowers confirm their email before applying.

---

## 3. Running, Diagnostics & Tests

```powershell
cd D:\swapnocredit-customer-apps\apps\customer-mobile
npm run typecheck
npm test
npx expo-doctor
```

To run the live Supabase RLS & ownership isolation test against a test project:
```powershell
cd D:\swapnocredit-customer-apps
$env:TEST_SUPABASE_URL="https://YOUR_TEST_PROJECT_REF.supabase.co"
$env:TEST_SUPABASE_ANON_KEY="YOUR_TEST_ANON_KEY"
$env:TEST_SUPABASE_SERVICE_ROLE_KEY="YOUR_TEST_SERVICE_ROLE_KEY"
node tests/supabase-rls-integration.mjs
```

---

## 4. Development Builds, Android Preview APK & Release Builds

Expo Go does not include custom native permission trimming or full custom dev-client config. Use an **Expo development build** or **preview APK**.

### Option A: Local Android APK Build (Windows PowerShell + Android SDK + JDK 17/22)
1. Ensure `JAVA_HOME` and `ANDROID_HOME` (`C:\Android\Sdk`) are set.
2. Generate native project and build Debug/Preview APK or Release AAB:
   ```powershell
   cd D:\swapnocredit-customer-apps\apps\customer-mobile
   npx expo prebuild --platform android
   cd android
   .\gradlew.bat assembleRelease '-PreactNativeArchitectures=armeabi-v7a,arm64-v8a'
   ```
   Install on a physical Android phone connected via USB debugging (`adb devices`):
   ```powershell
   adb install -r app\build\outputs\apk\release\app-release.apk
   ```
   For an Android Play Store AAB:
   ```powershell
   .\gradlew.bat bundleRelease
   ```
   *(Configure a release keystore in `android/app/build.gradle` before Play Store upload; never commit `.jks` / `.keystore` files.)*

### Option B: EAS Build Profiles (`eas.json`)
```powershell
cd D:\swapnocredit-customer-apps\apps\customer-mobile
npx eas-cli@latest build --profile development --platform android
npx eas-cli@latest build --profile preview --platform android
npx eas-cli@latest build --profile production --platform android
```

### iOS Prerequisites & TestFlight
- Building/signing for iOS requires macOS with Xcode 16+ (or EAS Build cloud runners) and an active Apple Developer account.
- Run:
  ```powershell
  npx eas-cli@latest build --profile production --platform ios
  ```

---

## 5. Rollback Guidance
- Mobile app updates are additive. If rolling back the database changes on a test environment:
  - Revoke any `customer_member_links` entries or revert client app rollout first.
  - Existing web `loan_applications`, `loans`, `loan_emi_schedule`, `loan_payments`, `loan_processing_fees`, and `partner_*` tables remain untouched by mobile-specific tables.

---

## 6. সংক্ষিপ্ত বাংলা নির্দেশিকা (Bengali Quick-Start)

১. **সফটওয়্যার প্রস্তুতি**: কম্পিউটারে Node.js (v22+) এবং Git ইনস্টল করুন।
২. **প্যাকেজ ইনস্টল ও কনফিগারেশন**:
   ```powershell
   cd D:\swapnocredit-customer-apps\apps\customer-mobile
   npm install
   Copy-Item .env.example .env
   ```
   `.env` ফাইলে আপনার টেস্ট Supabase প্রজেক্টের `EXPO_PUBLIC_SUPABASE_URL` এবং `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` বসান।
৩. **ডাটাবেস মাইগ্রেশন ও ফাংশন**:
   `supabase/migrations/` ফোল্ডারের ৩টি নতুন SQL ফাইল ক্রমানুসারে (`20261229000100`, `20261229000200`, `20261229000300`) টেস্ট প্রজেক্টে প্রয়োগ করুন এবং `customer-evidence-upload` Edge Function ডিপ্লয় করুন।
৪. **পরীক্ষা ও অ্যান্ড্রয়েড APK তৈরি**:
   ```powershell
   npm run typecheck
   npm test
   npx expo prebuild --platform android
   cd android
   .\gradlew.bat assembleRelease
   ```
   ফোন USB-তে সংযুক্ত করে `adb install -r app\build\outputs\apk\release\app-release.apk` চালিয়ে টেস্ট করুন।
৫. **সতর্কতা**: এই অ্যাপে কিস্তি পরিশোধের কোনো পেমেন্ট বাটন নেই — শুধুমাত্র অনুমোদিত স্বপ্ন ক্রেডিট কর্মীরাই ওয়েব অ্যাডমিনের মাধ্যমে কিস্তি সংগ্রহ করবেন।
