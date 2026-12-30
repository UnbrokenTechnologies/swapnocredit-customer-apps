-- Swapno Credit Customer Mobile App — Core Tables & Additive Schema Changes
-- Forward-only, ordered after 20261228000400_partner_investment_month.sql
-- Preserves all existing web, admin, partner-profit, and loan ledger flows.
BEGIN;

-- 1. Customer Profiles (extends auth.users without breaking existing handle_new_user on public.profiles)
CREATE TABLE IF NOT EXISTS public.customer_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 2 AND 100),
  email text NOT NULL CHECK (char_length(email) <= 255),
  phone text CHECK (phone IS NULL OR phone ~ '^[6-9][0-9]{9}$'),
  phone_verified boolean NOT NULL DEFAULT false,
  address text CHECK (address IS NULL OR char_length(address) <= 500),
  preferred_language text NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en', 'bn')),
  terms_version text,
  privacy_version text,
  terms_accepted_at timestamptz,
  privacy_accepted_at timestamptz,
  deletion_requested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Customer Member Linkage Requests (separate so customers cannot probe members table)
CREATE TABLE IF NOT EXISTS public.customer_link_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requested_member_code text CHECK (requested_member_code IS NULL OR char_length(trim(requested_member_code)) BETWEEN 3 AND 40),
  requested_phone text CHECK (requested_phone IS NULL OR char_length(trim(requested_phone)) BETWEEN 10 AND 20),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  resolved_member_id uuid REFERENCES public.members(id) ON DELETE SET NULL,
  customer_message text,
  reviewed_by uuid REFERENCES auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS customer_link_requests_one_pending_uidx
  ON public.customer_link_requests(user_id)
  WHERE status = 'pending';

-- 3. Auditable Verified Account-to-Member Links
CREATE TABLE IF NOT EXISTS public.customer_member_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'verified' CHECK (status IN ('verified', 'revoked')),
  link_request_id uuid REFERENCES public.customer_link_requests(id) ON DELETE SET NULL,
  verified_by uuid NOT NULL REFERENCES auth.users(id),
  verified_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid REFERENCES auth.users(id),
  revoked_at timestamptz,
  revocation_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Only one active verified member per user, and one active verified user per member
CREATE UNIQUE INDEX IF NOT EXISTS customer_member_links_active_user_uidx
  ON public.customer_member_links(user_id)
  WHERE status = 'verified';

CREATE UNIQUE INDEX IF NOT EXISTS customer_member_links_active_member_uidx
  ON public.customer_member_links(member_id)
  WHERE status = 'verified';

CREATE INDEX IF NOT EXISTS idx_customer_member_links_user_status
  ON public.customer_member_links(user_id, status);

CREATE INDEX IF NOT EXISTS idx_customer_member_links_member_status
  ON public.customer_member_links(member_id, status);

-- 4. Additive Ownership & Mobile Lifecycle Columns on loan_applications
ALTER TABLE public.loan_applications
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'web'
    CHECK (source IN ('web', 'admin', 'mobile')),
  ADD COLUMN IF NOT EXISTS submitted_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ownership_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS accepted_terms_snapshot jsonb,
  ADD COLUMN IF NOT EXISTS workflow_state text NOT NULL DEFAULT 'submitted'
    CHECK (workflow_state IN ('submitted', 'correction_requested', 'resubmitted', 'under_review', 'approved', 'rejected')),
  ADD COLUMN IF NOT EXISTS terms_revision_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS revised_terms_accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS correction_reason text,
  ADD COLUMN IF NOT EXISTS correction_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS resubmitted_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS loan_applications_mobile_idempotency_uidx
  ON public.loan_applications(submitted_by_user_id, idempotency_key)
  WHERE submitted_by_user_id IS NOT NULL AND idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_loan_applications_submitted_by
  ON public.loan_applications(submitted_by_user_id)
  WHERE submitted_by_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_loan_applications_member_id
  ON public.loan_applications(member_id)
  WHERE member_id IS NOT NULL;

