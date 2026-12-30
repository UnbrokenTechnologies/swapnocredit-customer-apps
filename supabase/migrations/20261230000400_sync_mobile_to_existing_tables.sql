-- Swapno Credit Customer Mobile App — Zero-Website-Change Sync to Existing Tables
-- Forward-only, ordered after 20261230000300_auto_create_member_on_registration.sql
-- Ensures existing website Admin Members & Admin Applications work out-of-the-box without patches.
BEGIN;

-- =====================================================================
-- 1. Sync Mobile KYC & Bank Details directly to public.members on Submit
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
  v_photo_path text;
  v_sig_path text;
  v_aadhaar_front_path text;
  v_pan_path text;
  v_bank_proof_path text;
  v_app public.loan_applications%ROWTYPE;
  v_consent_row jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(trim(p_idempotency_key)) < 8 THEN
    RAISE EXCEPTION 'Valid idempotency key required';
  END IF;

  -- Idempotency check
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

  -- Verify loan type & rate against active configuration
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

  -- Resolve or auto-create verified member link & branch
  SELECT cml.member_id, m.branch_id
  INTO v_member_id, v_member_branch_id
  FROM public.customer_member_links cml
  JOIN public.members m ON m.id = cml.member_id
  WHERE cml.user_id = v_uid AND cml.status = 'verified'
  LIMIT 1;

  IF v_member_id IS NULL THEN
    v_member_id := public.ensure_customer_member_profile(
      v_uid, v_full_name, v_email, v_phone, v_address, v_draft.branch_id
    );
    IF v_member_id IS NOT NULL THEN
      SELECT m.branch_id INTO v_member_branch_id FROM public.members m WHERE m.id = v_member_id;
    END IF;
  END IF;

  v_branch_id := coalesce(v_member_branch_id, v_draft.branch_id);
  IF v_branch_id IS NULL THEN
    SELECT id INTO v_branch_id FROM public.branches ORDER BY branch_code ASC LIMIT 1;
  END IF;
  IF v_branch_id IS NULL THEN
    RAISE EXCEPTION 'No branch is configured. Please contact support.';
  END IF;

  -- Verify all 6 mandatory evidence slots are present and camera slots used valid intents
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
      retain_until = now() + interval '8 years',
      promoted_to_member_at = CASE
        WHEN v_member_id IS NOT NULL AND storage_bucket = 'member-documents' THEN now()
        ELSE promoted_to_member_at
      END
  WHERE draft_id = p_draft_id
    AND user_id = v_uid
    AND is_current = true;

  -- Immediately sync submitted KYC & bank details + member-documents paths to existing public.members
  -- so the existing website Admin Members panel sees everything without extra code changes.
  IF v_member_id IS NOT NULL THEN
    SELECT storage_path INTO v_photo_path
    FROM public.customer_evidence_documents
    WHERE application_id = v_app.id AND doc_type = 'live_selfie' AND is_current = true AND storage_bucket = 'member-documents';

    SELECT storage_path INTO v_sig_path
    FROM public.customer_evidence_documents
    WHERE application_id = v_app.id AND doc_type = 'handwritten_signature' AND is_current = true AND storage_bucket = 'member-documents';

    SELECT storage_path INTO v_aadhaar_front_path
    FROM public.customer_evidence_documents
    WHERE application_id = v_app.id AND doc_type = 'aadhaar' AND doc_side = 'front' AND is_current = true AND storage_bucket = 'member-documents';

    SELECT storage_path INTO v_pan_path
    FROM public.customer_evidence_documents
    WHERE application_id = v_app.id AND doc_type = 'pan' AND is_current = true AND storage_bucket = 'member-documents';

    SELECT storage_path INTO v_bank_proof_path
    FROM public.customer_evidence_documents
    WHERE application_id = v_app.id AND doc_type = 'bank_proof' AND is_current = true AND storage_bucket = 'member-documents';

    UPDATE public.members
    SET full_name = v_full_name,
        phone = v_phone,
        email = coalesce(NULLIF(v_email, ''), email),
        address = v_address,
        branch_id = coalesce(branch_id, v_branch_id),
        aadhaar_number = coalesce(NULLIF(v_aadhaar, ''), aadhaar_number),
        pan_number = v_pan,
        account_holder_name = v_bank_holder,
        bank_name = v_bank_name,
        bank_branch = NULLIF(v_bank_branch, ''),
        account_number = v_account_no,
        ifsc_code = v_ifsc,
        photo_url = coalesce(v_photo_path, photo_url),
        signature_url = coalesce(v_sig_path, signature_url),
        aadhaar_image_url = coalesce(v_aadhaar_front_path, aadhaar_image_url),
        pan_image_url = coalesce(v_pan_path, pan_image_url),
        bank_proof_url = coalesce(v_bank_proof_path, bank_proof_url)
    WHERE id = v_member_id;
  END IF;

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
-- 2. Allow Existing Website Admin Approval Without Extra Web UI Patches
-- =====================================================================

