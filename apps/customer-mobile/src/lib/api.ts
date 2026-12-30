import { Platform } from "react-native";
import { supabase } from "./supabase";
import { appEnv } from "./env";
import type { LoanOption } from "@/domain/loanCalculations";

export interface SiteSettingsRecord {
  id: string;
  company_name: string;
  company_address: string | null;
  company_email: string | null;
  company_phone: string | null;
  logo_url: string | null;
  tagline: string | null;
  processing_fee_percent: number;
  weekly_processing_fee_percent: number;
}

export interface BranchRecord {
  id: string;
  branch_code: string;
  name: string;
  address: string | null;
  phone: string | null;
}

export interface CustomerMemberProfilePayload {
  profile: {
    user_id: string;
    full_name: string;
    email: string;
    phone: string | null;
    phone_verified: boolean;
    address: string | null;
    preferred_language: "en" | "bn";
    terms_version: string | null;
    privacy_version: string | null;
    deletion_requested_at: string | null;
  } | null;
  member_link: {
    id: string;
    status: string;
    verified_at: string;
    member_id: string;
    member_code: string | null;
    full_name: string;
    phone: string | null;
    address: string | null;
    branch_id: string | null;
    branch_name: string | null;
    masked_aadhaar: string | null;
    masked_pan: string | null;
    masked_account: string | null;
    bank_name: string | null;
    ifsc_code: string | null;
    has_photo: boolean;
    has_signature: boolean;
    has_aadhaar: boolean;
    has_pan: boolean;
    has_bank_proof: boolean;
  } | null;
  latest_link_request: {
    id: string;
    status: string;
    requested_member_code: string | null;
    customer_message: string | null;
    created_at: string;
  } | null;
}

export interface CustomerDraftRecord {
  id: string;
  user_id: string;
  status: "draft" | "submitted" | "abandoned";
  current_step: "product" | "personal" | "bank" | "camera" | "documents" | "review";
  loan_type: string | null;
  interest_rate: number | null;
  amount: number | null;
  purpose: string | null;
  term_months: number | null;
  tenure_weeks: number | null;
  tenure_days: number | null;
  branch_id: string | null;
  personal_details: Record<string, string>;
  bank_details: Record<string, string>;
  quote_snapshot: Record<string, unknown> | null;
  updated_at: string;
}

export interface EvidenceDocumentRecord {
  id: string;
  doc_type: "live_selfie" | "handwritten_signature" | "aadhaar" | "pan" | "bank_proof";
  doc_side: "single" | "front" | "back";
  bank_proof_subtype: "passbook" | "cancelled_cheque" | null;
  version: number;
  byte_size: number;
  review_state: "pending" | "approved" | "correction_requested" | "rejected" | "superseded";
  customer_correction_reason: string | null;
  created_at: string;
}

