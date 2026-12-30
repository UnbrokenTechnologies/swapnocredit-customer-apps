import React, { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, RefreshCw } from "lucide-react-native";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, InputField, PrimaryButton, SkeletonBox, StatusBadge } from "@/components/ui/Primitives";
import { LoanCostCard } from "@/components/ui/LoanCostCard";
import { CameraEvidenceCapture } from "@/components/evidence/CameraEvidenceCapture";
import { DocumentSlotUploader } from "@/components/evidence/DocumentSlotUploader";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/i18n";
import {
  availableChoice,
  buildLoanQuote,
  DAILY_LOAN_TYPE,
  DEFAULT_DAILY_TENURE_DAYS,
  DEFAULT_WEEKLY_WEEKS,
  getApplicationTermMonths,
  initialChoice,
  LOAN_PURPOSES,
  loanLabels,
  MONTHLY_TERM_OPTIONS,
  rateLabel,
  selectType,
  todayISTDate,
  validDailyDays,
  validWeeks,
  WEEKLY_LOAN_TYPE,
  weeklyError,
  type LoanTypeKey,
} from "@/domain/loanCalculations";
import {
  bankDetailsSchema,
  maskAadhaar,
  maskAccountNumber,
  maskPan,
  personalDetailsSchema,
} from "@/domain/validation";
import {
  fetchActiveLoanOptions,
  fetchBranches,
  fetchCustomerMemberProfile,
  fetchDraftEvidence,
  fetchOrCreateActiveDraft,
  fetchSiteSettings,
  submitCustomerLoanApplication,
  updateActiveDraft,
} from "@/lib/api";
import { appEnv } from "@/lib/env";
import { colors, radius, spacing } from "@/theme/tokens";

type StepKey = "product" | "personal" | "bank" | "camera" | "documents" | "review";
const STEPS: StepKey[] = ["product", "personal", "bank", "camera", "documents", "review"];

