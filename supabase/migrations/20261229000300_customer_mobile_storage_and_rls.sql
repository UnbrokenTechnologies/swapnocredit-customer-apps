-- Swapno Credit Customer Mobile App — RLS, Private Storage Buckets & Realtime
-- Forward-only, ordered after 20261229000200_customer_mobile_rpcs.sql
BEGIN;

-- =====================================================================
-- 1. Enable RLS on New Tables & Tighten Grants
-- =====================================================================

ALTER TABLE public.customer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_link_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_member_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_application_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.camera_capture_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_evidence_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_internal_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.application_status_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_push_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_deletion_requests ENABLE ROW LEVEL SECURITY;

-- Customer profiles: user can read/update own basic row, cannot self-verify phone
DROP POLICY IF EXISTS "Customer profiles self select" ON public.customer_profiles;
CREATE POLICY "Customer profiles self select" ON public.customer_profiles
  FOR SELECT TO authenticated USING (auth.uid() = user_id OR public.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Customer profiles self update" ON public.customer_profiles;
CREATE POLICY "Customer profiles self update" ON public.customer_profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id AND phone_verified = false);

-- Link requests: customer sees own requests; staff sees all
DROP POLICY IF EXISTS "Link requests select" ON public.customer_link_requests;
CREATE POLICY "Link requests select" ON public.customer_link_requests
  FOR SELECT TO authenticated USING (auth.uid() = user_id OR public.is_staff(auth.uid()));

-- Member links: customer sees own verified/revoked link status; staff manages via RPC
DROP POLICY IF EXISTS "Member links select" ON public.customer_member_links;
CREATE POLICY "Member links select" ON public.customer_member_links
  FOR SELECT TO authenticated USING (auth.uid() = user_id OR public.is_staff(auth.uid()));

-- Drafts: strict owner-only CRUD while status = 'draft'
DROP POLICY IF EXISTS "Drafts owner select" ON public.customer_application_drafts;
CREATE POLICY "Drafts owner select" ON public.customer_application_drafts
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Drafts owner insert" ON public.customer_application_drafts;
CREATE POLICY "Drafts owner insert" ON public.customer_application_drafts
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id AND status = 'draft');

DROP POLICY IF EXISTS "Drafts owner update" ON public.customer_application_drafts;
CREATE POLICY "Drafts owner update" ON public.customer_application_drafts
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND status = 'draft')
  WITH CHECK (auth.uid() = user_id AND status IN ('draft', 'abandoned'));

DROP POLICY IF EXISTS "Drafts owner delete" ON public.customer_application_drafts;
CREATE POLICY "Drafts owner delete" ON public.customer_application_drafts
  FOR DELETE TO authenticated USING (auth.uid() = user_id AND status = 'draft');

-- Camera intents: customer can read own intents; all inserts/updates via RPC/Edge Function
DROP POLICY IF EXISTS "Camera intents select" ON public.camera_capture_intents;
CREATE POLICY "Camera intents select" ON public.camera_capture_intents
  FOR SELECT TO authenticated USING (auth.uid() = user_id OR public.is_staff(auth.uid()));

-- Evidence documents: owner (via user_id or verified application ownership) or staff can SELECT; no direct client writes
DROP POLICY IF EXISTS "Evidence select" ON public.customer_evidence_documents;
CREATE POLICY "Evidence select" ON public.customer_evidence_documents
  FOR SELECT TO authenticated
  USING (
    public.is_staff(auth.uid())
    OR (application_id IS NULL AND user_id = auth.uid())
    OR (application_id IS NOT NULL AND public.is_application_owner(application_id, auth.uid()))
  );

-- Staff internal notes: strictly staff-only
DROP POLICY IF EXISTS "Staff internal notes select" ON public.staff_internal_notes;
CREATE POLICY "Staff internal notes select" ON public.staff_internal_notes
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS "Staff internal notes insert" ON public.staff_internal_notes;
CREATE POLICY "Staff internal notes insert" ON public.staff_internal_notes
  FOR INSERT TO authenticated WITH CHECK (public.is_staff(auth.uid()) AND author_user_id = auth.uid());

-- Consents: customer reads own; writes via RPC
DROP POLICY IF EXISTS "Consents select" ON public.customer_consents;
CREATE POLICY "Consents select" ON public.customer_consents
  FOR SELECT TO authenticated USING (auth.uid() = user_id OR public.is_staff(auth.uid()));

-- Application status events: customer sees events for owned applications; staff sees all
DROP POLICY IF EXISTS "Application events select" ON public.application_status_events;
CREATE POLICY "Application events select" ON public.application_status_events
  FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()) OR public.is_application_owner(application_id, auth.uid()));

