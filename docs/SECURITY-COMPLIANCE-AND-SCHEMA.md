# Security, Schema Diff, Compliance & End-to-End Verification

## 1. Schema Diff Summary (After `20261228000400_partner_investment_month.sql`)

### Added Tables
- `public.customer_profiles` — Customer contact, address, `preferred_language` (`en` / `bn`), consent versions, and `deletion_requested_at`.
- `public.customer_link_requests` — Customer-initiated branch member link requests (isolated from `members` so customers cannot probe existing records).
- `public.customer_member_links` — Audited `verified` / `revoked` 1-to-1 link between `auth.users(id)` and `members(id)` with unique partial indexes.
- `public.customer_application_drafts` — Private resumable drafts isolated from `loan_applications` until final submission.
- `public.camera_capture_intents` — Short-lived (5 min), single-use, purpose-bound (`live_selfie` | `handwritten_signature`) capture tokens.
- `public.customer_evidence_documents` — Immutable versioned evidence records supporting `live_selfie`, `handwritten_signature`, `aadhaar` (`front` & `back`), `pan`, and `bank_proof` (`passbook` | `cancelled_cheque`), max 300 KB.
- `public.staff_internal_notes` — Staff-only internal review remarks (zero customer SELECT grants/policies).
- `public.customer_consents` — Timestamped, versioned consent acceptance records with quote snapshot.
- `public.application_status_events` — Chronological customer-safe timeline events.
- `public.customer_notifications` & `public.customer_push_tokens` — In-app inbox and opt-in push registration.
- `public.customer_deletion_requests` — Auditable account deletion request log.

### Altered Existing Tables
- `public.loan_applications` — Added `source`, `submitted_by_user_id`, `ownership_verified`, `idempotency_key`, `accepted_terms_snapshot`, `workflow_state`, `terms_revision_required`, `revised_terms_accepted_at`, `correction_reason`, `correction_requested_at`, `resubmitted_at`.
- `public.loans` — Added unique index `loans_application_id_uidx` on `(application_id)` (guarded if no legacy duplicates).

---

## 2. Operation-to-Table & Role Matrix

| Operation | Mechanism | Allowed Caller Role | Tables Touched |
|---|---|---|---|
| Register / Sign In / Verify / Reset | Supabase Auth | `anon` / `authenticated` | `auth.users`, `public.profiles` (`handle_new_user`) |
| Save Profile & Language | `upsert_customer_profile` RPC | `authenticated` (self) | `customer_profiles`, `profiles`, `customer_consents` |
| Request Branch Member Link | `request_member_link` RPC | `authenticated` (self) | `customer_link_requests`, `customer_notifications` |
| Load Active Products & Rates | `application_loan_options(false)` | `authenticated` | `application_loan_types`, `application_interest_rates` |
| Save / Resume / Discard Draft | Direct RLS (`status = 'draft'`) | `authenticated` (owner only) | `customer_application_drafts` |
| Issue Camera Capture Intent | `issue_camera_capture_intent` RPC | `authenticated` (draft/app owner) | `camera_capture_intents` |
| Upload Camera / KYC Evidence | Edge Function `customer-evidence-upload` | `authenticated` (owner) | `camera_capture_intents`, `customer_evidence_documents`, `storage.objects` (`customer-draft-evidence`) |
| Submit Application (Idempotent) | `submit_customer_loan_application` RPC | `authenticated` (draft owner) | `loan_applications`, `customer_evidence_documents`, `customer_application_drafts`, `customer_consents`, `application_status_events`, `customer_notifications` |
| Resubmit Corrections / Accept Terms | `resubmit_corrected_application` / `accept_revised_application_terms` | `authenticated` (verified owner) | `loan_applications`, `application_status_events`, `customer_consents`, `customer_notifications` |
| View Loans, Schedule, Payments, Fees | `get_customer_loans`, `get_customer_loan_detail`, RLS | `authenticated` (`is_loan_owner`) | `loans`, `loan_emi_schedule`, `loan_payments`, `loan_processing_fees`, `branches` |
| Confirm / Revoke Member Link | `staff_confirm_member_link` / `staff_revoke_member_link` | Staff (`is_staff` / `admin` / `branch_manager`) | `customer_member_links`, `customer_link_requests`, `loan_applications`, `staff_internal_notes`, `customer_notifications` |
| Review / Request Correction / Promote | `staff_review_mobile_application` / `staff_promote_application_evidence_to_member` | Staff (`is_staff`) | `loan_applications`, `customer_evidence_documents`, `members`, `application_status_events`, `staff_internal_notes` |
| Approve Loan | `approve_weekly_loan` / `approve_non_weekly_loan` | `admin` only | `loans`, `loan_emi_schedule`, `loan_processing_fees`, `loan_applications`, `application_status_events` |
| Collect / Modify / Reverse EMI | Existing `collect_*` / `modify_*` / `delete_*` RPCs | Authorised staff only | `loan_payments`, `loan_emi_schedule`, `loans`, `expenses` |