export default function ApplyWizardScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, session } = useAuth();
  const { t, interpolate } = useI18n();

  const [step, setStep] = useState<StepKey>("product");
  const [stepInitialized, setStepInitialized] = useState(false);

  // Product state
  const [loanType, setLoanType] = useState("");
  const [interestRate, setInterestRate] = useState("");
  const [amountText, setAmountText] = useState("10000");
  const [purpose, setPurpose] = useState<string>(LOAN_PURPOSES[0]);
  const [tenureWeeks, setTenureWeeks] = useState(String(DEFAULT_WEEKLY_WEEKS));
  const [tenureDays, setTenureDays] = useState(String(DEFAULT_DAILY_TENURE_DAYS));
  const [termMonths, setTermMonths] = useState<number>(36);
  const [branchId, setBranchId] = useState<string>("");

  // Personal state
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [aadhaarNumber, setAadhaarNumber] = useState("");
  const [panNumber, setPanNumber] = useState("");

  // Bank state
  const [accountHolder, setAccountHolder] = useState("");
  const [bankName, setBankName] = useState("");
  const [bankBranch, setBankBranch] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [confirmAccountNumber, setConfirmAccountNumber] = useState("");
  const [ifscCode, setIfscCode] = useState("");
  const [bankProofType, setBankProofType] = useState<"passbook" | "cancelled_cheque">("passbook");

  // Consents (unselected by default!)
  const [consentDisclosure, setConsentDisclosure] = useState(false);
  const [consentTerms, setConsentTerms] = useState(false);
  const [consentKyc, setConsentKyc] = useState(false);

  // Submission & idempotency
  const [idempotencyKey, setIdempotencyKey] = useState<string>("");
  const [confirmedRateSnapshot, setConfirmedRateSnapshot] = useState<{ rate: number; fee: number } | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submittedResult, setSubmittedResult] = useState<{ application_id: string; application_code: string } | null>(null);

  const optionsQ = useQuery({
    queryKey: ["loan-options", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchActiveLoanOptions,
    refetchInterval: 30_000,
  });

  const settingsQ = useQuery({
    queryKey: ["site-settings"],
    queryFn: fetchSiteSettings,
  });

  const branchesQ = useQuery({
    queryKey: ["branches", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchBranches,
  });

  const profileQ = useQuery({
    queryKey: ["member-profile", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchCustomerMemberProfile,
  });

  const draftQ = useQuery({
    queryKey: ["active-draft", user?.id],
    enabled: Boolean(user?.id),
    queryFn: () => fetchOrCreateActiveDraft(user!.id),
  });

  const evidenceQ = useQuery({
    queryKey: ["draft-evidence", user?.id, draftQ.data?.id],
    enabled: Boolean(user?.id && draftQ.data?.id),
    queryFn: () => fetchDraftEvidence(draftQ.data!.id),
  });

  // Restore saved draft & prefill verified member/profile fields once
  useEffect(() => {
    if (!draftQ.data || stepInitialized) return;
    const d = draftQ.data;
    setStep(d.current_step ?? "product");
    if (d.loan_type) setLoanType(d.loan_type);
    if (d.interest_rate !== null && d.interest_rate !== undefined) setInterestRate(String(d.interest_rate));
    if (d.amount) setAmountText(String(d.amount));
    if (d.purpose) setPurpose(d.purpose);
    if (d.tenure_weeks) setTenureWeeks(String(d.tenure_weeks));
    if (d.tenure_days) setTenureDays(String(d.tenure_days));
    if (d.term_months) setTermMonths(d.term_months);
    if (d.branch_id) setBranchId(d.branch_id);

    const p = d.personal_details ?? {};
    const m = profileQ.data?.member_link;
    const prof = profileQ.data?.profile;
    setFullName(p.full_name ?? m?.full_name ?? prof?.full_name ?? "");
    setPhone(p.phone ?? m?.phone ?? prof?.phone ?? "");
    setAddress(p.address ?? m?.address ?? prof?.address ?? "");
    setAadhaarNumber(p.aadhaar_number ?? "");
    setPanNumber(p.pan_number ?? "");

    const b = d.bank_details ?? {};
    setAccountHolder(b.account_holder_name ?? "");
    setBankName(b.bank_name ?? m?.bank_name ?? "");
    setBankBranch(b.bank_branch ?? "");
    setAccountNumber(b.account_number ?? "");
    setConfirmAccountNumber(b.account_number ?? "");
    setIfscCode(b.ifsc_code ?? m?.ifsc_code ?? "");
    if (b.bank_proof_type === "cancelled_cheque" || b.bank_proof_type === "passbook") {
      setBankProofType(b.bank_proof_type);
    }

    setIdempotencyKey(`mob-${d.id}-${Date.now()}`);
    setStepInitialized(true);
  }, [draftQ.data, profileQ.data, stepInitialized]);

  // Preselect initial active option only if draft doesn't already have one
  useEffect(() => {
    if (!optionsQ.data?.length || loanType) return;
    const init = initialChoice(optionsQ.data, "weekly");
    if (init.loan_type) setLoanType(init.loan_type);
    if (init.interest_rate) setInterestRate(init.interest_rate);
  }, [optionsQ.data, loanType]);

  // Resolve branch (verified member branch > selected > first branch)
  useEffect(() => {
    const memberBranch = profileQ.data?.member_link?.branch_id;
    if (memberBranch) {
      setBranchId(memberBranch);
      return;
    }
    if (!branchId && branchesQ.data?.[0]?.id) {
      setBranchId(branchesQ.data[0].id);
    }
  }, [profileQ.data?.member_link?.branch_id, branchesQ.data, branchId]);

  const activeCatalog = optionsQ.data ?? [];
  const choiceState = availableChoice(activeCatalog, { loan_type: loanType, interest_rate: interestRate });

  const feePercent = useMemo(() => {
    if (!settingsQ.data) return 3;
    return loanType === WEEKLY_LOAN_TYPE
      ? Number(settingsQ.data.weekly_processing_fee_percent ?? 3)
      : Number(settingsQ.data.processing_fee_percent ?? 2);
  }, [settingsQ.data, loanType]);

  const quote = useMemo(() => {
    if (!choiceState.valid) return null;
    return buildLoanQuote({
      loanType: loanType as LoanTypeKey,
      principal: Number(amountText),
      interestRate: Number(interestRate),
      feePercent,
      tenureWeeks: Number(tenureWeeks),
      tenureDays: Number(tenureDays),
      termMonths,
      sampleDisbursementDate: todayISTDate(),
    });
  }, [choiceState.valid, loanType, amountText, interestRate, feePercent, tenureWeeks, tenureDays, termMonths]);

  // Detect live rate/fee change after customer inspected review
  const termsChangedSinceReview = Boolean(
    confirmedRateSnapshot &&
      (confirmedRateSnapshot.rate !== Number(interestRate) || confirmedRateSnapshot.fee !== feePercent)
  );

  const evidenceMap = useMemo(() => {
    const map: Record<string, (typeof evidenceQ.data extends (infer T)[] | undefined ? T : never)> = {};
    for (const doc of evidenceQ.data ?? []) {
      map[`${doc.doc_type}:${doc.doc_side}`] = doc;
    }
    return map;
  }, [evidenceQ.data]);

  const hasAllEvidence =
    Boolean(evidenceMap["live_selfie:single"]) &&
    Boolean(evidenceMap["handwritten_signature:single"]) &&
    Boolean(evidenceMap["aadhaar:front"]) &&
    Boolean(evidenceMap["aadhaar:back"]) &&
    Boolean(evidenceMap["pan:single"]) &&
    Boolean(evidenceMap["bank_proof:single"]);

  const persistDraft = async (nextStep: StepKey) => {
    if (!draftQ.data) return;
    setSavingDraft(true);
    try {
      const safeTermMonths =
        choiceState.valid && quote
          ? getApplicationTermMonths(loanType, termMonths, Number(tenureDays) || DEFAULT_DAILY_TENURE_DAYS, Number(tenureWeeks) || DEFAULT_WEEKLY_WEEKS)
          : termMonths;

      await updateActiveDraft(draftQ.data.id, {
        current_step: nextStep,
        loan_type: loanType || null,
        interest_rate: interestRate ? Number(interestRate) : null,
        amount: Number.isFinite(Number(amountText)) ? Number(amountText) : null,
        purpose,
        term_months: safeTermMonths,
        tenure_weeks: loanType === WEEKLY_LOAN_TYPE ? Number(tenureWeeks) : null,
        tenure_days: loanType === DAILY_LOAN_TYPE ? Number(tenureDays) : null,
        branch_id: branchId || null,
        personal_details: {
          full_name: fullName.trim(),
          phone: phone.trim(),
          address: address.trim(),
          aadhaar_number: aadhaarNumber.replace(/\s+/g, ""),
          pan_number: panNumber.trim().toUpperCase(),
        },
        bank_details: {
          account_holder_name: accountHolder.trim(),
          bank_name: bankName.trim(),
          bank_branch: bankBranch.trim(),
          account_number: accountNumber.replace(/\s+/g, ""),
          ifsc_code: ifscCode.trim().toUpperCase(),
          bank_proof_type: bankProofType,
        },
        quote_snapshot: quote ? (quote as unknown as Record<string, unknown>) : null,
      });
      await queryClient.invalidateQueries({ queryKey: ["active-draft", user?.id] });
    } finally {
      setSavingDraft(false);
    }
  };

  const handleNextFromProduct = async () => {
    setValidationError(null);
    if (!choiceState.valid) {
      setValidationError("Select an active loan type and interest rate before continuing.");
      return;
    }
    const amt = Number(amountText);
    if (loanType === WEEKLY_LOAN_TYPE) {
      const msg = weeklyError(amt, Number(tenureWeeks), Number(interestRate));
      if (msg) {
        setValidationError(msg);
        return;
      }
    } else if (loanType === DAILY_LOAN_TYPE) {
      if (!Number.isFinite(amt) || amt < 1000 || amt > 500000 || Math.round(amt * 100) / 100 !== amt) {
        setValidationError("Enter ₹1,000 to ₹5,00,000 with at most two decimal places.");
        return;
      }
      if (!validDailyDays(Number(tenureDays))) {
        setValidationError("Enter a whole number of days from 1 to 730.");
        return;
      }
    } else {
      if (!Number.isFinite(amt) || amt < 1000 || amt > 500000 || Math.round(amt * 100) / 100 !== amt) {
        setValidationError("Enter ₹1,000 to ₹5,00,000 with at most two decimal places.");
        return;
      }
    }
    if (!branchId) {
      setValidationError("No branch is configured. Please contact Swapno Credit support.");
      return;
    }
    setConfirmedRateSnapshot({ rate: Number(interestRate), fee: feePercent });
    await persistDraft("personal");
    setStep("personal");
  };

  const handleNextFromPersonal = async () => {
    setValidationError(null);
    const parsed = personalDetailsSchema.safeParse({
      full_name: fullName,
      phone,
      address,
      aadhaar_number: aadhaarNumber,
      pan_number: panNumber,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Check your personal & KYC fields.");
      return;
    }
    await persistDraft("bank");
    setStep("bank");
  };

  const handleNextFromBank = async () => {
    setValidationError(null);
    const parsed = bankDetailsSchema.safeParse({
      account_holder_name: accountHolder,
      bank_name: bankName,
      bank_branch: bankBranch,
      account_number: accountNumber,
      confirm_account_number: confirmAccountNumber,
      ifsc_code: ifscCode,
      bank_proof_type: bankProofType,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Check your bank details.");
      return;
    }
    await persistDraft("camera");
    setStep("camera");
  };

  const handleNextFromCamera = async () => {
    setValidationError(null);
    if (!evidenceMap["live_selfie:single"] || !evidenceMap["handwritten_signature:single"]) {
      setValidationError("Complete both live selfie and handwritten signature camera captures before continuing.");
      return;
    }
    await persistDraft("documents");
    setStep("documents");
  };

  const handleNextFromDocuments = async () => {
    setValidationError(null);
    if (
      !evidenceMap["aadhaar:front"] ||
      !evidenceMap["aadhaar:back"] ||
      !evidenceMap["pan:single"] ||
      !evidenceMap["bank_proof:single"]
    ) {
      setValidationError("Upload Aadhaar front, Aadhaar back, PAN, and Bank proof to continue.");
      return;
    }
    setConfirmedRateSnapshot({ rate: Number(interestRate), fee: feePercent });
    await persistDraft("review");
    setStep("review");
  };

  const handleSubmitFinal = async () => {
    if (submitting || !draftQ.data || !quote) return;
    setValidationError(null);

    if (!choiceState.valid) {
      setValidationError("Product or rate became inactive. Go back to Loan & Cost and choose an active option.");
      return;
    }
    if (!hasAllEvidence) {
      setValidationError("Some required camera captures or KYC documents are missing.");
      return;
    }
    if (!consentKyc || !consentDisclosure || !consentTerms) {
      setValidationError("Please tick all three confirmation checkboxes before submitting.");
      return;
    }

    setSubmitting(true);
    try {
      await persistDraft("review");
      const key = idempotencyKey || `mob-${draftQ.data.id}-${Date.now()}`;
      if (!idempotencyKey) setIdempotencyKey(key);

      const res = await submitCustomerLoanApplication({
        draftId: draftQ.data.id,
        idempotencyKey: key,
        expectedLoanType: loanType,
        expectedRate: Number(interestRate),
        expectedFeePercent: feePercent,
        quoteSnapshot: quote as unknown as Record<string, unknown>,
        consents: [
          { consent_type: "kyc_evidence_notice", consent_version: appEnv.termsVersion, accepted: consentKyc },
          { consent_type: "loan_cost_disclosure", consent_version: appEnv.termsVersion, accepted: consentDisclosure },
          { consent_type: "terms_of_service", consent_version: appEnv.termsVersion, accepted: consentTerms },
        ],
      });

      setSubmittedResult({
        application_id: res.application_id,
        application_code: res.application_code,
      });
      void queryClient.invalidateQueries({ queryKey: ["applications", user?.id] });
      void queryClient.invalidateQueries({ queryKey: ["active-draft", user?.id] });
      void queryClient.invalidateQueries({ queryKey: ["notifications", user?.id] });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Submission error. Check your internet and tap Retry to resolve your submission safely.";
      if (msg.includes("FEE_CHANGED") || msg.includes("PRODUCT_OR_RATE_UNAVAILABLE")) {
        void optionsQ.refetch();
        void settingsQ.refetch();
        setConsentDisclosure(false);
      }
      setValidationError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedResult) {
    return (
      <ScreenContainer>
        <Card style={styles.successCard}>
          <CheckCircle2 size={44} color={colors.green600} />
          <Text style={styles.successTitle}>{t.apply.submittedTitle}</Text>
          <Text style={styles.bodyText}>
            {interpolate(t.apply.submittedSubtitle, { code: submittedResult.application_code })}
          </Text>
          <PrimaryButton
            label="Track Application"
            variant="primary"
            onPress={() => {
              const id = submittedResult.application_id;
              setSubmittedResult(null);
              setStepInitialized(false);
              router.replace(`/(protected)/applications/${id}`);
            }}
          />
          <PrimaryButton
            label="Back to Home"
            variant="outline"
            onPress={() => {
              setSubmittedResult(null);
              setStepInitialized(false);
              router.replace("/(tabs)/home");
            }}
          />
        </Card>
      </ScreenContainer>
    );
  }

  if (draftQ.isPending || optionsQ.isPending) {
    return (
      <ScreenContainer>
        <SkeletonBox height={80} />
        <SkeletonBox height={180} />
      </ScreenContainer>
    );
  }

  const branchName =
    branchesQ.data?.find((b) => b.id === branchId)?.name ??
    profileQ.data?.member_link?.branch_name ??
    "Default Branch";

  return (
    <ScreenContainer>
      {/* Step Progress Bar */}
      <View style={styles.stepStrip}>
        {STEPS.map((s, idx) => (
          <Pressable
            key={s}
            onPress={() => {
              if (STEPS.indexOf(s) <= STEPS.indexOf(step)) setStep(s);
            }}
            style={[styles.stepPill, step === s && styles.stepPillActive]}
          >
            <Text style={[styles.stepPillText, step === s && styles.stepPillTextActive]}>
              {idx + 1}
            </Text>
          </Pressable>
        ))}
        <Text style={styles.stepHeading}>{t.apply.steps[step]}</Text>
      </View>

      {validationError ? (
        <Card style={styles.errorCard}>
          <Text style={styles.errorText}>{validationError}</Text>
        </Card>
      ) : null}

      {/* STEP 1: PRODUCT & COST */}
      {step === "product" ? (
        <>
          <Card>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>{t.apply.loanType}</Text>
              <Pressable onPress={() => void optionsQ.refetch()} style={styles.refreshBtn}>
                <RefreshCw size={16} color={colors.navy800} />
                <Text style={styles.linkText}>{t.common.refresh}</Text>
              </Pressable>
            </View>

            {activeCatalog.length === 0 ? (
              <Text style={styles.errorText}>No active loan types are currently available. Please try again later.</Text>
            ) : (
              <View style={styles.chipWrap}>
                {activeCatalog.map((opt) => {
                  const selected = loanType === opt.value;
                  const disabled = opt.rates.length === 0;
                  return (
                    <Pressable
                      key={opt.value}
                      disabled={disabled}
                      onPress={() => {
                        const next = selectType(activeCatalog, opt.value);
                        setLoanType(next.loan_type);
                        setInterestRate(next.interest_rate);
                      }}
                      style={[
                        styles.chip,
                        selected && styles.chipActive,
                        disabled && styles.chipDisabled,
                      ]}
                    >
                      <Text style={[styles.chipText, selected && styles.chipTextActive]}>
                        {loanLabels[opt.value as LoanTypeKey] ?? opt.value}
                      </Text>
                      {disabled ? <Text style={styles.chipSub}>No active rate</Text> : null}
                    </Pressable>
                  );
                })}
              </View>
            )}

            {choiceState.type ? (
              <>
                <Text style={styles.fieldTitle}>{rateLabel(choiceState.type.value)}</Text>
                {choiceState.rates.length === 0 ? (
                  <Text style={styles.errorText}>No active interest rate for this loan type.</Text>
                ) : (
                  <View style={styles.chipWrap}>
                    {choiceState.rates.map((r) => {
                      const active = String(r.rate) === interestRate;
                      return (
                        <Pressable
                          key={r.rate}
                          onPress={() => setInterestRate(String(r.rate))}
                          style={[styles.rateChip, active && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>{r.rate}%</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </>
            ) : null}

            <InputField
              label={t.apply.loanAmount}
              value={amountText}
              onChangeText={setAmountText}
              keyboardType="decimal-pad"
              placeholder="10000"
              helper="₹1,000 to ₹5,00,000 (up to 2 decimal places)"
            />

            {loanType === WEEKLY_LOAN_TYPE ? (
              <InputField
                label={t.apply.tenureWeeks}
                value={tenureWeeks}
                onChangeText={setTenureWeeks}
                keyboardType="number-pad"
                placeholder="30"
              />
            ) : loanType === DAILY_LOAN_TYPE ? (
              <InputField
                label={t.apply.tenureDays}
                value={tenureDays}
                onChangeText={setTenureDays}
                keyboardType="number-pad"
                placeholder="120"
              />
            ) : (
              <>
                <Text style={styles.fieldTitle}>{t.apply.tenureMonths}</Text>
                <View style={styles.chipWrap}>
                  {MONTHLY_TERM_OPTIONS.map((m) => (
                    <Pressable
                      key={m}
                      onPress={() => setTermMonths(m)}
                      style={[styles.rateChip, termMonths === m && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, termMonths === m && styles.chipTextActive]}>{m}m</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}

            <Text style={styles.fieldTitle}>{t.apply.loanPurpose}</Text>
            <View style={styles.chipWrap}>
              {LOAN_PURPOSES.map((p) => (
                <Pressable
                  key={p}
                  onPress={() => setPurpose(p)}
                  style={[styles.rateChip, purpose === p && styles.chipActive]}
                >
                  <Text style={[styles.chipText, purpose === p && styles.chipTextActive]}>{p}</Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.branchBanner}>
              <Text style={styles.branchLabel}>Assigned Branch</Text>
              <Text style={styles.branchValue}>{branchName}</Text>
            </View>
          </Card>

          {quote ? <LoanCostCard quote={quote} /> : null}

          <PrimaryButton
            label={t.common.continue}
            variant="accent"
            loading={savingDraft}
            disabled={!choiceState.valid || !quote}
            onPress={() => void handleNextFromProduct()}
          />
        </>
      ) : null}

      {/* STEP 2: PERSONAL & KYC */}
      {step === "personal" ? (
        <>
          <Card>
            <InputField label={t.auth.fullName} value={fullName} onChangeText={setFullName} />
            <InputField
              label={t.auth.mobileNumber}
              value={phone}
              onChangeText={setPhone}
              keyboardType="number-pad"
              maxLength={10}
            />
            <InputField
              label="Current Residential Address"
              value={address}
              onChangeText={setAddress}
              multiline
              numberOfLines={3}
            />
            <InputField
              label="Aadhaar Number (12 digits)"
              value={aadhaarNumber}
              onChangeText={setAadhaarNumber}
              keyboardType="number-pad"
              maxLength={12}
              helper="Stored securely and masked in summaries."
            />
            <InputField
              label="PAN Number"
              value={panNumber}
              onChangeText={(v) => setPanNumber(v.toUpperCase())}
              autoCapitalize="characters"
              maxLength={10}
              placeholder="ABCDE1234F"
            />
          </Card>
          <View style={styles.navRow}>
            <PrimaryButton label={t.common.back} variant="outline" onPress={() => setStep("product")} style={styles.flexBtn} />
            <PrimaryButton label={t.common.continue} variant="accent" loading={savingDraft} onPress={() => void handleNextFromPersonal()} style={styles.flexBtn} />
          </View>
        </>
      ) : null}

      {/* STEP 3: BANK DETAILS */}
      {step === "bank" ? (
        <>
          <Card>
            <Text style={styles.mutedText}>
              Provide your disbursement bank account details. Swapno Credit will never ask for your UPI PIN, ATM PIN, CVV, or banking password/OTP.
            </Text>
            <InputField label="Account Holder Name" value={accountHolder} onChangeText={setAccountHolder} />
            <InputField label="Bank Name" value={bankName} onChangeText={setBankName} />
            <InputField label="Bank Branch" value={bankBranch} onChangeText={setBankBranch} />
            <InputField
              label="Account Number"
              value={accountNumber}
              onChangeText={setAccountNumber}
              keyboardType="number-pad"
              maxLength={30}
            />
            <InputField
              label="Confirm Account Number"
              value={confirmAccountNumber}
              onChangeText={setConfirmAccountNumber}
              keyboardType="number-pad"
              maxLength={30}
            />
            <InputField
              label="IFSC Code"
              value={ifscCode}
              onChangeText={(v) => setIfscCode(v.toUpperCase())}
              autoCapitalize="characters"
              maxLength={11}
              placeholder="SBIN0001234"
            />
          </Card>
          <View style={styles.navRow}>
            <PrimaryButton label={t.common.back} variant="outline" onPress={() => setStep("personal")} style={styles.flexBtn} />
            <PrimaryButton label={t.common.continue} variant="accent" loading={savingDraft} onPress={() => void handleNextFromBank()} style={styles.flexBtn} />
          </View>
        </>
      ) : null}

      {/* STEP 4: CAMERA-ONLY SELFIE & HANDWRITTEN SIGNATURE */}
      {step === "camera" ? (
        <>
          <Card style={styles.noticeCard}>
            <Text style={styles.sectionTitle}>Live Camera Verification Notice</Text>
            <Text style={styles.mutedText}>{t.apply.cameraNotice}</Text>
          </Card>

          {session?.access_token && draftQ.data ? (
            <>
              <CameraEvidenceCapture
                purpose="live_selfie"
                accessToken={session.access_token}
                draftId={draftQ.data.id}
                currentDoc={evidenceMap["live_selfie:single"]}
                onUploaded={() => void evidenceQ.refetch()}
                onSaveDraft={() => void persistDraft("camera")}
              />
              <CameraEvidenceCapture
                purpose="handwritten_signature"
                accessToken={session.access_token}
                draftId={draftQ.data.id}
                currentDoc={evidenceMap["handwritten_signature:single"]}
                onUploaded={() => void evidenceQ.refetch()}
                onSaveDraft={() => void persistDraft("camera")}
              />
            </>
          ) : null}

          <View style={styles.navRow}>
            <PrimaryButton label={t.common.back} variant="outline" onPress={() => setStep("bank")} style={styles.flexBtn} />
            <PrimaryButton label={t.common.continue} variant="accent" loading={savingDraft} onPress={() => void handleNextFromCamera()} style={styles.flexBtn} />
          </View>
        </>
      ) : null}

      {/* STEP 5: KYC DOCUMENT UPLOADS */}
      {step === "documents" ? (
        <>
          {session?.access_token && draftQ.data ? (
            <>
              <DocumentSlotUploader
                title={t.apply.aadhaarFront}
                subtitle="Clear photo of front side showing name & photo"
                docType="aadhaar"
                docSide="front"
                accessToken={session.access_token}
                draftId={draftQ.data.id}
                currentDoc={evidenceMap["aadhaar:front"]}
                onUploaded={() => void evidenceQ.refetch()}
              />
              <DocumentSlotUploader
                title={t.apply.aadhaarBack}
                subtitle="Clear photo of back side showing address"
                docType="aadhaar"
                docSide="back"
                accessToken={session.access_token}
                draftId={draftQ.data.id}
                currentDoc={evidenceMap["aadhaar:back"]}
                onUploaded={() => void evidenceQ.refetch()}
              />
              <DocumentSlotUploader
                title={t.apply.panCard}
                subtitle={`PAN: ${maskPan(panNumber)}`}
                docType="pan"
                docSide="single"
                accessToken={session.access_token}
                draftId={draftQ.data.id}
                currentDoc={evidenceMap["pan:single"]}
                onUploaded={() => void evidenceQ.refetch()}
              />
              <DocumentSlotUploader
                title={t.apply.bankProof}
                subtitle="Choose passbook account page or cancelled cheque"
                docType="bank_proof"
                docSide="single"
                bankSubtype={bankProofType}
                onBankSubtypeChange={setBankProofType}
                accessToken={session.access_token}
                draftId={draftQ.data.id}
                currentDoc={evidenceMap["bank_proof:single"]}
                onUploaded={() => void evidenceQ.refetch()}
              />
            </>
          ) : null}

          <View style={styles.navRow}>
            <PrimaryButton label={t.common.back} variant="outline" onPress={() => setStep("camera")} style={styles.flexBtn} />
            <PrimaryButton label={t.common.continue} variant="accent" loading={savingDraft} onPress={() => void handleNextFromDocuments()} style={styles.flexBtn} />
          </View>
        </>
      ) : null}

      {/* STEP 6: REVIEW, CONSENT & SUBMIT */}
      {step === "review" ? (
        <>
          {termsChangedSinceReview ? (
            <Card style={styles.errorCard}>
              <Text style={styles.errorText}>
                Rates or processing fees updated since you started review. Please review the updated summary below and re-confirm.
              </Text>
              <PrimaryButton
                label="Confirm Updated Quote"
                variant="outline"
                onPress={() => setConfirmedRateSnapshot({ rate: Number(interestRate), fee: feePercent })}
              />
            </Card>
          ) : null}

          {quote ? <LoanCostCard quote={quote} /> : null}

          <Card>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>Personal & Identity</Text>
              <Pressable onPress={() => setStep("personal")}><Text style={styles.linkText}>{t.common.edit}</Text></Pressable>
            </View>
            <Text style={styles.bodyText}>{fullName} · {phone}</Text>
            <Text style={styles.mutedText}>{address}</Text>
            <Text style={styles.mutedText}>Aadhaar: {maskAadhaar(aadhaarNumber)} · PAN: {maskPan(panNumber)}</Text>
          </Card>

          <Card>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>Bank Account</Text>
              <Pressable onPress={() => setStep("bank")}><Text style={styles.linkText}>{t.common.edit}</Text></Pressable>
            </View>
            <Text style={styles.bodyText}>{accountHolder} · {bankName} ({bankBranch})</Text>
            <Text style={styles.mutedText}>
              Account: {maskAccountNumber(accountNumber)} · IFSC: {ifscCode}
            </Text>
          </Card>

          <Card>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionTitle}>Evidence Checklist (6/6)</Text>
              <Pressable onPress={() => setStep("camera")}><Text style={styles.linkText}>{t.common.edit}</Text></Pressable>
            </View>
            <StatusBadge label={hasAllEvidence ? "All 6 captures & documents uploaded" : "Incomplete evidence"} tone={hasAllEvidence ? "success" : "danger"} />
          </Card>

          <Card>
            <Text style={styles.sectionTitle}>Consents & Disclosures</Text>
            <ConsentSwitch
              checked={consentKyc}
              onChange={setConsentKyc}
              text="I confirm the live selfie, signature, and KYC documents belong to me and are submitted for human review by Swapno Credit."
            />
            <ConsentSwitch
              checked={consentDisclosure}
              onChange={setConsentDisclosure}
              text="I have reviewed the loan amount, interest basis, upfront processing fee, and estimated repayment schedule."
            />
            <ConsentSwitch
              checked={consentTerms}
              onChange={setConsentTerms}
              text={`I accept the Privacy Notice (${appEnv.privacyVersion}) and Terms (${appEnv.termsVersion}).`}
            />
          </Card>

          <View style={styles.navRow}>
            <PrimaryButton label={t.common.back} variant="outline" onPress={() => setStep("documents")} style={styles.flexBtn} />
            <PrimaryButton
              label={submitting ? t.apply.submitting : t.apply.reviewSubmit}
              variant="accent"
              loading={submitting}
              disabled={!hasAllEvidence || termsChangedSinceReview}
              onPress={() => void handleSubmitFinal()}
              style={styles.flexBtn}
            />
          </View>
        </>
      ) : null}
    </ScreenContainer>
  );
}

function ConsentSwitch({
  checked,
  onChange,
  text,
}: {
  checked: boolean;
  onChange: (val: boolean) => void;
  text: string;
}) {
  return (
    <View style={styles.consentRow}>
      <Switch
        value={checked}
        onValueChange={onChange}
        trackColor={{ false: colors.borderStrong, true: colors.green600 }}
        thumbColor={colors.white}
      />
      <Text style={styles.consentText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stepStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  stepPill: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  stepPillActive: {
    backgroundColor: colors.navy800,
    borderColor: colors.navy800,
  },
  stepPillText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.textSecondary,
  },
  stepPillTextActive: {
    color: colors.white,
  },
  stepHeading: {
    fontSize: 15,
    fontWeight: "800",
    color: colors.navy900,
    marginLeft: spacing.xs,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.sm,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  fieldTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.textPrimary,
    marginTop: spacing.xs,
  },
  refreshBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  linkText: {
    color: colors.navy800,
    fontWeight: "700",
    fontSize: 13,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
  },
  rateChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
    minHeight: 40,
    justifyContent: "center",
  },
  chipActive: {
    backgroundColor: colors.navy800,
    borderColor: colors.navy800,
  },
  chipDisabled: {
    opacity: 0.45,
  },
  chipText: {
    color: colors.textPrimary,
    fontWeight: "600",
    fontSize: 13,
  },
  chipTextActive: {
    color: colors.white,
  },
  chipSub: {
    fontSize: 11,
    color: colors.danger,
  },
  branchBanner: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: spacing.md,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  branchLabel: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  branchValue: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  noticeCard: {
    backgroundColor: colors.infoBg,
    borderColor: "#BFDBFE",
  },
  errorCard: {
    backgroundColor: colors.dangerBg,
    borderColor: "#FECACA",
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    fontWeight: "600",
  },
  bodyText: {
    fontSize: 14,
    color: colors.textPrimary,
    lineHeight: 20,
  },
  mutedText: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  navRow: {
    flexDirection: "row",
    gap: spacing.md,
  },
  flexBtn: {
    flex: 1,
  },
  consentRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.md,
    paddingVertical: 4,
  },
  consentText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
    color: colors.textPrimary,
  },
  successCard: {
    alignItems: "center",
    padding: spacing.xxl,
    gap: spacing.md,
  },
  successTitle: {
    fontSize: 22,
    fontWeight: "800",
    color: colors.green700,
  },
});
