-- Swapno Credit Customer Mobile App — Automatic Member Profile on Registration
-- Forward-only, ordered after 20261229000300_customer_mobile_storage_and_rls.sql
BEGIN;

-- =====================================================================
-- 1. Idempotent Helper to Auto-Create & Link a Customer's Member Profile
-- =====================================================================

CREATE OR REPLACE FUNCTION public.ensure_customer_member_profile(
  p_user_id uuid,
  p_full_name text,
  p_email text,
  p_phone text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_branch_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member_id uuid;
  v_branch_id uuid;
  v_name text := trim(coalesce(p_full_name, ''));
  v_email text := NULLIF(trim(coalesce(p_email, '')), '');
  v_phone text := NULLIF(regexp_replace(coalesce(p_phone, ''), '\s+', '', 'g'), '');
  v_address text := NULLIF(trim(coalesce(p_address, '')), '');
BEGIN
  IF p_user_id IS NULL OR public.is_staff(p_user_id) THEN
    RETURN NULL;
  END IF;

  IF v_phone IS NOT NULL AND v_phone !~ '^[6-9][0-9]{9}$' THEN
    v_phone := NULL;
  END IF;

  IF char_length(v_name) < 2 THEN
    v_name := coalesce(NULLIF(split_part(coalesce(v_email, 'Customer'), '@', 1), ''), 'Customer');
  END IF;
  IF char_length(v_name) > 100 THEN
    v_name := left(v_name, 100);
  END IF;

  -- 1. Already linked to a verified member? Only backfill missing contact/address fields safely.
  SELECT cml.member_id
  INTO v_member_id
  FROM public.customer_member_links cml
  WHERE cml.user_id = p_user_id
    AND cml.status = 'verified'
  LIMIT 1;

  IF v_member_id IS NOT NULL THEN
    UPDATE public.members
    SET phone = coalesce(public.members.phone, v_phone),
        email = coalesce(public.members.email, v_email),
        address = coalesce(public.members.address, v_address)
    WHERE id = v_member_id
      AND (
        (public.members.phone IS NULL AND v_phone IS NOT NULL) OR
        (public.members.email IS NULL AND v_email IS NOT NULL) OR
        (public.members.address IS NULL AND v_address IS NOT NULL)
      );
    RETURN v_member_id;
  END IF;

  -- 2. Do not auto-create if a manual linkage request is already pending staff review.
  IF EXISTS (
    SELECT 1
    FROM public.customer_link_requests clr
    WHERE clr.user_id = p_user_id
      AND clr.status = 'pending'
  ) THEN
    RETURN NULL;
  END IF;

  -- 3. Resolve branch (requested branch if valid, else first active branch).
  IF p_branch_id IS NOT NULL THEN
    SELECT b.id INTO v_branch_id FROM public.branches b WHERE b.id = p_branch_id LIMIT 1;
  END IF;
  IF v_branch_id IS NULL THEN
    SELECT b.id INTO v_branch_id FROM public.branches b ORDER BY b.branch_code ASC LIMIT 1;
  END IF;

  -- 4. Create a fresh member record for this registered customer (never auto-link by unverified phone/email).
  BEGIN
    INSERT INTO public.members (
      full_name, phone, email, address, branch_id
    ) VALUES (
      v_name, v_phone, v_email, v_address, v_branch_id
    )
    RETURNING id INTO v_member_id;
  EXCEPTION
    WHEN unique_violation THEN
      -- If production enforces uniqueness on phone/email and an offline member already exists,
      -- queue a safe staff verification request instead of failing signup or exposing existing data.
      INSERT INTO public.customer_link_requests (
        user_id, requested_phone, status, customer_message
      ) VALUES (
        p_user_id,
        v_phone,
        'pending',
        'A branch record with similar contact details may already exist. Staff will verify and link your member profile.'
      )
      ON CONFLICT DO NOTHING;

      RETURN NULL;
  END;

  INSERT INTO public.customer_member_links (
    user_id, member_id, status, verified_by, verified_at
  ) VALUES (
    p_user_id, v_member_id, 'verified', p_user_id, now()
  )
  ON CONFLICT DO NOTHING;

  INSERT INTO public.customer_notifications (
    user_id, category, title, body, entity_type, entity_id
  ) VALUES (
    p_user_id,
    'account',
    'Member profile created',
    'Your Swapno Credit member profile has been automatically created.',
    'profile',
    p_user_id
  );

  RETURN v_member_id;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_customer_member_profile(uuid, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_customer_member_profile(uuid, text, text, text, text, uuid) TO service_role;

-- =====================================================================
-- 2. Trigger on auth.users to Auto-Create Member Profile at Registration
-- =====================================================================

CREATE OR REPLACE FUNCTION public.handle_new_customer_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_meta jsonb := coalesce(NEW.raw_user_meta_data, '{}'::jsonb);
  v_email text := coalesce(NEW.email, '');
  v_name text := trim(coalesce(v_meta ->> 'full_name', ''));
  v_phone text := NULLIF(regexp_replace(coalesce(v_meta ->> 'phone', ''), '\s+', '', 'g'), '');
  v_lang text := CASE WHEN (v_meta ->> 'preferred_language') = 'bn' THEN 'bn' ELSE 'en' END;
  v_terms_ver text := NULLIF(trim(coalesce(v_meta ->> 'terms_version', '')), '');
  v_privacy_ver text := NULLIF(trim(coalesce(v_meta ->> 'privacy_version', '')), '');
  v_branch_raw text := NULLIF(trim(coalesce(v_meta ->> 'branch_id', '')), '');
  v_branch_id uuid;
BEGIN
  -- Only run for customer app registrations, never staff/admin accounts
  IF coalesce(v_meta ->> 'account_type', '') <> 'customer' OR public.is_staff(NEW.id) THEN
    RETURN NEW;
  END IF;

  IF char_length(v_name) < 2 THEN
    v_name := coalesce(NULLIF(split_part(v_email, '@', 1), ''), 'Customer');
  END IF;
  IF char_length(v_name) < 2 THEN
    v_name := 'Customer';
  END IF;
  IF char_length(v_name) > 100 THEN
    v_name := left(v_name, 100);
  END IF;

  IF v_phone IS NOT NULL AND v_phone !~ '^[6-9][0-9]{9}$' THEN
    v_phone := NULL;
  END IF;

  IF v_branch_raw IS NOT NULL AND v_branch_raw ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    v_branch_id := v_branch_raw::uuid;
  END IF;

  INSERT INTO public.customer_profiles (
    user_id, full_name, email, phone, preferred_language,
    terms_version, privacy_version, terms_accepted_at, privacy_accepted_at
  ) VALUES (
    NEW.id,
    v_name,
    v_email,
    v_phone,
    v_lang,
    v_terms_ver,
    v_privacy_ver,
    CASE WHEN v_terms_ver IS NOT NULL THEN now() ELSE NULL END,
    CASE WHEN v_privacy_ver IS NOT NULL THEN now() ELSE NULL END
  )
  ON CONFLICT (user_id) DO NOTHING;

  IF v_terms_ver IS NOT NULL THEN
    INSERT INTO public.customer_consents (user_id, consent_type, consent_version, accepted)
    VALUES (NEW.id, 'terms_of_service', v_terms_ver, true);
  END IF;

  IF v_privacy_ver IS NOT NULL THEN
    INSERT INTO public.customer_consents (user_id, consent_type, consent_version, accepted)
    VALUES (NEW.id, 'privacy_policy', v_privacy_ver, true);
  END IF;

  PERFORM public.ensure_customer_member_profile(
    NEW.id, v_name, v_email, v_phone, NULL, v_branch_id
  );

  RETURN NEW;
EXCEPTION
  WHEN OTHERS THEN
    RAISE WARNING 'handle_new_customer_member failed for user %: %', NEW.id, SQLERRM;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_customer_auth_user_created ON auth.users;
CREATE TRIGGER on_customer_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_customer_member();

-- =====================================================================
-- 3. Update upsert_customer_profile & KYC Promotion RPCs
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
  v_address text := NULLIF(trim(coalesce(p_address, '')), '');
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
    v_uid, v_name, v_email, v_phone, v_address, v_lang,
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

  IF p_terms_version IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.customer_consents c
    WHERE c.user_id = v_uid
      AND c.application_id IS NULL
      AND c.consent_type = 'terms_of_service'
      AND c.consent_version = p_terms_version
  ) THEN
    INSERT INTO public.customer_consents (user_id, consent_type, consent_version, accepted)
    VALUES (v_uid, 'terms_of_service', p_terms_version, true);
  END IF;

  IF p_privacy_version IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.customer_consents c
    WHERE c.user_id = v_uid
      AND c.application_id IS NULL
      AND c.consent_type = 'privacy_policy'
      AND c.consent_version = p_privacy_version
  ) THEN
    INSERT INTO public.customer_consents (user_id, consent_type, consent_version, accepted)
    VALUES (v_uid, 'privacy_policy', p_privacy_version, true);
  END IF;

  PERFORM public.ensure_customer_member_profile(
    v_uid, v_name, v_email, v_row.phone, v_row.address, NULL
  );

  RETURN to_jsonb(v_row);
