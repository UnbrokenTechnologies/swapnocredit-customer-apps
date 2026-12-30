# Web Admin & Backup Integration Patches (Reference Guide)

The existing website repository (`d:\swapnocredit`) was kept strictly read-only. Apply these minimal, backward-compatible updates to the website repository when ready to deploy mobile support in the web admin:

## 1. `src/components/admin/ApplicationsTable.tsx`
1. Extend `LoanApplication` interface with:
   ```ts
   source?: string | null;
   workflow_state?: string | null;
   terms_revision_required?: boolean | null;
   ```
2. In the applications table row & detail modal, display a `<Badge variant="secondary">Mobile</Badge>` when `app.source === "mobile"`.
3. Inside the Application Detail Dialog, render `<MobileApplicationReviewPanel applicationId={selectedApp.id} source={selectedApp.source} workflowState={selectedApp.workflow_state} termsRevisionRequired={selectedApp.terms_revision_required} onUpdated={fetchApplications} />`.
4. For non-weekly loan approvals (`daily`, `standard`, `interest_only`), replace direct multi-step client inserts with the transactional, idempotent RPC added by `20261229000200_customer_mobile_rpcs.sql`:
   ```ts
   const { data: loanCode, error } = await supabase.rpc("approve_non_weekly_loan", {
     p_application_id: app.id,
     p_approved_date: approvedDateValue,
     p_expected_updated_at: app.updated_at,
   });
   ```
   This guarantees retries cannot create duplicate `loans`, `loan_emi_schedule`, or `loan_processing_fees` rows.
   Weekly loan approvals continue to call `approve_weekly_loan` unchanged.

## 2. `src/pages/AdminMembers.tsx` & `src/components/admin/MemberDocumentsDialog.tsx`
1. Render `<CustomerMemberLinksPanel members={members} />` above the members table so branch staff can verify and confirm pending mobile customer link requests.
2. In `MemberDocumentsDialog.tsx`, query `customer_evidence_documents` where `member_id = member.id` and `is_current = true` to display both **Aadhaar Front** and **Aadhaar Back** (plus live selfie / handwritten signature / bank proof subtype) using `supabase.storage.from(doc.storage_bucket).createSignedUrl(doc.storage_path, 300)`.

## 3. `supabase/functions/database-backup/index.ts` & `database-restore/index.ts`
Add the new customer tables in dependency order to `TABLES_TO_BACKUP` and `TABLES_INSERT_ORDER`:
```ts
  "customer_profiles",
  "customer_link_requests",
  "customer_member_links",
  "customer_application_drafts",
  "camera_capture_intents",
  "customer_evidence_documents",
  "staff_internal_notes",
  "customer_consents",
  "application_status_events",
  "customer_notifications",
  "customer_push_tokens",
  "customer_deletion_requests",
```
Keep all existing `partner_investments`, `partner_profit_*`, `cash_transactions`, `expenses`, and `loan_*` tables intact.