export interface CustomerApplicationRecord {
  id: string;
  application_code: string | null;
  amount: number;
  purpose: string;
  term_months: number;
  status: "pending" | "under_review" | "approved" | "rejected";
  workflow_state: string;
  loan_type: string;
  interest_rate: number;
  tenure_weeks: number | null;
  tenure_days: number | null;
  emi_start_date: string | null;
  branch_id: string;
  source: string;
  terms_revision_required: boolean;
  correction_reason: string | null;
  accepted_terms_snapshot: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface ApplicationStatusEventRecord {
  id: string;
  application_id: string;
  event_type: string;
  status_after: string;
  customer_message: string | null;
  required_action: string | null;
  created_at: string;
}

export interface CustomerLoanSummary {
  id: string;
  application_id: string;
  loan_code: string | null;
  loan_type: string;
  status: "active" | "paid_off" | "defaulted";
  principal: number;
  remaining_balance: number;
  interest_rate: number;
  term_months: number;
  tenure_weeks: number | null;
  tenure_days: number | null;
  weekly_emi: number | null;
  daily_emi: number | null;
  total_repayable: number | null;
  start_date: string;
  approved_date: string | null;
  emi_start_date: string | null;
  branch_id: string;
  branch_name: string | null;
  fee_percent: number | null;
  fee_amount: number | null;
  created_at: string;
}

export interface CustomerLoanDetailPayload {
  loan: CustomerLoanSummary & {
    application_code: string | null;
    borrower_name: string;
    borrower_phone: string | null;
    borrower_address: string | null;
  };
  schedule: {
    id: string;
    installment_no: number;
    due_date: string;
    amount: number;
    paid_amount: number;
    paid_date: string | null;
    payment_id: string | null;
    status: string;
  }[];
  payments: {
    id: string;
    loan_id: string;
    amount: number;
    principal_portion: number;
    interest_portion: number;
    payment_date: string;
    payment_method: "normal" | "auto";
    status: "paid" | "pending";
    created_at: string;
  }[];
}

export interface CustomerNotificationRecord {
  id: string;
  category: string;
  title: string;
  body: string;
  entity_type: "application" | "loan" | "payment" | "profile" | null;
  entity_id: string | null;
  read_at: string | null;
  created_at: string;
}

export async function fetchSiteSettings(): Promise<SiteSettingsRecord> {
  const { data, error } = await supabase
    .from("site_settings")
    .select(
      "id, company_name, company_address, company_email, company_phone, logo_url, tagline, processing_fee_percent, weekly_processing_fee_percent"
    )
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (
    (data as SiteSettingsRecord | null) ?? {
      id: "",
      company_name: "Swapno Credit",
      company_address: null,
      company_email: appEnv.supportEmail,
      company_phone: appEnv.supportPhone || null,
      logo_url: null,
      tagline: "Your Trusted Financial Partner",
      processing_fee_percent: 2,
      weekly_processing_fee_percent: 3,
    }
  );
}

export async function fetchBranches(): Promise<BranchRecord[]> {
  const { data, error } = await supabase
    .from("branches")
    .select("id, branch_code, name, address, phone")
    .order("branch_code", { ascending: true });
  if (error) throw error;
  return (data ?? []) as BranchRecord[];
}

export async function fetchActiveLoanOptions(): Promise<LoanOption[]> {
  const { data, error } = await supabase.rpc("application_loan_options", { p_manage: false });
  if (error || !Array.isArray(data)) {
    throw error ?? new Error("Loan options are currently unavailable.");
  }
  return data as unknown as LoanOption[];
}

export async function fetchCustomerMemberProfile(): Promise<CustomerMemberProfilePayload> {
  const { data, error } = await supabase.rpc("get_customer_member_profile");
  if (error) throw error;
  return data as CustomerMemberProfilePayload;
}

export async function upsertCustomerProfile(params: {
  fullName: string;
  phone?: string | null;
  address?: string | null;
  preferredLanguage?: "en" | "bn";
  termsVersion?: string;
  privacyVersion?: string;
}) {
  const { data, error } = await supabase.rpc("upsert_customer_profile", {
    p_full_name: params.fullName,
    p_phone: params.phone ?? null,
    p_address: params.address ?? null,
    p_preferred_language: params.preferredLanguage ?? "en",
    p_terms_version: params.termsVersion ?? null,
    p_privacy_version: params.privacyVersion ?? null,
  });
  if (error) throw error;
  return data;
}

export async function requestMemberLink(params: { memberCode?: string; phone?: string }) {
  const { data, error } = await supabase.rpc("request_member_link", {
    p_member_code: params.memberCode ?? null,
    p_phone: params.phone ?? null,
  });
  if (error) throw error;
  return data as string;
}

export async function fetchOrCreateActiveDraft(userId: string): Promise<CustomerDraftRecord> {
  const { data: existing, error: selErr } = await supabase
    .from("customer_application_drafts")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "draft")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (selErr) throw selErr;
  if (existing) return existing as CustomerDraftRecord;

  const { data: created, error: insErr } = await supabase
    .from("customer_application_drafts")
    .insert({ user_id: userId, status: "draft", current_step: "product" })
    .select("*")
    .single();

  if (insErr) throw insErr;
  return created as CustomerDraftRecord;
}

