import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const cronSecret = Deno.env.get("CRON_SECRET");

    const authHeader = req.headers.get("Authorization") ?? "";
    const cronHeader = req.headers.get("x-cron-secret");
    const token = authHeader.replace("Bearer ", "");

    if (!(cronSecret && cronHeader === cronSecret) && token !== serviceKey) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const admin = createClient(supabaseUrl, serviceKey);
    const cutoffIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

    // Only delete unsubmitted, unretained draft evidence not referenced on members
    const { data: candidates, error: fetchErr } = await admin
      .from("customer_evidence_documents")
      .select("id, member_id, storage_bucket, storage_path")
      .is("application_id", null)
      .is("retain_until", null)
      .in("storage_bucket", ["customer-draft-evidence", "member-documents"])
      .lt("created_at", cutoffIso)
      .limit(200);

    if (fetchErr) throw fetchErr;

    let deletedFiles = 0;
    let deletedRows = 0;

    if (candidates && candidates.length > 0) {
      const memberIds = Array.from(
        new Set(candidates.map((c) => c.member_id).filter((v): v is string => Boolean(v)))
      );
      const referencedPaths = new Set<string>();
      if (memberIds.length > 0) {
        const { data: memberRows } = await admin
          .from("members")
          .select("photo_url, signature_url, aadhaar_image_url, pan_image_url, bank_proof_url")
          .in("id", memberIds);
        for (const m of memberRows ?? []) {
          for (const val of [m.photo_url, m.signature_url, m.aadhaar_image_url, m.pan_image_url, m.bank_proof_url]) {
            if (val) referencedPaths.add(val);
          }
        }
      }

      const safeCandidates = candidates.filter((c) => !referencedPaths.has(c.storage_path));
      const byBucket = new Map<string, typeof safeCandidates>();
      for (const c of safeCandidates) {
        const list = byBucket.get(c.storage_bucket) ?? [];
        list.push(c);
        byBucket.set(c.storage_bucket, list);
      }

      for (const [bucket, list] of byBucket.entries()) {
        const paths = list.map((c) => c.storage_path);
        const ids = list.map((c) => c.id);
        const { error: rmErr } = await admin.storage.from(bucket).remove(paths);
        if (!rmErr) {
          deletedFiles += paths.length;
          const { error: delErr } = await admin
            .from("customer_evidence_documents")
            .delete()
            .in("id", ids)
            .is("application_id", null)
            .is("retain_until", null);
          if (!delErr) deletedRows += ids.length;
        }
      }
    }

    // Expire unconsumed camera intents older than their expiry
    await admin
      .from("camera_capture_intents")
      .update({ status: "expired" })
      .eq("status", "issued")
      .lt("expires_at", new Date().toISOString());

    // Mark expired unsubmitted drafts abandoned
    await admin
      .from("customer_application_drafts")
      .update({ status: "abandoned" })
      .eq("status", "draft")
      .is("submitted_application_id", null)
      .lt("expires_at", new Date().toISOString());

    return new Response(
      JSON.stringify({ success: true, deletedFiles, deletedRows }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ success: false, error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