-- Protect loans against duplicate creation per application_id (if no legacy duplicates exist)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.loans GROUP BY application_id HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS loans_application_id_uidx ON public.loans(application_id);
  END IF;
END $$;

-- 5. Private Resumable Application Drafts (isolated from loan_applications until submit)
CREATE TABLE IF NOT EXISTS public.customer_application_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'abandoned')),
  current_step text NOT NULL DEFAULT 'product'
    CHECK (current_step IN ('product', 'personal', 'bank', 'camera', 'documents', 'review')),
  loan_type text CHECK (loan_type IS NULL OR loan_type IN ('standard', 'interest_only', 'weekly', 'daily')),
  interest_rate numeric(6,2),
  amount numeric(12,2),
  purpose text,
  term_months integer,
  tenure_weeks integer,
  tenure_days integer,
  emi_start_date date,
  branch_id uuid REFERENCES public.branches(id),
  personal_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  bank_details jsonb NOT NULL DEFAULT '{}'::jsonb,
  quote_snapshot jsonb,
  submitted_application_id uuid REFERENCES public.loan_applications(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_application_drafts_user_status
  ON public.customer_application_drafts(user_id, status);

-- 6. Single-Use Server-Issued Camera Capture Intents
CREATE TABLE IF NOT EXISTS public.camera_capture_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  draft_id uuid REFERENCES public.customer_application_drafts(id) ON DELETE CASCADE,
  application_id uuid REFERENCES public.loan_applications(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('live_selfie', 'handwritten_signature')),
  nonce text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'consumed', 'expired', 'revoked')),
  idempotency_key text,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (draft_id IS NOT NULL OR application_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_camera_capture_intents_user
  ON public.camera_capture_intents(user_id, status, expires_at);

-- 7. Evidence Documents (immutable versions, supports Aadhaar front + back + bank proof subtype)
CREATE TABLE IF NOT EXISTS public.customer_evidence_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  draft_id uuid REFERENCES public.customer_application_drafts(id) ON DELETE CASCADE,
  application_id uuid REFERENCES public.loan_applications(id) ON DELETE CASCADE,
  member_id uuid REFERENCES public.members(id) ON DELETE SET NULL,
  doc_type text NOT NULL CHECK (doc_type IN ('live_selfie', 'handwritten_signature', 'aadhaar', 'pan', 'bank_proof')),
  doc_side text NOT NULL DEFAULT 'single' CHECK (doc_side IN ('single', 'front', 'back')),
  bank_proof_subtype text CHECK (bank_proof_subtype IS NULL OR bank_proof_subtype IN ('passbook', 'cancelled_cheque')),
  version integer NOT NULL DEFAULT 1,
  is_current boolean NOT NULL DEFAULT true,
  storage_bucket text NOT NULL DEFAULT 'customer-draft-evidence',
  storage_path text NOT NULL UNIQUE,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png')),
  byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 307200),
  width integer,
  height integer,
  sha256 text,
  capture_intent_id uuid REFERENCES public.camera_capture_intents(id),
  review_state text NOT NULL DEFAULT 'pending'
    CHECK (review_state IN ('pending', 'approved', 'correction_requested', 'rejected', 'superseded')),
  customer_correction_reason text,
  reviewed_by uuid REFERENCES auth.users(id),
  reviewed_at timestamptz,
  promoted_to_member_at timestamptz,
  retain_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (doc_type = 'aadhaar' AND doc_side IN ('front', 'back'))
    OR (doc_type <> 'aadhaar' AND doc_side = 'single')
  ),
  CHECK (
    (doc_type = 'bank_proof' AND bank_proof_subtype IN ('passbook', 'cancelled_cheque'))
    OR (doc_type <> 'bank_proof' AND bank_proof_subtype IS NULL)
  ),
  CHECK (
    doc_type NOT IN ('live_selfie', 'handwritten_signature')
    OR capture_intent_id IS NOT NULL
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS customer_evidence_current_draft_slot_uidx
  ON public.customer_evidence_documents(draft_id, doc_type, doc_side)
  WHERE draft_id IS NOT NULL AND application_id IS NULL AND is_current = true;

CREATE UNIQUE INDEX IF NOT EXISTS customer_evidence_current_app_slot_uidx
  ON public.customer_evidence_documents(application_id, doc_type, doc_side)
  WHERE application_id IS NOT NULL AND is_current = true;

CREATE INDEX IF NOT EXISTS idx_customer_evidence_user_draft
  ON public.customer_evidence_documents(user_id, draft_id, is_current);

CREATE INDEX IF NOT EXISTS idx_customer_evidence_application
  ON public.customer_evidence_documents(application_id, is_current);

CREATE INDEX IF NOT EXISTS idx_customer_evidence_member
  ON public.customer_evidence_documents(member_id, is_current)
  WHERE member_id IS NOT NULL;

-- 8. Staff-Only Internal Remarks (strictly isolated from customer reads)
CREATE TABLE IF NOT EXISTS public.staff_internal_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (entity_type IN ('application', 'evidence', 'link_request', 'member_link')),
  entity_id uuid NOT NULL,
  note text NOT NULL,
  author_user_id uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 9. Versioned Consents & Application Status Events
CREATE TABLE IF NOT EXISTS public.customer_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  application_id uuid REFERENCES public.loan_applications(id) ON DELETE CASCADE,
  consent_type text NOT NULL CHECK (consent_type IN (
    'privacy_policy', 'terms_of_service', 'kyc_evidence_notice',
    'loan_cost_disclosure', 'revised_terms_acceptance'
  )),
  consent_version text NOT NULL,
  accepted boolean NOT NULL,
  quote_snapshot jsonb,
  accepted_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.application_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.loan_applications(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN (
    'submitted', 'under_review', 'correction_requested', 'resubmitted',
    'terms_updated', 'terms_reaccepted', 'approved', 'rejected', 'member_linked'
  )),
  status_after text NOT NULL,
  customer_message text,
  required_action text,
  actor_user_id uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_application_status_events_app
  ON public.application_status_events(application_id, created_at ASC);

-- 10. Customer In-App Inbox, Push Opt-In & Account Deletion Requests
CREATE TABLE IF NOT EXISTS public.customer_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('application', 'correction', 'decision', 'payment', 'due_reminder', 'account')),
  title text NOT NULL,
  body text NOT NULL,
  entity_type text CHECK (entity_type IN ('application', 'loan', 'payment', 'profile')),
  entity_id uuid,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_notifications_user_created
  ON public.customer_notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.customer_push_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  expo_push_token text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('android', 'ios')),
  opted_in boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, expo_push_token)
);