export async function updateActiveDraft(
  draftId: string,
  patch: Partial<Omit<CustomerDraftRecord, "id" | "user_id" | "updated_at">>
): Promise<CustomerDraftRecord> {
  const { data, error } = await supabase
    .from("customer_application_drafts")
    .update(patch)
    .eq("id", draftId)
    .eq("status", "draft")
    .select("*")
    .single();
  if (error) throw error;
  return data as CustomerDraftRecord;
}

export async function discardActiveDraft(draftId: string): Promise<void> {
  const { error } = await supabase
    .from("customer_application_drafts")
    .update({ status: "abandoned" })
    .eq("id", draftId)
    .eq("status", "draft");
  if (error) throw error;
}

export async function fetchDraftEvidence(draftId: string): Promise<EvidenceDocumentRecord[]> {
  const { data, error } = await supabase
    .from("customer_evidence_documents")
    .select(
      "id, doc_type, doc_side, bank_proof_subtype, version, byte_size, review_state, customer_correction_reason, created_at"
    )
    .eq("draft_id", draftId)
    .eq("is_current", true);
  if (error) throw error;
  return (data ?? []) as EvidenceDocumentRecord[];
}

export async function fetchApplicationEvidence(applicationId: string): Promise<EvidenceDocumentRecord[]> {
  const { data, error } = await supabase
    .from("customer_evidence_documents")
    .select(
      "id, doc_type, doc_side, bank_proof_subtype, version, byte_size, review_state, customer_correction_reason, created_at"
    )
    .eq("application_id", applicationId)
    .eq("is_current", true);
  if (error) throw error;
  return (data ?? []) as EvidenceDocumentRecord[];
}

export async function issueCameraCaptureIntent(params: {
  draftId?: string | null;
  applicationId?: string | null;
  purpose: "live_selfie" | "handwritten_signature";
}): Promise<{ intent_id: string; nonce: string; purpose: string; expires_at: string }> {
  const { data, error } = await supabase.rpc("issue_camera_capture_intent", {
    p_draft_id: params.draftId ?? null,
    p_purpose: params.purpose,
    p_application_id: params.applicationId ?? null,
  });
  if (error) throw error;
  return data as { intent_id: string; nonce: string; purpose: string; expires_at: string };
}

export async function uploadEvidenceToEdgeFunction(params: {
  accessToken: string;
  fileUri: string;
  docType: "live_selfie" | "handwritten_signature" | "aadhaar" | "pan" | "bank_proof";
  docSide?: "single" | "front" | "back";
  bankProofSubtype?: "passbook" | "cancelled_cheque";
  draftId?: string | null;
  applicationId?: string | null;
  intentId?: string;
  intentNonce?: string;
  idempotencyKey?: string;
}): Promise<{
  document_id: string;
  doc_type: string;
  doc_side: string;
  version: number;
  byte_size: number;
  review_state: string;
  signed_url: string | null;
}> {
  const form = new FormData();
  form.append("doc_type", params.docType);
  form.append("doc_side", params.docSide ?? "single");
  if (params.bankProofSubtype) form.append("bank_proof_subtype", params.bankProofSubtype);
  if (params.draftId) form.append("draft_id", params.draftId);
  if (params.applicationId) form.append("application_id", params.applicationId);
  if (params.intentId) form.append("intent_id", params.intentId);
  if (params.intentNonce) form.append("intent_nonce", params.intentNonce);
  if (params.idempotencyKey) form.append("idempotency_key", params.idempotencyKey);

  const filename = `${params.docType}-${params.docSide ?? "single"}.jpg`;
  if (Platform.OS === "web") {
    const fileResponse = await fetch(params.fileUri);
    const blob = await fileResponse.blob();
    form.append("file", blob, filename);
  } else {
    // React Native multipart FormData file entry
    form.append("file", {
      uri: params.fileUri,
      name: filename,
      type: "image/jpeg",
    } as unknown as Blob);
  }

  const response = await fetch(`${appEnv.supabaseUrl}/functions/v1/customer-evidence-upload`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      apikey: appEnv.supabasePublishableKey,
    },
    body: form,
  });

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload?.error ?? `Upload failed (${response.status})`);
  }
  return payload;
}