-- Customer notifications: owner reads and marks read
DROP POLICY IF EXISTS "Notifications select" ON public.customer_notifications;
CREATE POLICY "Notifications select" ON public.customer_notifications
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Notifications update read" ON public.customer_notifications;
CREATE POLICY "Notifications update read" ON public.customer_notifications
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Push tokens: owner manages opt-in and token
DROP POLICY IF EXISTS "Push tokens owner all" ON public.customer_push_tokens;
CREATE POLICY "Push tokens owner all" ON public.customer_push_tokens
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Deletion requests: owner reads own; staff reads/updates
DROP POLICY IF EXISTS "Deletion requests select" ON public.customer_deletion_requests;
CREATE POLICY "Deletion requests select" ON public.customer_deletion_requests
  FOR SELECT TO authenticated USING (auth.uid() = user_id OR public.is_staff(auth.uid()));

-- =====================================================================
-- 2. Extend Existing Table SELECT Policies for Verified Customer Ownership
--    (Preserves all existing staff/admin policies and blocks unlinked access)
-- =====================================================================

-- loan_applications: replace permissive auth.uid() = user_id with ownership check
DROP POLICY IF EXISTS "Users and admins can view applications" ON public.loan_applications;
CREATE POLICY "Users and admins can view applications" ON public.loan_applications
  FOR SELECT TO authenticated
  USING (
    public.is_staff(auth.uid())
    OR public.is_application_owner(id, auth.uid())
  );

-- loans: replace auth.uid() = user_id with verified ownership check (supports admin-created linked member loans)
DROP POLICY IF EXISTS "Users can view their own loans" ON public.loans;
CREATE POLICY "Users can view their own loans" ON public.loans
  FOR SELECT TO authenticated
  USING (public.is_loan_owner(id, auth.uid()));

-- loan_payments: replace loans.user_id check with is_loan_owner
DROP POLICY IF EXISTS "Users can view their own loan payments" ON public.loan_payments;
CREATE POLICY "Users can view their own loan payments" ON public.loan_payments
  FOR SELECT TO authenticated
  USING (public.is_loan_owner(loan_id, auth.uid()));

-- loan_emi_schedule: allow customers to view schedule for their own loans (staff policy remains intact)
DROP POLICY IF EXISTS "Customers can view own loan emi schedule" ON public.loan_emi_schedule;
CREATE POLICY "Customers can view own loan emi schedule" ON public.loan_emi_schedule
  FOR SELECT TO authenticated
  USING (public.is_loan_owner(loan_id, auth.uid()));

-- loan_processing_fees: allow customers to view fee snapshot for their own loans
DROP POLICY IF EXISTS "Customers can view own loan processing fees" ON public.loan_processing_fees;
CREATE POLICY "Customers can view own loan processing fees" ON public.loan_processing_fees
  FOR SELECT TO authenticated
  USING (public.is_loan_owner(loan_id, auth.uid()));

-- =====================================================================
-- 3. Private Storage Bucket for Unverified Draft/Application Evidence
-- =====================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'customer-draft-evidence',
  'customer-draft-evidence',
  false,
  307200,
  ARRAY['image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 307200,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png'];

-- Staff can read customer-draft-evidence for review; customers read via signed URLs / Edge Function or owner policy
DROP POLICY IF EXISTS "Staff can view draft evidence objects" ON storage.objects;
CREATE POLICY "Staff can view draft evidence objects" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'customer-draft-evidence'
    AND (
      public.is_staff(auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.customer_evidence_documents d
        WHERE d.storage_bucket = 'customer-draft-evidence'
          AND d.storage_path = storage.objects.name
          AND (
            (d.application_id IS NULL AND d.user_id = auth.uid())
            OR (d.application_id IS NOT NULL AND public.is_application_owner(d.application_id, auth.uid()))
          )
      )
    )
  );

-- Allow verified customer owners to download their own promoted member documents (read-only)
DROP POLICY IF EXISTS "Verified owners can view own member documents" ON storage.objects;
CREATE POLICY "Verified owners can view own member documents" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'member-documents'
    AND EXISTS (
      SELECT 1 FROM public.customer_member_links cml
      JOIN public.members m ON m.id = cml.member_id
      WHERE cml.user_id = auth.uid()
        AND cml.status = 'verified'
        AND storage.objects.name IN (
          m.photo_url, m.signature_url, m.aadhaar_image_url, m.pan_image_url, m.bank_proof_url
        )
    )
  );

-- =====================================================================
-- 4. Table Grants & Realtime Publication
-- =====================================================================

GRANT SELECT, UPDATE ON public.customer_profiles TO authenticated;
GRANT SELECT ON public.customer_link_requests TO authenticated;
GRANT SELECT ON public.customer_member_links TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_application_drafts TO authenticated;
GRANT SELECT ON public.camera_capture_intents TO authenticated;
GRANT SELECT ON public.customer_evidence_documents TO authenticated;
GRANT SELECT, INSERT ON public.staff_internal_notes TO authenticated;
GRANT SELECT ON public.customer_consents TO authenticated;
GRANT SELECT ON public.application_status_events TO authenticated;
GRANT SELECT, UPDATE ON public.customer_notifications TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_push_tokens TO authenticated;
GRANT SELECT ON public.customer_deletion_requests TO authenticated;

DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'customer_notifications', 'loan_applications', 'loans', 'loan_emi_schedule', 'loan_payments'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
