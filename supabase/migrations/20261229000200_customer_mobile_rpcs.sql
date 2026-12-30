-- Swapno Credit Customer Mobile App — Ownership Helpers, Guards, and RPCs
-- Forward-only, ordered after 20261229000100_customer_mobile_core.sql
BEGIN;

-- =====================================================================
-- 1. Staff & Ownership Helpers (Fail-Closed)
-- =====================================================================

-- Ensure public.is_staff exists even if drizzle/0005 was not applied separately
CREATE OR REPLACE FUNCTION public.is_staff(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN _user_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.user_roles
      WHERE user_id = _user_id
        AND role::text IN ('admin', 'branch_manager', 'loan_officer', 'accountant', 'cashier')
    )
  END;
$$;

REVOKE EXECUTE ON FUNCTION public.is_staff(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_staff(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_application_owner(p_application_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_user_id IS NULL OR p_application_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.loan_applications a
      WHERE a.id = p_application_id
        AND (
          CASE
            WHEN a.member_id IS NOT NULL THEN
              EXISTS (
                SELECT 1
                FROM public.customer_member_links cml
                WHERE cml.user_id = p_user_id
                  AND cml.member_id = a.member_id
                  AND cml.status = 'verified'
              )
              AND (a.submitted_by_user_id IS NULL OR a.submitted_by_user_id = p_user_id)
            WHEN a.submitted_by_user_id IS NOT NULL THEN
              a.submitted_by_user_id = p_user_id
            ELSE
              a.source = 'web'
              AND a.user_id = p_user_id
              AND NOT public.is_staff(p_user_id)
          END
        )
    )
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_loan_owner(p_loan_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_user_id IS NULL OR p_loan_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.loans l
      WHERE l.id = p_loan_id
        AND public.is_application_owner(l.application_id, p_user_id)
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.is_application_owner(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_application_owner(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_loan_owner(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_loan_owner(uuid, uuid) TO authenticated, service_role;

-- =====================================================================
-- 2. Triggers Protecting Mobile Application Submission & Approval
-- =====================================================================

CREATE OR REPLACE FUNCTION public.guard_loan_application_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Allow service_role / postgres migrations and restores
  IF auth.uid() IS NULL AND current_setting('role', true) IN ('service_role', 'postgres', 'none') THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF NEW.source = 'mobile' THEN
    IF current_setting('app.mobile_submit_rpc', true) IS DISTINCT FROM '1' THEN
      RAISE EXCEPTION 'Mobile applications must be submitted via submit_customer_loan_application'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- Non-staff users (e.g. legacy web form) can only create pending self-owned applications
  IF NOT public.is_staff(auth.uid()) THEN
    IF NEW.user_id IS DISTINCT FROM auth.uid()
       OR NEW.status IS DISTINCT FROM 'pending'
       OR NEW.member_id IS NOT NULL
       OR NEW.ownership_verified IS TRUE THEN
      RAISE EXCEPTION 'Customers may only submit pending self-owned applications'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_loan_application_insert ON public.loan_applications;
CREATE TRIGGER trg_guard_loan_application_insert
  BEFORE INSERT ON public.loan_applications
  FOR EACH ROW EXECUTE FUNCTION public.guard_loan_application_insert();

CREATE OR REPLACE FUNCTION public.guard_mobile_application_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_approved_slots integer;
BEGIN
  IF NEW.source = 'mobile' AND NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
    IF NEW.member_id IS NULL THEN
      RAISE EXCEPTION 'Mobile application requires a verified member link before approval';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.customer_member_links cml
      WHERE cml.user_id = NEW.submitted_by_user_id
        AND cml.member_id = NEW.member_id
        AND cml.status = 'verified'
    ) THEN
      RAISE EXCEPTION 'Customer member ownership is not verified';
    END IF;

    IF NEW.terms_revision_required IS TRUE THEN
      RAISE EXCEPTION 'Customer must accept the revised loan terms before approval';
    END IF;

    SELECT count(*) INTO v_approved_slots
    FROM public.customer_evidence_documents d
    WHERE d.application_id = NEW.id
      AND d.is_current = true
      AND d.review_state = 'approved'
      AND (
        (d.doc_type = 'live_selfie' AND d.doc_side = 'single') OR
        (d.doc_type = 'handwritten_signature' AND d.doc_side = 'single') OR
        (d.doc_type = 'aadhaar' AND d.doc_side = 'front') OR
        (d.doc_type = 'aadhaar' AND d.doc_side = 'back') OR
        (d.doc_type = 'pan' AND d.doc_side = 'single') OR
        (d.doc_type = 'bank_proof' AND d.doc_side = 'single')
      );

    IF v_approved_slots < 6 THEN
      RAISE EXCEPTION 'All 6 KYC and camera evidence items must be reviewed and approved before loan approval';
    END IF;

    NEW.ownership_verified := true;
    NEW.workflow_state := 'approved';
  END IF;

  IF NEW.source = 'mobile' AND NEW.status = 'rejected' AND OLD.status IS DISTINCT FROM 'rejected' THEN
    NEW.workflow_state := 'rejected';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_mobile_application_approval ON public.loan_applications;
CREATE TRIGGER trg_guard_mobile_application_approval
  BEFORE UPDATE ON public.loan_applications
  FOR EACH ROW EXECUTE FUNCTION public.guard_mobile_application_approval();

CREATE OR REPLACE FUNCTION public.handle_mobile_terms_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.source = 'mobile'
     AND OLD.status IN ('pending', 'under_review')
     AND NEW.status IN ('pending', 'under_review')
     AND (
       NEW.amount IS DISTINCT FROM OLD.amount OR
       NEW.loan_type IS DISTINCT FROM OLD.loan_type OR
       NEW.interest_rate IS DISTINCT FROM OLD.interest_rate OR
       NEW.term_months IS DISTINCT FROM OLD.term_months OR
       NEW.tenure_weeks IS DISTINCT FROM OLD.tenure_weeks OR
       NEW.tenure_days IS DISTINCT FROM OLD.tenure_days OR
       NEW.emi_start_date IS DISTINCT FROM OLD.emi_start_date
     ) THEN
    UPDATE public.loan_applications
    SET terms_revision_required = true
    WHERE id = NEW.id;

    INSERT INTO public.application_status_events (
      application_id, event_type, status_after, customer_message, required_action, actor_user_id
    ) VALUES (
      NEW.id,
      'terms_updated',
      NEW.status,
      'Loan terms were updated during review. Please review and accept the revised cost summary.',
      'accept_revised_terms',
      auth.uid()
    );

    IF NEW.submitted_by_user_id IS NOT NULL THEN
      INSERT INTO public.customer_notifications (
        user_id, category, title, body, entity_type, entity_id
      ) VALUES (
        NEW.submitted_by_user_id,
        'application',
        'Loan terms updated',
        'Your loan application terms were updated. Open the app to review and confirm.',
        'application',
        NEW.id
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_handle_mobile_terms_change ON public.loan_applications;
CREATE TRIGGER trg_handle_mobile_terms_change
  AFTER UPDATE ON public.loan_applications
  FOR EACH ROW EXECUTE FUNCTION public.handle_mobile_terms_change();

-- =====================================================================
-- 3. Customer Profile, Consents & Linkage Request RPCs
-- =====================================================================

CREATE OR REPLACE FUNCTION public.upsert_customer_profile(
  p_full_name text,
  p_phone text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_preferred_language text DEFAULT 'en',
  p_terms_version text DEFAULT NULL,
  p_privacy_version text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_name text := trim(coalesce(p_full_name, ''));
  v_phone text := NULLIF(regexp_replace(coalesce(p_phone, ''), '\s+', '', 'g'), '');
  v_lang text := CASE WHEN p_preferred_language = 'bn' THEN 'bn' ELSE 'en' END;
  v_row public.customer_profiles%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_name) < 2 OR char_length(v_name) > 100 THEN
    RAISE EXCEPTION 'Full name must be between 2 and 100 characters';
  END IF;
  IF v_phone IS NOT NULL AND v_phone !~ '^[6-9][0-9]{9}$' THEN
    RAISE EXCEPTION 'Enter a valid 10-digit Indian mobile number';
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;
  IF v_email IS NULL THEN
    RAISE EXCEPTION 'Account email not found';
  END IF;

  INSERT INTO public.customer_profiles (
    user_id, full_name, email, phone, address, preferred_language,
    terms_version, privacy_version, terms_accepted_at, privacy_accepted_at
  ) VALUES (
    v_uid, v_name, v_email, v_phone, NULLIF(trim(coalesce(p_address, '')), ''), v_lang,
    p_terms_version, p_privacy_version,
    CASE WHEN p_terms_version IS NOT NULL THEN now() ELSE NULL END,
    CASE WHEN p_privacy_version IS NOT NULL THEN now() ELSE NULL END
  )
  ON CONFLICT (user_id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    email = v_email,
    phone = coalesce(EXCLUDED.phone, public.customer_profiles.phone),
    phone_verified = CASE
      WHEN EXCLUDED.phone IS DISTINCT FROM public.customer_profiles.phone THEN false
      ELSE public.customer_profiles.phone_verified
    END,
    address = coalesce(EXCLUDED.address, public.customer_profiles.address),
    preferred_language = EXCLUDED.preferred_language,
    terms_version = coalesce(EXCLUDED.terms_version, public.customer_profiles.terms_version),
    privacy_version = coalesce(EXCLUDED.privacy_version, public.customer_profiles.privacy_version),
    terms_accepted_at = coalesce(EXCLUDED.terms_accepted_at, public.customer_profiles.terms_accepted_at),
    privacy_accepted_at = coalesce(EXCLUDED.privacy_accepted_at, public.customer_profiles.privacy_accepted_at)
  RETURNING * INTO v_row;

  UPDATE public.profiles
  SET full_name = v_name
  WHERE id = v_uid;

  IF p_terms_version IS NOT NULL THEN
    INSERT INTO public.customer_consents (user_id, consent_type, consent_version, accepted)
    VALUES (v_uid, 'terms_of_service', p_terms_version, true);
  END IF;
  IF p_privacy_version IS NOT NULL THEN
    INSERT INTO public.customer_consents (user_id, consent_type, consent_version, accepted)
    VALUES (v_uid, 'privacy_policy', p_privacy_version, true);
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.request_member_link(
  p_member_code text DEFAULT NULL,
  p_phone text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_code text := NULLIF(upper(trim(coalesce(p_member_code, ''))), '');
  v_phone text := NULLIF(regexp_replace(coalesce(p_phone, ''), '\s+', '', 'g'), '');
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF v_code IS NULL AND v_phone IS NULL THEN
    RAISE EXCEPTION 'Provide your member code or registered phone number';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.customer_member_links WHERE user_id = v_uid AND status = 'verified'
  ) THEN
    RAISE EXCEPTION 'Your account is already linked to a verified member profile';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.customer_link_requests WHERE user_id = v_uid AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'A linkage request is already pending staff review';
  END IF;

  -- Never query or disclose members table from customer path; staff resolves safely.
  INSERT INTO public.customer_link_requests (
    user_id, requested_member_code, requested_phone, status,
    customer_message
  ) VALUES (
    v_uid, v_code, v_phone, 'pending',
    'Linkage request received. Staff will verify your identity before linking your member profile.'
  )
  RETURNING id INTO v_id;

  INSERT INTO public.customer_notifications (
    user_id, category, title, body, entity_type, entity_id
  ) VALUES (
    v_uid, 'account', 'Member link request received',
    'Staff will verify your identity and update your account status.', 'profile', v_uid
  );

  RETURN v_id;
END;
$$;

-- =====================================================================
-- 4. Single-Use Camera Intent Issuance
-- =====================================================================

CREATE OR REPLACE FUNCTION public.issue_camera_capture_intent(
  p_draft_id uuid,
  p_purpose text,
  p_application_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_nonce text;
  v_id uuid;
  v_expires timestamptz := now() + interval '5 minutes';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_purpose NOT IN ('live_selfie', 'handwritten_signature') THEN
    RAISE EXCEPTION 'Invalid camera capture purpose';
  END IF;

  IF p_application_id IS NOT NULL THEN
    IF NOT public.is_application_owner(p_application_id, v_uid) THEN
      RAISE EXCEPTION 'Application not found' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.loan_applications a
      WHERE a.id = p_application_id
        AND a.source = 'mobile'
        AND a.workflow_state = 'correction_requested'
    ) THEN
      RAISE EXCEPTION 'Application is not open for evidence correction';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.customer_evidence_documents d
      WHERE d.application_id = p_application_id
        AND d.doc_type = p_purpose
        AND d.is_current = true
        AND d.review_state = 'correction_requested'
    ) THEN
      RAISE EXCEPTION 'This evidence slot has not been requested for replacement';
    END IF;
  ELSIF p_draft_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.customer_application_drafts d
      WHERE d.id = p_draft_id AND d.user_id = v_uid AND d.status = 'draft'
    ) THEN
      RAISE EXCEPTION 'Active draft not found' USING ERRCODE = '42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'A draft or application ID is required';
  END IF;

  -- Revoke previous unconsumed intents for this slot
  UPDATE public.camera_capture_intents
  SET status = 'revoked'
  WHERE user_id = v_uid
    AND purpose = p_purpose
    AND status = 'issued'
    AND (
      (p_draft_id IS NOT NULL AND draft_id = p_draft_id) OR
      (p_application_id IS NOT NULL AND application_id = p_application_id)
    );

  v_nonce := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

  INSERT INTO public.camera_capture_intents (
    user_id, draft_id, application_id, purpose, nonce, status, expires_at
  ) VALUES (
    v_uid, p_draft_id, p_application_id, p_purpose, v_nonce, 'issued', v_expires
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'intent_id', v_id,
    'nonce', v_nonce,
    'purpose', p_purpose,
    'expires_at', v_expires
  );
END;
$$;

-- =====================================================================
-- 5. Transactional, Idempotent Mobile Application Submission
-- =====================================================================

CREATE OR REPLACE FUNCTION public.submit_customer_loan_application(
  p_draft_id uuid,
  p_idempotency_key text,
  p_expected_loan_type text,
  p_expected_rate numeric,
  p_expected_fee_percent numeric,
  p_quote_snapshot jsonb,
  p_consents jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_existing public.loan_applications%ROWTYPE;
  v_draft public.customer_application_drafts%ROWTYPE;
  v_member_id uuid;
  v_member_branch_id uuid;
  v_branch_id uuid;
  v_settings public.site_settings%ROWTYPE;
  v_live_fee numeric;
  v_term_months integer;
  v_full_name text;
  v_email text;
  v_phone text;
  v_address text;
  v_aadhaar text;
  v_pan text;
  v_bank_holder text;
  v_bank_name text;
  v_bank_branch text;
  v_account_no text;
  v_ifsc text;
  v_evidence_count integer;
  v_app public.loan_applications%ROWTYPE;
  v_consent_row jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(trim(p_idempotency_key)) < 8 THEN
    RAISE EXCEPTION 'Valid idempotency key required';
  END IF;

  -- Idempotency check: return existing submission cleanly on retry / lost response
  SELECT * INTO v_existing
  FROM public.loan_applications
  WHERE submitted_by_user_id = v_uid
    AND idempotency_key = p_idempotency_key
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'already_submitted', true,
      'application_id', v_existing.id,
      'application_code', v_existing.application_code,
      'status', v_existing.status,
      'created_at', v_existing.created_at
    );
  END IF;

  SELECT * INTO v_draft
  FROM public.customer_application_drafts
  WHERE id = p_draft_id AND user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Draft not found';
  END IF;
  IF v_draft.status = 'submitted' AND v_draft.submitted_application_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.loan_applications WHERE id = v_draft.submitted_application_id;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'already_submitted', true,
        'application_id', v_existing.id,
        'application_code', v_existing.application_code,
        'status', v_existing.status,
        'created_at', v_existing.created_at
      );
    END IF;
  END IF;
  IF v_draft.status <> 'draft' THEN
    RAISE EXCEPTION 'Draft is no longer editable';
  END IF;

  -- Verify loan type & rate against active configuration (never substitute silently)
  IF v_draft.loan_type IS DISTINCT FROM p_expected_loan_type
     OR v_draft.interest_rate IS DISTINCT FROM p_expected_rate THEN
    RAISE EXCEPTION 'Selected product or rate does not match the draft. Refresh and confirm.';
  END IF;

  PERFORM 1
  FROM public.application_loan_types t
  JOIN public.application_interest_rates r USING (loan_type)
  WHERE t.active = true
    AND r.active = true
    AND t.loan_type = p_expected_loan_type
    AND r.rate = p_expected_rate
  FOR SHARE OF t, r;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRODUCT_OR_RATE_UNAVAILABLE: The selected loan type or interest rate is no longer active.';
  END IF;

  SELECT * INTO v_settings FROM public.site_settings ORDER BY created_at, id LIMIT 1;
  v_live_fee := CASE
    WHEN p_expected_loan_type = 'weekly' THEN coalesce(v_settings.weekly_processing_fee_percent, 3)
    ELSE coalesce(v_settings.processing_fee_percent, 2)
  END;

  IF v_live_fee IS DISTINCT FROM p_expected_fee_percent THEN
    RAISE EXCEPTION 'FEE_CHANGED: Processing fee changed to % percent. Please review and confirm the updated cost.', v_live_fee;
  END IF;

  -- Validate amount & tenures
  IF v_draft.amount IS NULL OR v_draft.amount < 1000 OR v_draft.amount > 500000
     OR v_draft.amount <> round(v_draft.amount, 2) THEN
    RAISE EXCEPTION 'Enter ₹1,000 to ₹5,00,000 with at most two decimal places';
  END IF;
  IF NULLIF(trim(coalesce(v_draft.purpose, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Loan purpose is required';
  END IF;

  IF p_expected_loan_type = 'weekly' THEN
    IF v_draft.tenure_weeks IS NULL OR v_draft.tenure_weeks < 1 OR v_draft.tenure_weeks > 360 THEN
      RAISE EXCEPTION 'Weekly tenure must be between 1 and 360 weeks';
    END IF;
    v_term_months := greatest(12, ceil(v_draft.tenure_weeks * 7.0 / 30.0)::integer);
  ELSIF p_expected_loan_type = 'daily' THEN
    IF v_draft.tenure_days IS NULL OR v_draft.tenure_days < 1 OR v_draft.tenure_days > 730 THEN
      RAISE EXCEPTION 'Daily tenure must be between 1 and 730 days';
    END IF;
    v_term_months := greatest(12, ceil(v_draft.tenure_days / 30.0)::integer);
  ELSE
    IF v_draft.term_months IS NULL OR v_draft.term_months NOT IN (12, 18, 24, 30, 36, 48, 60, 84) THEN
      RAISE EXCEPTION 'Select a valid repayment term in months';
    END IF;
    v_term_months := v_draft.term_months;
  END IF;

  -- Validate personal & KYC fields
  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;
  v_full_name := trim(coalesce(v_draft.personal_details ->> 'full_name', ''));
  v_phone := regexp_replace(coalesce(v_draft.personal_details ->> 'phone', ''), '\s+', '', 'g');
  v_address := trim(coalesce(v_draft.personal_details ->> 'address', ''));
  v_aadhaar := regexp_replace(coalesce(v_draft.personal_details ->> 'aadhaar_number', ''), '\s+', '', 'g');
  v_pan := upper(trim(coalesce(v_draft.personal_details ->> 'pan_number', '')));

  IF char_length(v_full_name) < 2 OR char_length(v_full_name) > 100 THEN
    RAISE EXCEPTION 'Full name must be between 2 and 100 characters';
  END IF;
  IF v_phone !~ '^[6-9][0-9]{9}$' THEN
    RAISE EXCEPTION 'Valid 10-digit Indian mobile number is required';
  END IF;
  IF char_length(v_address) < 5 THEN
    RAISE EXCEPTION 'Current residential address is required';
  END IF;
  IF v_aadhaar <> '' AND v_aadhaar !~ '^[0-9]{12}$' THEN
    RAISE EXCEPTION 'Aadhaar number must be 12 digits when provided';
  END IF;
  IF v_pan !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' THEN
    RAISE EXCEPTION 'Valid 10-character PAN number is required';
  END IF;

  -- Validate bank details
  v_bank_holder := trim(coalesce(v_draft.bank_details ->> 'account_holder_name', ''));
  v_bank_name := trim(coalesce(v_draft.bank_details ->> 'bank_name', ''));
  v_bank_branch := trim(coalesce(v_draft.bank_details ->> 'bank_branch', ''));
  v_account_no := regexp_replace(coalesce(v_draft.bank_details ->> 'account_number', ''), '\s+', '', 'g');
  v_ifsc := upper(trim(coalesce(v_draft.bank_details ->> 'ifsc_code', '')));

  IF v_bank_holder = '' OR v_bank_name = '' OR v_account_no !~ '^[0-9]{6,30}$' OR v_ifsc !~ '^[A-Z]{4}0[A-Z0-9]{6}$' THEN
    RAISE EXCEPTION 'Complete bank account details with a valid IFSC code are required';
  END IF;

  -- Resolve verified member link & branch
  SELECT cml.member_id, m.branch_id
  INTO v_member_id, v_member_branch_id
  FROM public.customer_member_links cml
  JOIN public.members m ON m.id = cml.member_id
  WHERE cml.user_id = v_uid AND cml.status = 'verified'
  LIMIT 1;

  v_branch_id := coalesce(v_member_branch_id, v_draft.branch_id);
  IF v_branch_id IS NULL THEN
    SELECT id INTO v_branch_id FROM public.branches ORDER BY branch_code ASC LIMIT 1;
  END IF;
  IF v_branch_id IS NULL THEN
    RAISE EXCEPTION 'No branch is configured. Please contact support.';
  END IF;

  -- Verify all 6 mandatory evidence slots are present, current, valid, and camera slots used valid intents
  SELECT count(*) INTO v_evidence_count
  FROM public.customer_evidence_documents d
  WHERE d.draft_id = p_draft_id
    AND d.user_id = v_uid
    AND d.is_current = true
    AND d.byte_size BETWEEN 1 AND 307200
    AND (
      (d.doc_type = 'live_selfie' AND d.doc_side = 'single' AND EXISTS (
        SELECT 1 FROM public.camera_capture_intents ci
        WHERE ci.id = d.capture_intent_id AND ci.user_id = v_uid
          AND ci.purpose = 'live_selfie' AND ci.status = 'consumed'
      )) OR
      (d.doc_type = 'handwritten_signature' AND d.doc_side = 'single' AND EXISTS (
        SELECT 1 FROM public.camera_capture_intents ci
        WHERE ci.id = d.capture_intent_id AND ci.user_id = v_uid
          AND ci.purpose = 'handwritten_signature' AND ci.status = 'consumed'
      )) OR
      (d.doc_type = 'aadhaar' AND d.doc_side = 'front') OR
      (d.doc_type = 'aadhaar' AND d.doc_side = 'back') OR
      (d.doc_type = 'pan' AND d.doc_side = 'single') OR
      (d.doc_type = 'bank_proof' AND d.doc_side = 'single')
    );

  IF v_evidence_count < 6 THEN
    RAISE EXCEPTION 'All required camera captures and KYC documents must be uploaded before submitting';
  END IF;

  -- Require explicit consent confirmations
  IF p_consents IS NULL OR jsonb_typeof(p_consents) <> 'array' OR jsonb_array_length(p_consents) < 2 THEN
    RAISE EXCEPTION 'Required disclosures and consents must be accepted before submitting';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_consents) c
    WHERE coalesce((c ->> 'accepted')::boolean, false) IS NOT TRUE
  ) THEN
    RAISE EXCEPTION 'All required consents must be explicitly accepted';
  END IF;

  -- Authorize mobile insert via transaction-local GUC
  PERFORM set_config('app.mobile_submit_rpc', '1', true);

  INSERT INTO public.loan_applications (
    full_name, email, phone, amount, purpose, term_months, status,
    loan_type, interest_rate, tenure_weeks, tenure_days, emi_start_date,
    user_id, branch_id, member_id,
    source, submitted_by_user_id, ownership_verified, idempotency_key,
    accepted_terms_snapshot, workflow_state
  ) VALUES (
    v_full_name, v_email, v_phone, v_draft.amount, trim(v_draft.purpose), v_term_months, 'pending',
    p_expected_loan_type, p_expected_rate,
    CASE WHEN p_expected_loan_type = 'weekly' THEN v_draft.tenure_weeks ELSE NULL END,
    CASE WHEN p_expected_loan_type = 'daily' THEN v_draft.tenure_days ELSE NULL END,
    NULL,
    v_uid, v_branch_id, v_member_id,
    'mobile', v_uid, (v_member_id IS NOT NULL), p_idempotency_key,
    jsonb_build_object(
      'loan_type', p_expected_loan_type,
      'principal', v_draft.amount,
      'interest_rate', p_expected_rate,
      'fee_percent', v_live_fee,
      'tenure_weeks', CASE WHEN p_expected_loan_type = 'weekly' THEN v_draft.tenure_weeks ELSE NULL END,
      'tenure_days', CASE WHEN p_expected_loan_type = 'daily' THEN v_draft.tenure_days ELSE NULL END,
      'term_months', v_term_months,
      'personal_details', v_draft.personal_details,
      'bank_details', jsonb_build_object(
        'account_holder_name', v_bank_holder,
        'bank_name', v_bank_name,
        'bank_branch', v_bank_branch,
        'account_number_last4', right(v_account_no, 4),
        'ifsc_code', v_ifsc,
        'bank_proof_subtype', v_draft.bank_details ->> 'bank_proof_type'
      ),
      'client_quote', p_quote_snapshot,
      'confirmed_at', now()
    ),
    'submitted'
  )
  RETURNING * INTO v_app;

  -- Link uploaded draft evidence to the submitted application and retain securely
  UPDATE public.customer_evidence_documents
  SET application_id = v_app.id,
      member_id = v_member_id,
      retain_until = now() + interval '8 years'
  WHERE draft_id = p_draft_id
    AND user_id = v_uid
    AND is_current = true;

  UPDATE public.customer_application_drafts
  SET status = 'submitted',
      submitted_application_id = v_app.id,
      quote_snapshot = v_app.accepted_terms_snapshot
  WHERE id = p_draft_id;

  FOR v_consent_row IN SELECT * FROM jsonb_array_elements(p_consents) LOOP
    INSERT INTO public.customer_consents (
      user_id, application_id, consent_type, consent_version, accepted, quote_snapshot
    ) VALUES (
      v_uid,
      v_app.id,
      v_consent_row ->> 'consent_type',
      coalesce(v_consent_row ->> 'consent_version', 'v1'),
      true,
      v_app.accepted_terms_snapshot
    );
  END LOOP;

  INSERT INTO public.application_status_events (
    application_id, event_type, status_after, customer_message, actor_user_id
  ) VALUES (
    v_app.id,
    'submitted',
    'pending',
    'Application ' || v_app.application_code || ' submitted for verification.',
    v_uid
  );

  INSERT INTO public.customer_notifications (
    user_id, category, title, body, entity_type, entity_id
  ) VALUES (
    v_uid,
    'application',
    'Application submitted',
    'Your loan application ' || coalesce(v_app.application_code, '') || ' has been received for review.',
    'application',
    v_app.id
  );

  RETURN jsonb_build_object(
    'already_submitted', false,
    'application_id', v_app.id,
    'application_code', v_app.application_code,
    'status', v_app.status,
    'branch_id', v_app.branch_id,
    'created_at', v_app.created_at
  );
END;
$$;

-- =====================================================================
-- 6. Customer Resubmission, Revised Terms & Account Deletion RPCs
-- =====================================================================

CREATE OR REPLACE FUNCTION public.resubmit_corrected_application(
  p_application_id uuid,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_app public.loan_applications%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_application_owner(p_application_id, v_uid) THEN
    RAISE EXCEPTION 'Application not found' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_app FROM public.loan_applications WHERE id = p_application_id FOR UPDATE;
  IF v_app.source <> 'mobile' OR v_app.workflow_state <> 'correction_requested' OR v_app.status NOT IN ('pending', 'under_review') THEN
    RAISE EXCEPTION 'Application is not awaiting document correction';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.customer_evidence_documents d
    WHERE d.application_id = p_application_id
      AND d.is_current = true
      AND d.review_state = 'correction_requested'
  ) THEN
    RAISE EXCEPTION 'Please replace every document marked for correction before resubmitting';
  END IF;

  UPDATE public.loan_applications
  SET workflow_state = 'resubmitted',
      status = 'under_review',
      resubmitted_at = now(),
      correction_reason = NULL
  WHERE id = p_application_id;

  INSERT INTO public.application_status_events (
    application_id, event_type, status_after, customer_message, actor_user_id
  ) VALUES (
    p_application_id,
    'resubmitted',
    'under_review',
    coalesce(NULLIF(trim(coalesce(p_note, '')), ''), 'Updated documents submitted for staff review.'),
    v_uid
  );

  INSERT INTO public.customer_notifications (
    user_id, category, title, body, entity_type, entity_id
  ) VALUES (
    v_uid,
    'application',
    'Documents resubmitted',
    'Your updated documents for ' || coalesce(v_app.application_code, 'your application') || ' are under review.',
    'application',
    p_application_id
  );

  RETURN jsonb_build_object('application_id', p_application_id, 'status', 'under_review', 'workflow_state', 'resubmitted');
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_revised_application_terms(
  p_application_id uuid,
  p_quote_snapshot jsonb,
  p_consent_version text DEFAULT 'v1'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_app public.loan_applications%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_application_owner(p_application_id, v_uid) THEN
    RAISE EXCEPTION 'Application not found' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_app FROM public.loan_applications WHERE id = p_application_id FOR UPDATE;
  IF NOT v_app.terms_revision_required OR v_app.status NOT IN ('pending', 'under_review') THEN
    RAISE EXCEPTION 'No revised terms require confirmation';
  END IF;

  UPDATE public.loan_applications
  SET terms_revision_required = false,
      revised_terms_accepted_at = now(),
      accepted_terms_snapshot = coalesce(accepted_terms_snapshot, '{}'::jsonb) || jsonb_build_object(
        'revised_quote', p_quote_snapshot,
        'revised_accepted_at', now()
      )
  WHERE id = p_application_id;

  INSERT INTO public.customer_consents (
    user_id, application_id, consent_type, consent_version, accepted, quote_snapshot
  ) VALUES (
    v_uid, p_application_id, 'revised_terms_acceptance', coalesce(p_consent_version, 'v1'), true, p_quote_snapshot
  );

  INSERT INTO public.application_status_events (
    application_id, event_type, status_after, customer_message, actor_user_id
  ) VALUES (
    p_application_id, 'terms_reaccepted', v_app.status, 'Customer confirmed the revised loan terms.', v_uid
  );

  RETURN jsonb_build_object('application_id', p_application_id, 'terms_revision_required', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.request_customer_account_deletion(p_reason text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
  v_has_active boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.loans l
    WHERE public.is_loan_owner(l.id, v_uid) AND l.status = 'active'
  ) INTO v_has_active;

  INSERT INTO public.customer_deletion_requests (user_id, reason, status)
  VALUES (
    v_uid,
    NULLIF(trim(coalesce(p_reason, '')), ''),
    CASE WHEN v_has_active THEN 'declined_active_loan' ELSE 'requested' END
  )
  RETURNING id INTO v_id;

  IF NOT v_has_active THEN
    UPDATE public.customer_profiles SET deletion_requested_at = now() WHERE user_id = v_uid;
  END IF;

  RETURN v_id;
END;
$$;

-- =====================================================================
-- 7. Staff / Admin RPCs for Linkage, Evidence Review & Idempotent Approval
-- =====================================================================

CREATE OR REPLACE FUNCTION public.staff_confirm_member_link(
  p_user_id uuid,
  p_member_id uuid,
  p_link_request_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff uuid := auth.uid();
  v_link_id uuid;
BEGIN
  IF v_staff IS NULL OR NOT public.is_staff(v_staff) THEN
    RAISE EXCEPTION 'Staff access required' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.customer_member_links WHERE user_id = p_user_id AND status = 'verified' AND member_id <> p_member_id) THEN
    RAISE EXCEPTION 'This customer account is already linked to another member';
  END IF;
  IF EXISTS (SELECT 1 FROM public.customer_member_links WHERE member_id = p_member_id AND status = 'verified' AND user_id <> p_user_id) THEN
    RAISE EXCEPTION 'This member record is already linked to another customer account';
  END IF;

  SELECT id INTO v_link_id
  FROM public.customer_member_links
  WHERE user_id = p_user_id AND member_id = p_member_id AND status = 'verified';

  IF v_link_id IS NULL THEN
    INSERT INTO public.customer_member_links (
      user_id, member_id, status, link_request_id, verified_by, verified_at
    ) VALUES (
      p_user_id, p_member_id, 'verified', p_link_request_id, v_staff, now()
    )
    RETURNING id INTO v_link_id;
  END IF;

  IF p_link_request_id IS NOT NULL THEN
    UPDATE public.customer_link_requests
    SET status = 'approved',
        resolved_member_id = p_member_id,
        customer_message = 'Your profile is now linked to your verified member record.',
        reviewed_by = v_staff,
        reviewed_at = now()
    WHERE id = p_link_request_id AND user_id = p_user_id;
  END IF;

  -- Associate unlinked mobile applications by this user with the verified member
  UPDATE public.loan_applications
  SET member_id = p_member_id,
      ownership_verified = true
  WHERE submitted_by_user_id = p_user_id
    AND member_id IS NULL;

  IF NULLIF(trim(coalesce(p_notes, '')), '') IS NOT NULL THEN
    INSERT INTO public.staff_internal_notes (entity_type, entity_id, note, author_user_id)
    VALUES ('member_link', v_link_id, trim(p_notes), v_staff);
  END IF;

  INSERT INTO public.customer_notifications (
    user_id, category, title, body, entity_type, entity_id
  ) VALUES (
    p_user_id, 'account', 'Profile verified',
    'Your Swapno Credit member profile is verified and linked.', 'profile', p_user_id
  );

  RETURN v_link_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_revoke_member_link(
  p_link_id uuid,
  p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff uuid := auth.uid();
  v_link public.customer_member_links%ROWTYPE;
BEGIN
  IF v_staff IS NULL OR NOT (public.has_role(v_staff, 'admin') OR public.has_role(v_staff, 'branch_manager')) THEN
    RAISE EXCEPTION 'Admin or branch manager access required' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(trim(coalesce(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'A revocation reason is required';
  END IF;

  SELECT * INTO v_link FROM public.customer_member_links WHERE id = p_link_id FOR UPDATE;
  IF NOT FOUND OR v_link.status <> 'verified' THEN
    RAISE EXCEPTION 'Active verified link not found';
  END IF;

  UPDATE public.customer_member_links
  SET status = 'revoked',
      revoked_by = v_staff,
      revoked_at = now(),
      revocation_reason = trim(p_reason)
  WHERE id = p_link_id;

  INSERT INTO public.customer_notifications (
    user_id, category, title, body, entity_type, entity_id
  ) VALUES (
    v_link.user_id, 'account', 'Member link updated',
    'Your member profile link was revoked. Please contact support for assistance.', 'profile', v_link.user_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_review_mobile_application(
  p_application_id uuid,
  p_action text,
  p_customer_message text DEFAULT NULL,
  p_required_slots text[] DEFAULT NULL,
  p_internal_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff uuid := auth.uid();
  v_app public.loan_applications%ROWTYPE;
  v_slot text;
  v_doc_type text;
  v_doc_side text;
BEGIN
  IF v_staff IS NULL OR NOT public.is_staff(v_staff) THEN
    RAISE EXCEPTION 'Staff access required' USING ERRCODE = '42501';
  END IF;
  IF p_action NOT IN ('under_review', 'approve_all_evidence', 'request_correction', 'reject') THEN
    RAISE EXCEPTION 'Invalid review action';
  END IF;

  SELECT * INTO v_app FROM public.loan_applications WHERE id = p_application_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found';
  END IF;

  IF p_action = 'under_review' THEN
    UPDATE public.loan_applications
    SET status = 'under_review', workflow_state = 'under_review'
    WHERE id = p_application_id AND status IN ('pending', 'under_review');

    INSERT INTO public.application_status_events (application_id, event_type, status_after, customer_message, actor_user_id)
    VALUES (p_application_id, 'under_review', 'under_review', coalesce(p_customer_message, 'Your application is under review.'), v_staff);

  ELSIF p_action = 'approve_all_evidence' THEN
    UPDATE public.customer_evidence_documents
    SET review_state = 'approved',
        customer_correction_reason = NULL,
        reviewed_by = v_staff,
        reviewed_at = now()
    WHERE application_id = p_application_id AND is_current = true;

  ELSIF p_action = 'request_correction' THEN
    IF NULLIF(trim(coalesce(p_customer_message, '')), '') IS NULL OR p_required_slots IS NULL OR array_length(p_required_slots, 1) IS NULL THEN
      RAISE EXCEPTION 'Provide a customer-visible reason and at least one document slot to correct';
    END IF;

    UPDATE public.loan_applications
    SET status = 'under_review',
        workflow_state = 'correction_requested',
        correction_reason = trim(p_customer_message),
        correction_requested_at = now()
    WHERE id = p_application_id AND status IN ('pending', 'under_review');

    FOREACH v_slot IN ARRAY p_required_slots LOOP
      IF v_slot = 'aadhaar_front' THEN v_doc_type := 'aadhaar'; v_doc_side := 'front';
      ELSIF v_slot = 'aadhaar_back' THEN v_doc_type := 'aadhaar'; v_doc_side := 'back';
      ELSE v_doc_type := v_slot; v_doc_side := 'single';
      END IF;

      UPDATE public.customer_evidence_documents
      SET review_state = 'correction_requested',
          customer_correction_reason = trim(p_customer_message),
          reviewed_by = v_staff,
          reviewed_at = now()
      WHERE application_id = p_application_id
        AND doc_type = v_doc_type
        AND doc_side = v_doc_side
        AND is_current = true;
    END LOOP;

    INSERT INTO public.application_status_events (
      application_id, event_type, status_after, customer_message, required_action, actor_user_id
    ) VALUES (
      p_application_id, 'correction_requested', 'under_review', trim(p_customer_message),
      array_to_string(p_required_slots, ','), v_staff
    );

    IF v_app.submitted_by_user_id IS NOT NULL THEN
      INSERT INTO public.customer_notifications (user_id, category, title, body, entity_type, entity_id)
      VALUES (
        v_app.submitted_by_user_id, 'correction', 'Action needed on your application',
        'Please review and re-upload the requested document(s) for ' || coalesce(v_app.application_code, 'your application') || '.',
        'application', p_application_id
      );
    END IF;

  ELSIF p_action = 'reject' THEN
    UPDATE public.loan_applications
    SET status = 'rejected',
        workflow_state = 'rejected',
        correction_reason = NULLIF(trim(coalesce(p_customer_message, '')), '')
    WHERE id = p_application_id AND status IN ('pending', 'under_review');

    INSERT INTO public.application_status_events (
      application_id, event_type, status_after, customer_message, actor_user_id
    ) VALUES (
      p_application_id, 'rejected', 'rejected',
      coalesce(NULLIF(trim(coalesce(p_customer_message, '')), ''), 'Application was not approved.'), v_staff
    );

    IF v_app.submitted_by_user_id IS NOT NULL THEN
      INSERT INTO public.customer_notifications (user_id, category, title, body, entity_type, entity_id)
      VALUES (
        v_app.submitted_by_user_id, 'decision', 'Application status updated',
        'A decision is available for application ' || coalesce(v_app.application_code, '') || '.',
        'application', p_application_id
      );
    END IF;
  END IF;

  IF NULLIF(trim(coalesce(p_internal_note, '')), '') IS NOT NULL THEN
    INSERT INTO public.staff_internal_notes (entity_type, entity_id, note, author_user_id)
    VALUES ('application', p_application_id, trim(p_internal_note), v_staff);
  END IF;
END;
$$;

-- Promote approved mobile evidence & create/link member safely
CREATE OR REPLACE FUNCTION public.staff_promote_application_evidence_to_member(
  p_application_id uuid,
  p_member_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff uuid := auth.uid();
  v_app public.loan_applications%ROWTYPE;
  v_member_id uuid;
  v_personal jsonb;
  v_bank jsonb;
  v_aadhaar_front text;
  v_pan text;
  v_photo text;
  v_sig text;
  v_bank_proof text;
BEGIN
  IF v_staff IS NULL OR NOT public.is_staff(v_staff) THEN
    RAISE EXCEPTION 'Staff access required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_app FROM public.loan_applications WHERE id = p_application_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found'; END IF;

  v_personal := coalesce(v_app.accepted_terms_snapshot -> 'personal_details', '{}'::jsonb);
  SELECT storage_path INTO v_photo FROM public.customer_evidence_documents WHERE application_id = p_application_id AND doc_type = 'live_selfie' AND is_current = true AND review_state = 'approved';
  SELECT storage_path INTO v_sig FROM public.customer_evidence_documents WHERE application_id = p_application_id AND doc_type = 'handwritten_signature' AND is_current = true AND review_state = 'approved';
  SELECT storage_path INTO v_aadhaar_front FROM public.customer_evidence_documents WHERE application_id = p_application_id AND doc_type = 'aadhaar' AND doc_side = 'front' AND is_current = true AND review_state = 'approved';
  SELECT storage_path INTO v_pan FROM public.customer_evidence_documents WHERE application_id = p_application_id AND doc_type = 'pan' AND is_current = true AND review_state = 'approved';
  SELECT storage_path INTO v_bank_proof FROM public.customer_evidence_documents WHERE application_id = p_application_id AND doc_type = 'bank_proof' AND is_current = true AND review_state = 'approved';

  IF v_photo IS NULL OR v_sig IS NULL OR v_aadhaar_front IS NULL OR v_pan IS NULL OR v_bank_proof IS NULL THEN
    RAISE EXCEPTION 'All evidence items must be reviewed and approved before promoting to a member profile';
  END IF;

  SELECT d.bank_details INTO v_bank
  FROM public.customer_application_drafts d
  WHERE d.submitted_application_id = p_application_id
  LIMIT 1;
  v_bank := coalesce(v_bank, '{}'::jsonb);

  v_member_id := coalesce(p_member_id, v_app.member_id);
  IF v_member_id IS NULL THEN
    INSERT INTO public.members (
      full_name, phone, email, address, branch_id,
      aadhaar_number, pan_number,
      photo_url, signature_url, aadhaar_image_url, pan_image_url, bank_proof_url,
      account_holder_name, bank_name, bank_branch, account_number, ifsc_code
    ) VALUES (
      v_app.full_name, v_app.phone, v_app.email, v_personal ->> 'address', v_app.branch_id,
      NULLIF(v_personal ->> 'aadhaar_number', ''), NULLIF(upper(v_personal ->> 'pan_number'), ''),
      v_photo, v_sig, v_aadhaar_front, v_pan, v_bank_proof,
      NULLIF(v_bank ->> 'account_holder_name', ''),
      NULLIF(v_bank ->> 'bank_name', ''),
      NULLIF(v_bank ->> 'bank_branch', ''),
      NULLIF(v_bank ->> 'account_number', ''),
      NULLIF(upper(v_bank ->> 'ifsc_code'), '')
    )
    RETURNING id INTO v_member_id;
  ELSE
    -- Only fill missing legacy fields or update from explicitly approved evidence
    UPDATE public.members
    SET photo_url = coalesce(v_photo, photo_url),
        signature_url = coalesce(v_sig, signature_url),
        aadhaar_image_url = coalesce(v_aadhaar_front, aadhaar_image_url),
        pan_image_url = coalesce(v_pan, pan_image_url),
        bank_proof_url = coalesce(v_bank_proof, bank_proof_url)
    WHERE id = v_member_id;
  END IF;

  UPDATE public.customer_evidence_documents
  SET member_id = v_member_id,
      promoted_to_member_at = now()
  WHERE application_id = p_application_id AND is_current = true;

  UPDATE public.loan_applications
  SET member_id = v_member_id,
      ownership_verified = true
  WHERE id = p_application_id;

  IF v_app.submitted_by_user_id IS NOT NULL THEN
    PERFORM public.staff_confirm_member_link(v_app.submitted_by_user_id, v_member_id, NULL, 'Linked via approved mobile application');
  END IF;

  RETURN v_member_id;
END;
$$;

-- Transactional, idempotent non-weekly approval (prevents duplicate loans/schedules/fees on retry)
CREATE OR REPLACE FUNCTION public.approve_non_weekly_loan(
  p_application_id uuid,
  p_approved_date date,
  p_expected_updated_at timestamptz
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff uuid := auth.uid();
  a public.loan_applications%ROWTYPE;
  v_existing_code text;
  v_cash numeric;
  v_fee_percent numeric;
  v_fee_amount numeric;
  v_code text;
  v_loan_id uuid;
  v_is_daily boolean;
  v_tenure_days integer;
  v_total numeric;
  v_daily_emi numeric;
  v_emi_start date;
BEGIN
  IF v_staff IS NULL OR public.has_role(v_staff, 'admin') IS NOT TRUE THEN
    RAISE EXCEPTION 'Admin approval required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO a FROM public.loan_applications WHERE id = p_application_id FOR UPDATE;
  IF NOT FOUND OR a.loan_type = 'weekly' THEN
    RAISE EXCEPTION 'Non-weekly application not found';
  END IF;

  -- Idempotency if already approved
  SELECT loan_code INTO v_existing_code FROM public.loans WHERE application_id = a.id;
  IF FOUND THEN
    RETURN v_existing_code;
  END IF;

  IF a.status NOT IN ('pending', 'under_review') THEN
    RAISE EXCEPTION 'Application already processed';
  END IF;
  IF a.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Application changed. Refresh and review again.';
  END IF;

  IF p_approved_date IS NULL
     OR p_approved_date < (a.created_at AT TIME ZONE 'Asia/Kolkata')::date
     OR p_approved_date > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'Approved date must be between application date and today';
  END IF;

  v_is_daily := (a.loan_type = 'daily');
  IF v_is_daily AND a.emi_start_date IS NOT NULL AND p_approved_date > a.emi_start_date THEN
    RAISE EXCEPTION 'Approved date cannot be after the EMI start date';
  END IF;

  v_cash := public.admin_cash_in_hand();
  IF v_cash < a.amount THEN
    RAISE EXCEPTION 'Insufficient cash in hand for disbursement';
  END IF;

  v_code := 'SC-' || to_char(p_approved_date, 'YYYY') || '-' || upper(left(gen_random_uuid()::text, 4));
  v_tenure_days := coalesce(a.tenure_days, 120);
  IF v_is_daily THEN
    v_total := round(a.amount * (1 + a.interest_rate / 100.0), 2);
    v_daily_emi := round(v_total / v_tenure_days, 2);
    v_emi_start := coalesce(a.emi_start_date, p_approved_date);
  END IF;

  INSERT INTO public.loans (
    application_id, user_id, principal, remaining_balance, interest_rate, term_months,
    loan_type, status, loan_code, branch_id, start_date, approved_date,
    daily_emi, tenure_days, total_repayable
  ) VALUES (
    a.id, a.user_id, a.amount, a.amount, a.interest_rate, a.term_months,
    a.loan_type, 'active', v_code, a.branch_id,
    (p_approved_date::text || 'T00:00:00.000Z')::timestamptz,
    p_approved_date,
    CASE WHEN v_is_daily THEN v_daily_emi ELSE NULL END,
    CASE WHEN v_is_daily THEN v_tenure_days ELSE NULL END,
    CASE WHEN v_is_daily THEN v_total ELSE NULL END
  )
  RETURNING id INTO v_loan_id;

  IF v_is_daily THEN
    INSERT INTO public.loan_emi_schedule (loan_id, branch_id, installment_no, due_date, amount)
    SELECT v_loan_id, a.branch_id, n, v_emi_start + (n - 1),
      CASE WHEN n = v_tenure_days THEN v_total - v_daily_emi * (n - 1) ELSE v_daily_emi END
    FROM generate_series(1, v_tenure_days) AS n;
  END IF;

  SELECT coalesce(processing_fee_percent, 2) INTO v_fee_percent
  FROM public.site_settings ORDER BY created_at, id LIMIT 1;
  v_fee_amount := round(a.amount * v_fee_percent / 100.0, 2);

  INSERT INTO public.loan_processing_fees (
    loan_id, application_id, loan_code, borrower_name, loan_amount,
    fee_percent, fee_amount, fee_date, branch_id, created_by
  ) VALUES (
    v_loan_id, a.id, v_code, a.full_name, a.amount,
    v_fee_percent, v_fee_amount,
    (p_approved_date::text || 'T00:00:00.000Z')::timestamptz,
    a.branch_id, v_staff
  );

  UPDATE public.loan_applications SET status = 'approved' WHERE id = a.id;

  INSERT INTO public.application_status_events (
    application_id, event_type, status_after, customer_message, actor_user_id
  ) VALUES (
    a.id, 'approved', 'approved',
    'Loan ' || v_code || ' approved and active.', v_staff
  );

  IF a.submitted_by_user_id IS NOT NULL THEN
    INSERT INTO public.customer_notifications (
      user_id, category, title, body, entity_type, entity_id
    ) VALUES (
      a.submitted_by_user_id, 'decision', 'Loan approved',
      'Your loan application ' || coalesce(a.application_code, '') || ' has been approved.',
      'loan', v_loan_id
    );
  END IF;

  RETURN v_code;
END;
$$;

-- =====================================================================
-- 8. Customer-Scoped Read RPCs (No Sensitive Staff/Internal Fields)
-- =====================================================================

CREATE OR REPLACE FUNCTION public.get_customer_member_profile()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.customer_profiles%ROWTYPE;
  v_link public.customer_member_links%ROWTYPE;
  v_member public.members%ROWTYPE;
  v_branch_name text;
  v_req public.customer_link_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_profile FROM public.customer_profiles WHERE user_id = v_uid;
  SELECT * INTO v_link FROM public.customer_member_links WHERE user_id = v_uid AND status = 'verified' LIMIT 1;
  SELECT * INTO v_req FROM public.customer_link_requests WHERE user_id = v_uid ORDER BY created_at DESC LIMIT 1;

  IF v_link.id IS NOT NULL THEN
    SELECT * INTO v_member FROM public.members WHERE id = v_link.member_id;
    SELECT name INTO v_branch_name FROM public.branches WHERE id = v_member.branch_id;
  END IF;

  RETURN jsonb_build_object(
    'profile', to_jsonb(v_profile),
    'member_link', CASE WHEN v_link.id IS NOT NULL THEN jsonb_build_object(
      'id', v_link.id,
      'status', v_link.status,
      'verified_at', v_link.verified_at,
      'member_id', v_member.id,
      'member_code', v_member.member_code,
      'full_name', v_member.full_name,
      'phone', v_member.phone,
      'address', v_member.address,
      'branch_id', v_member.branch_id,
      'branch_name', v_branch_name,
      'masked_aadhaar', CASE WHEN v_member.aadhaar_number IS NOT NULL AND char_length(v_member.aadhaar_number) >= 4
        THEN 'XXXX XXXX ' || right(v_member.aadhaar_number, 4) ELSE NULL END,
      'masked_pan', CASE WHEN v_member.pan_number IS NOT NULL AND char_length(v_member.pan_number) >= 4
        THEN left(v_member.pan_number, 2) || 'XXXXXX' || right(v_member.pan_number, 2) ELSE NULL END,
      'masked_account', CASE WHEN v_member.account_number IS NOT NULL AND char_length(v_member.account_number) >= 4
        THEN repeat('X', greatest(4, char_length(v_member.account_number) - 4)) || right(v_member.account_number, 4) ELSE NULL END,
      'bank_name', v_member.bank_name,
      'ifsc_code', v_member.ifsc_code,
      'has_photo', (v_member.photo_url IS NOT NULL),
      'has_signature', (v_member.signature_url IS NOT NULL),
      'has_aadhaar', (v_member.aadhaar_image_url IS NOT NULL),
      'has_pan', (v_member.pan_image_url IS NOT NULL),
      'has_bank_proof', (v_member.bank_proof_url IS NOT NULL)
    ) ELSE NULL END,
    'latest_link_request', CASE WHEN v_req.id IS NOT NULL THEN jsonb_build_object(
      'id', v_req.id,
      'status', v_req.status,
      'requested_member_code', v_req.requested_member_code,
      'customer_message', v_req.customer_message,
      'created_at', v_req.created_at
    ) ELSE NULL END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_customer_loans()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', l.id,
      'application_id', l.application_id,
      'loan_code', l.loan_code,
      'loan_type', l.loan_type,
      'status', l.status,
      'principal', l.principal,
      'remaining_balance', l.remaining_balance,
      'interest_rate', l.interest_rate,
      'term_months', l.term_months,
      'tenure_weeks', l.tenure_weeks,
      'tenure_days', l.tenure_days,
      'weekly_emi', l.weekly_emi,
      'daily_emi', l.daily_emi,
      'total_repayable', l.total_repayable,
      'start_date', l.start_date,
      'approved_date', l.approved_date,
      'emi_start_date', l.emi_start_date,
      'branch_id', l.branch_id,
      'branch_name', b.name,
      'fee_percent', f.fee_percent,
      'fee_amount', f.fee_amount,
      'created_at', l.created_at
    )
    ORDER BY l.created_at DESC
  ), '[]'::jsonb)
  FROM public.loans l
  LEFT JOIN public.branches b ON b.id = l.branch_id
  LEFT JOIN public.loan_processing_fees f ON f.loan_id = l.id
  WHERE public.is_loan_owner(l.id, auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.get_customer_loan_detail(p_loan_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_loan jsonb;
  v_schedule jsonb;
  v_payments jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_loan_owner(p_loan_id, v_uid) THEN
    RAISE EXCEPTION 'Loan not found or access denied' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'id', l.id,
    'application_id', l.application_id,
    'application_code', a.application_code,
    'borrower_name', coalesce(m.full_name, a.full_name),
    'borrower_phone', coalesce(m.phone, a.phone),
    'borrower_address', coalesce(m.address, a.accepted_terms_snapshot -> 'personal_details' ->> 'address'),
    'loan_code', l.loan_code,
    'loan_type', l.loan_type,
    'status', l.status,
    'principal', l.principal,
    'remaining_balance', l.remaining_balance,
    'interest_rate', l.interest_rate,
    'term_months', l.term_months,
    'tenure_weeks', l.tenure_weeks,
    'tenure_days', l.tenure_days,
    'weekly_emi', l.weekly_emi,
    'daily_emi', l.daily_emi,
    'total_repayable', l.total_repayable,
    'start_date', l.start_date,
    'approved_date', l.approved_date,
    'emi_start_date', l.emi_start_date,
    'branch_id', l.branch_id,
    'branch_name', b.name,
    'fee_percent', f.fee_percent,
    'fee_amount', f.fee_amount,
    'created_at', l.created_at
  )
  INTO v_loan
  FROM public.loans l
  JOIN public.loan_applications a ON a.id = l.application_id
  LEFT JOIN public.members m ON m.id = a.member_id
  LEFT JOIN public.branches b ON b.id = l.branch_id
  LEFT JOIN public.loan_processing_fees f ON f.loan_id = l.id
  WHERE l.id = p_loan_id;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'installment_no', s.installment_no,
      'due_date', s.due_date,
      'amount', s.amount,
      'paid_amount', s.paid_amount,
      'paid_date', s.paid_date,
      'payment_id', s.payment_id,
      'status', s.status
    )
    ORDER BY s.installment_no ASC
  ), '[]'::jsonb)
  INTO v_schedule
  FROM public.loan_emi_schedule s
  WHERE s.loan_id = p_loan_id;

  -- Omit internal gateway expense fields from borrower receipt payload
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id,
      'loan_id', p.loan_id,
      'amount', p.amount,
      'principal_portion', p.principal_portion,
      'interest_portion', p.interest_portion,
      'payment_date', p.payment_date,
      'payment_method', coalesce(p.payment_method, 'normal'),
      'status', p.status,
      'created_at', p.created_at
    )
    ORDER BY p.payment_date DESC, p.created_at DESC
  ), '[]'::jsonb)
  INTO v_payments
  FROM public.loan_payments p
  WHERE p.loan_id = p_loan_id;

  RETURN jsonb_build_object(
    'loan', v_loan,
    'schedule', v_schedule,
    'payments', v_payments
  );
END;
$$;

-- Restrict RPC grants cleanly
REVOKE ALL ON FUNCTION public.upsert_customer_profile(text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_customer_profile(text, text, text, text, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.request_member_link(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_member_link(text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.issue_camera_capture_intent(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_camera_capture_intent(uuid, text, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.submit_customer_loan_application(uuid, text, text, numeric, numeric, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_customer_loan_application(uuid, text, text, numeric, numeric, jsonb, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.resubmit_corrected_application(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resubmit_corrected_application(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.accept_revised_application_terms(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_revised_application_terms(uuid, jsonb, text) TO authenticated;

REVOKE ALL ON FUNCTION public.request_customer_account_deletion(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_customer_account_deletion(text) TO authenticated;

REVOKE ALL ON FUNCTION public.staff_confirm_member_link(uuid, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_confirm_member_link(uuid, uuid, uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.staff_revoke_member_link(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_revoke_member_link(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.staff_review_mobile_application(uuid, text, text, text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_review_mobile_application(uuid, text, text, text[], text) TO authenticated;

REVOKE ALL ON FUNCTION public.staff_promote_application_evidence_to_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_promote_application_evidence_to_member(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.approve_non_weekly_loan(uuid, date, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_non_weekly_loan(uuid, date, timestamptz) TO authenticated;

REVOKE ALL ON FUNCTION public.get_customer_member_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_customer_member_profile() TO authenticated;

REVOKE ALL ON FUNCTION public.get_customer_loans() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_customer_loans() TO authenticated;

REVOKE ALL ON FUNCTION public.get_customer_loan_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_customer_loan_detail(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