export async function getEvidenceSignedUrl(accessToken: string, documentId: string): Promise<string | null> {
  const response = await fetch(
    `${appEnv.supabaseUrl}/functions/v1/customer-evidence-upload?action=sign&document_id=${encodeURIComponent(documentId)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: appEnv.supabasePublishableKey,
      },
    }
  );
  if (!response.ok) return null;
  const payload = await response.json();
  return payload?.signed_url ?? null;
}

export async function submitCustomerLoanApplication(params: {
  draftId: string;
  idempotencyKey: string;
  expectedLoanType: string;
  expectedRate: number;
  expectedFeePercent: number;
  quoteSnapshot: Record<string, unknown>;
  consents: { consent_type: string; consent_version: string; accepted: boolean }[];
}): Promise<{
  already_submitted: boolean;
  application_id: string;
  application_code: string;
  status: string;
  created_at: string;
}> {
  const { data, error } = await supabase.rpc("submit_customer_loan_application", {
    p_draft_id: params.draftId,
    p_idempotency_key: params.idempotencyKey,
    p_expected_loan_type: params.expectedLoanType,
    p_expected_rate: params.expectedRate,
    p_expected_fee_percent: params.expectedFeePercent,
    p_quote_snapshot: params.quoteSnapshot,
    p_consents: params.consents,
  });
  if (error) throw error;
  return data as {
    already_submitted: boolean;
    application_id: string;
    application_code: string;
    status: string;
    created_at: string;
  };
}

export async function fetchCustomerApplications(): Promise<CustomerApplicationRecord[]> {
  const { data, error } = await supabase
    .from("loan_applications")
    .select(
      "id, application_code, amount, purpose, term_months, status, workflow_state, loan_type, interest_rate, tenure_weeks, tenure_days, emi_start_date, branch_id, source, terms_revision_required, correction_reason, accepted_terms_snapshot, created_at, updated_at"
    )
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as CustomerApplicationRecord[];
}

export async function fetchApplicationEvents(applicationId: string): Promise<ApplicationStatusEventRecord[]> {
  const { data, error } = await supabase
    .from("application_status_events")
    .select("id, application_id, event_type, status_after, customer_message, required_action, created_at")
    .eq("application_id", applicationId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as ApplicationStatusEventRecord[];
}

export async function resubmitCorrectedApplication(applicationId: string, note?: string) {
  const { data, error } = await supabase.rpc("resubmit_corrected_application", {
    p_application_id: applicationId,
    p_note: note ?? null,
  });
  if (error) throw error;
  return data;
}

export async function acceptRevisedTerms(
  applicationId: string,
  quoteSnapshot: Record<string, unknown>,
  consentVersion: string
) {
  const { data, error } = await supabase.rpc("accept_revised_application_terms", {
    p_application_id: applicationId,
    p_quote_snapshot: quoteSnapshot,
    p_consent_version: consentVersion,
  });
  if (error) throw error;
  return data;
}

export async function fetchCustomerLoans(): Promise<CustomerLoanSummary[]> {
  const { data, error } = await supabase.rpc("get_customer_loans");
  if (error) throw error;
  return (Array.isArray(data) ? data : []) as CustomerLoanSummary[];
}

export async function fetchCustomerLoanDetail(loanId: string): Promise<CustomerLoanDetailPayload> {
  const { data, error } = await supabase.rpc("get_customer_loan_detail", { p_loan_id: loanId });
  if (error) throw error;
  return data as CustomerLoanDetailPayload;
}

export async function fetchCustomerNotifications(): Promise<CustomerNotificationRecord[]> {
  const { data, error } = await supabase
    .from("customer_notifications")
    .select("id, category, title, body, entity_type, entity_id, read_at, created_at")
    .order("created_at", { ascending: false })
    .limit(60);
  if (error) throw error;
  return (data ?? []) as CustomerNotificationRecord[];
}

export async function markNotificationRead(id: string): Promise<void> {
  const { error } = await supabase
    .from("customer_notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", id)
    .is("read_at", null);
  if (error) throw error;
}

export async function requestAccountDeletion(reason?: string): Promise<string> {
  const { data, error } = await supabase.rpc("request_customer_account_deletion", {
    p_reason: reason ?? null,
  });
  if (error) throw error;
  return data as string;
}
