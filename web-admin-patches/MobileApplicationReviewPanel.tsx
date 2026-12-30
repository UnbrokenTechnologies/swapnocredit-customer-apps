import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

interface EvidenceItem {
  id: string;
  doc_type: string;
  doc_side: string;
  bank_proof_subtype: string | null;
  storage_bucket: string;
  storage_path: string;
  review_state: string;
  customer_correction_reason: string | null;
  signedUrl?: string | null;
}

interface Props {
  applicationId: string;
  source?: string | null;
  workflowState?: string | null;
  termsRevisionRequired?: boolean | null;
  onUpdated: () => void;
}

const SLOT_OPTIONS = [
  { key: "live_selfie", label: "Live Selfie" },
  { key: "handwritten_signature", label: "Handwritten Signature" },
  { key: "aadhaar_front", label: "Aadhaar Front" },
  { key: "aadhaar_back", label: "Aadhaar Back" },
  { key: "pan", label: "PAN Card" },
  { key: "bank_proof", label: "Bank Proof" },
];

/**
 * Reference Web Admin panel for reviewing mobile loan applications.
 * Copy into `src/components/admin/MobileApplicationReviewPanel.tsx` in the web repo.
 */
export function MobileApplicationReviewPanel({
  applicationId,
  source,
  workflowState,
  termsRevisionRequired,
  onUpdated,
}: Props) {
  const { toast } = useToast();
  const [docs, setDocs] = useState<EvidenceItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [correctionReason, setCorrectionReason] = useState("");
  const [selectedSlots, setSelectedSlots] = useState<string[]>([]);

  const loadEvidence = useCallback(async () => {
    if (source !== "mobile") return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from("customer_evidence_documents")
        .select("id, doc_type, doc_side, bank_proof_subtype, storage_bucket, storage_path, review_state, customer_correction_reason")
        .eq("application_id", applicationId)
        .eq("is_current", true);
      if (error) throw error;

      const withUrls = await Promise.all(
        (data ?? []).map(async (item) => {
          const { data: signed } = await supabase.storage
            .from(item.storage_bucket)
            .createSignedUrl(item.storage_path, 300);
          return { ...item, signedUrl: signed?.signedUrl ?? null };
        })
      );
      setDocs(withUrls);
    } finally {
      setLoading(false);
    }
  }, [applicationId, source]);

  useEffect(() => {
    void loadEvidence();
  }, [loadEvidence]);

  if (source !== "mobile") return null;

  const toggleSlot = (key: string) => {
    setSelectedSlots((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const approveEvidenceAndPromote = async () => {
    setBusy(true);
    try {
      const { error: revErr } = await supabase.rpc("staff_review_mobile_application", {
        p_application_id: applicationId,
        p_action: "approve_all_evidence",
      });
      if (revErr) throw revErr;

      const { error: promErr } = await supabase.rpc("staff_promote_application_evidence_to_member", {
        p_application_id: applicationId,
      });
      if (promErr) throw promErr;

      toast({ title: "Verified & Linked", description: "Evidence approved and member linked." });
      await loadEvidence();
      onUpdated();
    } catch (err) {
      toast({
        title: "Verification failed",
        description: err instanceof Error ? err.message : "Could not verify evidence.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const requestCorrection = async () => {
    if (!correctionReason.trim() || selectedSlots.length === 0) {
      toast({ title: "Select slots & reason", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.rpc("staff_review_mobile_application", {
        p_application_id: applicationId,
        p_action: "request_correction",
        p_customer_message: correctionReason.trim(),
        p_required_slots: selectedSlots,
      });
      if (error) throw error;
      toast({ title: "Correction Requested", description: "Customer notified in the mobile app." });
      setCorrectionReason("");
      setSelectedSlots([]);
      await loadEvidence();
      onUpdated();
    } catch (err) {
      toast({
        title: "Error",
        description: err instanceof Error ? err.message : "Failed to request correction.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 rounded-lg border p-4 bg-muted/30">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge variant="secondary">Mobile Application</Badge>
          {workflowState ? <Badge variant="outline">{workflowState}</Badge> : null}
          {termsRevisionRequired ? <Badge variant="destructive">Awaiting Customer Terms Confirmation</Badge> : null}
        </div>
        <Button size="sm" disabled={busy} onClick={() => void approveEvidenceAndPromote()}>
          Approve All Evidence & Link Member
        </Button>
      </div>

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading KYC & camera evidence…</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {docs.map((d) => (
            <div key={d.id} className="rounded border bg-card p-2 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>{d.doc_type} ({d.doc_side})</span>
                <Badge variant={d.review_state === "approved" ? "default" : "outline"}>{d.review_state}</Badge>
              </div>
              {d.signedUrl ? (
                <img src={d.signedUrl} alt={d.doc_type} className="w-full h-32 object-contain bg-muted rounded" />
              ) : null}
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2 border-t pt-3">
        <Label>Request Document Correction (Customer-Visible)</Label>
        <div className="flex flex-wrap gap-2">
          {SLOT_OPTIONS.map((slot) => (
            <Button
              key={slot.key}
              type="button"
              size="sm"
              variant={selectedSlots.includes(slot.key) ? "default" : "outline"}
              onClick={() => toggleSlot(slot.key)}
            >
              {slot.label}
            </Button>
          ))}
        </div>
        <Input
          placeholder="Customer-safe reason (e.g., Please upload a clearer Aadhaar back photo)"
          value={correctionReason}
          onChange={(e) => setCorrectionReason(e.target.value)}
        />
        <Button type="button" variant="outline" disabled={busy} onClick={() => void requestCorrection()}>
          Send Correction Request
        </Button>
      </div>
    </div>
  );
}