---

## 3. Evidence Retention, Deletion & Support Policy
- **Abandoned Draft Cleanup**: `customer-cleanup-abandoned-drafts` purges only unlinked draft objects (`application_id IS NULL AND member_id IS NULL AND retain_until IS NULL`) older than 30 days.
- **Submitted & Approved Evidence**: Retained (`retain_until = now() + 8 years`) for audit and regulatory compliance.
- **Logout / Account Switch**: Clears React Query in-memory cache, `SecureStore` session chunks, and all `Paths.cache` temporary camera/KYC/PDF files.
- **Account Deletion Request**: Logged in `customer_deletion_requests`; automatically flags `declined_active_loan` if an active loan exists so statutory records cannot be destroyed prematurely.

---

## 4. India Lending & Store Release Checklist (Verify With Lender Before Store Publication)
1. **Google Play Financial Services Policy**: Confirm RBI NBFC / regulated entity registration or authorised lending partner declarations, lender name/address/grievance officer details in Play Console, and permitted loan tenure disclosures (short-term personal loans >= 60 days where applicable; verify the weekly 30-week and daily products' effective APR and terms against current RBI Digital Lending Directions and Play policy before enabling consumer distribution).
2. **Apple App Review Guidelines**: Verify legal entity match, clear loan cost & APR disclosures, privacy nutrition labels, and in-app account deletion workflow (`LegalAndDeletionScreen`).
3. **Android Manifest Permission Audit**: Verify `AndroidManifest.xml` contains ONLY `INTERNET` and `CAMERA` (no `RECORD_AUDIO`, no `READ_MEDIA_IMAGES`, no `READ_EXTERNAL_STORAGE`, no location, contacts, or phone state).

---

## 5. Manual End-to-End Test Checklist
1. Register Customer A (`/(auth)/register`), verify email, sign in, switch language EN ↔ বাংলা.
2. Start Loan Application (`/(tabs)/apply`), verify active loan types & rates match web Settings.
3. Capture live selfie (front camera) and signature (rear camera); test camera permission denial & retake; verify no gallery picker appears.
4. Upload Aadhaar front, Aadhaar back, PAN, and Bank proof (passbook or cancelled cheque); verify all compress <= 300 KB.
5. Submit application; confirm single `APP-...` code; verify retry with same idempotency key returns the same application.
6. In web admin, view Mobile badge, inspect all 6 evidence images, request correction on one slot, resubmit from mobile app, then promote & approve loan.
7. Collect an EMI on web admin; pull-to-refresh in mobile `My Loans`; verify remaining balance, schedule status, payment split, and PDF Agreement / Schedule / Receipt export.
8. Verify Customer B cannot access Customer A's application, loan, or storage paths; verify link revocation immediately blocks Customer A's access to historic linked loans.