CREATE TABLE IF NOT EXISTS public.customer_deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason text,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'under_review', 'completed', 'declined_active_loan')),
  reviewed_by uuid REFERENCES auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 11. Updated_at triggers for new mutable tables
DROP TRIGGER IF EXISTS set_customer_profiles_updated_at ON public.customer_profiles;
CREATE TRIGGER set_customer_profiles_updated_at
  BEFORE UPDATE ON public.customer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS set_customer_link_requests_updated_at ON public.customer_link_requests;
CREATE TRIGGER set_customer_link_requests_updated_at
  BEFORE UPDATE ON public.customer_link_requests
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS set_customer_member_links_updated_at ON public.customer_member_links;
CREATE TRIGGER set_customer_member_links_updated_at
  BEFORE UPDATE ON public.customer_member_links
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS set_customer_application_drafts_updated_at ON public.customer_application_drafts;
CREATE TRIGGER set_customer_application_drafts_updated_at
  BEFORE UPDATE ON public.customer_application_drafts
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS set_customer_evidence_documents_updated_at ON public.customer_evidence_documents;
CREATE TRIGGER set_customer_evidence_documents_updated_at
  BEFORE UPDATE ON public.customer_evidence_documents
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS set_customer_deletion_requests_updated_at ON public.customer_deletion_requests;
CREATE TRIGGER set_customer_deletion_requests_updated_at
  BEFORE UPDATE ON public.customer_deletion_requests
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

NOTIFY pgrst, 'reload schema';
COMMIT;
