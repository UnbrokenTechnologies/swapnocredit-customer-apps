# Swapno Credit — Customer Mobile Application Repository

Separate React Native (Expo SDK 58, TypeScript strict mode) customer mobile project for **Swapno Credit**, built alongside the existing Swapno Credit website repository (`d:\swapnocredit`, kept strictly read-only).

## Folder Tree

```text
D:\swapnocredit-customer-apps\
├── apps\customer-mobile\             # Expo React Native customer app
│   ├── app.json                      # Expo config, scheme, minimal permissions
│   ├── eas.json                      # development, preview (APK), production (AAB/TestFlight)
│   ├── .env.example                  # Client-safe env placeholder template
│   ├── package.json & package-lock.json
│   ├── assets\branding\swapno-credit-logo.png
│   ├── src\
│   │   ├── app\                      # Expo Router route groups
│   │   │   ├── _layout.tsx           # Root providers, SecureStore session gate, Realtime
│   │   │   ├── (auth)\               # Welcome, Sign In, Register, Verify Email, Forgot/Reset Password
│   │   │   ├── (tabs)\               # Home, Apply, Applications, My Loans, Profile
│   │   │   ├── (apply)\              # Application wizard route alias
│   │   │   └── (protected)\          # Application detail/timeline, Loan detail/EMI/PDFs, Payments, Inbox, Link Member, Legal
│   │   ├── components\
│   │   │   ├── evidence\             # CameraEvidenceCapture (camera-only) & DocumentSlotUploader (system chooser)
│   │   │   └── ui\                   # ScreenContainer, Primitives, LanguageToggle, LoanCostCard
│   │   ├── contexts\                 # AuthContext (deep links, refresh, cleanup), NetworkContext
│   │   ├── domain\                   # Paise-exact loan calculations, IST dates, INR formatters, Zod schemas, masking
│   │   ├── i18n\                     # English & Bengali translations
│   │   ├── lib\                      # Chunked SecureStore, Supabase client, typed API, image compression, PDFs, temp cleanup
│   │   └── theme\                    # Navy, white, and green tokens from web src/index.css
│   └── tests\                        # Unit, parity, validation, masking, and i18n tests
├── supabase\
│   ├── migrations\                   # Ordered forward-only SQL migrations (after 20261228000400)
│   └── functions\                    # customer-evidence-upload & customer-cleanup-abandoned-drafts
├── web-admin-patches\                # Reference React admin panels & integration guide for d:\swapnocredit
├── tests\                            # Live Supabase JWT RLS & ownership integration test suite
├── docs\                             # Schema diff, operation-to-role matrix, compliance & E2E checklists
├── PROGRESS.md                       # Persistent implementation progress checklist
└── SwapnoCredit-Customer-App-Antigravity-Master-Prompt.md
```

## Quick Commands

- **Mobile Typecheck & Unit Tests**:
  ```powershell
  cd D:\swapnocredit-customer-apps\apps\customer-mobile
  npm run typecheck
  npm test
  ```
- **See `apps/customer-mobile/README.md`** for complete Windows setup, Supabase migrations, Edge Function deployment, physical Android APK builds, and Bengali quick-start.
- **See `web-admin-patches/INTEGRATION-GUIDE.md`** for optional reviewable updates to apply to `d:\swapnocredit`.
