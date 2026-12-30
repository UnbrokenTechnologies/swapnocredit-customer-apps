import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";

interface LinkRequestRow {
  id: string;
  user_id: string;
  requested_member_code: string | null;
  requested_phone: string | null;
  status: string;
  created_at: string;
}

interface MemberOption {
  id: string;
  member_code: string | null;
  full_name: string;
  phone: string | null;
}

/**
 * Reference Web Admin panel for confirming or revoking customer-to-member links.
 * Copy into `src/components/admin/CustomerMemberLinksPanel.tsx` in the web repo.
 */
export function CustomerMemberLinksPanel({ members }: { members: MemberOption[] }) {
  const { toast } = useToast();
  const [requests, setRequests] = useState<LinkRequestRow[]>([]);
  const [selectedMemberByReq, setSelectedMemberByReq] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("customer_link_requests")
      .select("id, user_id, requested_member_code, requested_phone, status, created_at")
      .eq("status", "pending")
      .order("created_at", { ascending: false });
    setRequests((data ?? []) as LinkRequestRow[]);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const confirmLink = async (req: LinkRequestRow) => {
    const memberId = selectedMemberByReq[req.id];
    if (!memberId) {
      toast({ title: "Choose verified member record first", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.rpc("staff_confirm_member_link", {
        p_user_id: req.user_id,
        p_member_id: memberId,
        p_link_request_id: req.id,
        p_notes: "Verified by branch staff",
      });
      if (error) throw error;
      toast({ title: "Member Linked", description: "Customer can now view verified branch loans." });
      await load();
    } catch (err) {
      toast({
        title: "Link failed",
        description: err instanceof Error ? err.message : "Could not link member.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  if (requests.length === 0) return null;

  return (
    <div className="rounded-lg border p-4 space-y-3 bg-card">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Pending Mobile Customer Link Requests</h3>
        <Badge variant="secondary">{requests.length} pending</Badge>
      </div>
      {requests.map((r) => (
        <div key={r.id} className="flex flex-col sm:flex-row sm:items-center gap-2 border-t pt-3">
          <div className="flex-1 text-sm">
            <p className="font-medium">
              Requested Code: {r.requested_member_code || "—"} · Phone: {r.requested_phone || "—"}
            </p>
            <p className="text-xs text-muted-foreground">User ID: {r.user_id}</p>
          </div>
          <select
            className="h-9 rounded border px-2 text-sm bg-background"
            value={selectedMemberByReq[r.id] ?? ""}
            onChange={(e) => setSelectedMemberByReq((p) => ({ ...p, [r.id]: e.target.value }))}
          >
            <option value="">Select verified member…</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.member_code || ""} · {m.full_name} ({m.phone || "no phone"})
              </option>
            ))}
          </select>
          <Button size="sm" disabled={busy} onClick={() => void confirmLink(r)}>
            Confirm Link
          </Button>
        </div>
      ))}
    </div>
  );
}

export function RevokeLinkControl({ linkId, onRevoked }: { linkId: string; onRevoked: () => void }) {
  const { toast } = useToast();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const revoke = async () => {
    if (!reason.trim()) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc("staff_revoke_member_link", {
        p_link_id: linkId,
        p_reason: reason.trim(),
      });
      if (error) throw error;
      toast({ title: "Link Revoked" });
      onRevoked();
    } catch (err) {
      toast({ title: "Error", description: (err as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex gap-2 items-center">
      <Input placeholder="Revocation reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button size="sm" variant="destructive" disabled={busy} onClick={() => void revoke()}>
        Revoke Link
      </Button>
    </div>
  );
}