END;
$$;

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
    UPDATE public.members
    SET address = coalesce(NULLIF(v_personal ->> 'address', ''), address),
        aadhaar_number = coalesce(NULLIF(v_personal ->> 'aadhaar_number', ''), aadhaar_number),
        pan_number = coalesce(NULLIF(upper(v_personal ->> 'pan_number'), ''), pan_number),
        account_holder_name = coalesce(NULLIF(v_bank ->> 'account_holder_name', ''), account_holder_name),
        bank_name = coalesce(NULLIF(v_bank ->> 'bank_name', ''), bank_name),
        bank_branch = coalesce(NULLIF(v_bank ->> 'bank_branch', ''), bank_branch),
        account_number = coalesce(NULLIF(v_bank ->> 'account_number', ''), account_number),
        ifsc_code = coalesce(NULLIF(upper(v_bank ->> 'ifsc_code'), ''), ifsc_code),
        photo_url = coalesce(v_photo, photo_url),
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

-- =====================================================================
-- 4. One-Time Idempotent Backfill for Earlier Customer Registrations
-- =====================================================================

DO $$
DECLARE
  r RECORD;
  v_email text;
  v_name text;
  v_phone text;
  v_lang text;
BEGIN
  FOR r IN
    SELECT
      u.id AS user_id,
      coalesce(u.email, cp.email, '') AS email,
      coalesce(cp.full_name, NULLIF(trim(coalesce(u.raw_user_meta_data ->> 'full_name', '')), '')) AS raw_name,
      coalesce(cp.phone, NULLIF(regexp_replace(coalesce(u.raw_user_meta_data ->> 'phone', ''), '\s+', '', 'g'), '')) AS raw_phone,
      cp.address,
      coalesce(cp.preferred_language, CASE WHEN (u.raw_user_meta_data ->> 'preferred_language') = 'bn' THEN 'bn' ELSE 'en' END) AS lang
    FROM auth.users u
    LEFT JOIN public.customer_profiles cp ON cp.user_id = u.id
    WHERE NOT public.is_staff(u.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.customer_member_links cml
        WHERE cml.user_id = u.id AND cml.status = 'verified'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.customer_link_requests clr
        WHERE clr.user_id = u.id AND clr.status = 'pending'
      )
      AND (
        cp.user_id IS NOT NULL
        OR coalesce(u.raw_user_meta_data ->> 'account_type', '') = 'customer'
        OR (u.raw_user_meta_data ? 'preferred_language')
      )
  LOOP
    v_email := r.email;
    v_name := trim(coalesce(r.raw_name, ''));
    IF char_length(v_name) < 2 THEN
      v_name := coalesce(NULLIF(split_part(v_email, '@', 1), ''), 'Customer');
    END IF;
    IF char_length(v_name) < 2 THEN
      v_name := 'Customer';
    END IF;
    IF char_length(v_name) > 100 THEN
      v_name := left(v_name, 100);
    END IF;

    v_phone := r.raw_phone;
    IF v_phone IS NOT NULL AND v_phone !~ '^[6-9][0-9]{9}$' THEN
      v_phone := NULL;
    END IF;

    v_lang := CASE WHEN r.lang = 'bn' THEN 'bn' ELSE 'en' END;

    INSERT INTO public.customer_profiles (
      user_id, full_name, email, phone, address, preferred_language
    ) VALUES (
      r.user_id, v_name, v_email, v_phone, r.address, v_lang
    )
    ON CONFLICT (user_id) DO NOTHING;

    PERFORM public.ensure_customer_member_profile(
      r.user_id, v_name, v_email, v_phone, r.address, NULL
    );
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