CREATE OR REPLACE FUNCTION public.guard_mobile_application_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_present_slots integer;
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

    -- Ensure all 6 mandatory KYC & camera evidence items exist on the application
    SELECT count(*) INTO v_present_slots
    FROM public.customer_evidence_documents d
    WHERE d.application_id = NEW.id
      AND d.is_current = true
      AND d.review_state <> 'rejected'
      AND (
        (d.doc_type = 'live_selfie' AND d.doc_side = 'single') OR
        (d.doc_type = 'handwritten_signature' AND d.doc_side = 'single') OR
        (d.doc_type = 'aadhaar' AND d.doc_side = 'front') OR
        (d.doc_type = 'aadhaar' AND d.doc_side = 'back') OR
        (d.doc_type = 'pan' AND d.doc_side = 'single') OR
        (d.doc_type = 'bank_proof' AND d.doc_side = 'single')
      );

    IF v_present_slots < 6 THEN
      RAISE EXCEPTION 'All 6 KYC and camera evidence items must be present before loan approval';
    END IF;

    NEW.ownership_verified := true;
    NEW.workflow_state := 'approved';
  ELSIF NEW.source = 'mobile' AND NEW.status = 'rejected' AND OLD.status IS DISTINCT FROM 'rejected' THEN
    NEW.workflow_state := 'rejected';
  ELSIF NEW.source = 'mobile' AND NEW.status = 'under_review' AND OLD.status IS DISTINCT FROM 'under_review' THEN
    IF NEW.workflow_state = 'submitted' THEN
      NEW.workflow_state := 'under_review';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Sync status updates performed from the existing website Admin UI back to mobile timeline & inbox
CREATE OR REPLACE FUNCTION public.handle_mobile_application_status_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_event_type text;
  v_msg text;
  v_notif_title text;
  v_notif_body text;
BEGIN
  IF NEW.source <> 'mobile' OR NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'approved' THEN
    UPDATE public.customer_evidence_documents
    SET review_state = 'approved',
        reviewed_by = coalesce(reviewed_by, auth.uid()),
        reviewed_at = coalesce(reviewed_at, now())
    WHERE application_id = NEW.id
      AND is_current = true
      AND review_state <> 'approved';

    v_event_type := 'approved';
    v_msg := 'Application ' || coalesce(NEW.application_code, '') || ' approved.';
    v_notif_title := 'Loan approved';
    v_notif_body := 'Your loan application ' || coalesce(NEW.application_code, '') || ' has been approved.';
  ELSIF NEW.status = 'rejected' THEN
    v_event_type := 'rejected';
    v_msg := coalesce(NULLIF(trim(coalesce(NEW.correction_reason, '')), ''), 'Application was not approved.');
    v_notif_title := 'Application status updated';
    v_notif_body := 'A decision is available for application ' || coalesce(NEW.application_code, '') || '.';
  ELSIF NEW.status = 'under_review' THEN
    v_event_type := 'under_review';
    v_msg := 'Your application is under review.';
    v_notif_title := 'Application under review';
    v_notif_body := 'Application ' || coalesce(NEW.application_code, '') || ' is being reviewed by staff.';
  ELSE
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.application_status_events e
    WHERE e.application_id = NEW.id
      AND e.event_type = v_event_type
      AND e.created_at = now()
  ) THEN
    INSERT INTO public.application_status_events (
      application_id, event_type, status_after, customer_message, actor_user_id
    ) VALUES (
      NEW.id, v_event_type, NEW.status, v_msg, auth.uid()
    );

    IF NEW.submitted_by_user_id IS NOT NULL THEN
      INSERT INTO public.customer_notifications (
        user_id, category, title, body, entity_type, entity_id
      ) VALUES (
        NEW.submitted_by_user_id,
        CASE WHEN NEW.status IN ('approved', 'rejected') THEN 'decision' ELSE 'application' END,
        v_notif_title,
        v_notif_body,
        'application',
        NEW.id
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_handle_mobile_application_status_sync ON public.loan_applications;
CREATE TRIGGER trg_handle_mobile_application_status_sync
  AFTER UPDATE ON public.loan_applications
  FOR EACH ROW EXECUTE FUNCTION public.handle_mobile_application_status_sync();

NOTIFY pgrst, 'reload schema';
COMMIT;
