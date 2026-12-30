import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MAX_FINAL_BYTES = 300 * 1024; // 307,200 bytes — matches web imageResize.ts
const CAMERA_ONLY_TYPES = new Set(["live_selfie", "handwritten_signature"]);
const ALLOWED_DOC_TYPES = new Set(["live_selfie", "handwritten_signature", "aadhaar", "pan", "bank_proof"]);

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function detectImageFormatAndSize(bytes: Uint8Array): { mime: "image/jpeg" | "image/png"; ext: "jpg" | "png"; width: number; height: number } | null {
  if (bytes.length < 24) return null;

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width < 100 || height < 100 || width > 6000 || height > 6000) return null;
    return { mime: "image/png", ext: "png", width, height };
  }

  // JPEG signature: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      offset += 2;
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      const length = (bytes[offset] << 8) | bytes[offset + 1];
      if (length < 2 || offset + length > bytes.length) break;
      // SOF0, SOF1, SOF2
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
        const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
        if (width < 100 || height < 100 || width > 6000 || height > 6000) return null;
        return { mime: "image/jpeg", ext: "jpg", width, height };
      }
      offset += length;
    }
    return null;
  }

  return null;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return jsonResponse({ error: "Missing authorization header" }, 401);
    }

    const token = authHeader.replace("Bearer ", "");
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser(token);
    if (authError || !user) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    const admin = createClient(supabaseUrl, supabaseServiceKey);

    // Handle signed URL requests cleanly with server-side ownership checks
    const url = new URL(req.url);
    if (req.method === "GET" || url.searchParams.get("action") === "sign") {
      const documentId = url.searchParams.get("document_id");
      if (!documentId) return jsonResponse({ error: "document_id is required" }, 400);

      const { data: doc, error: docErr } = await admin
        .from("customer_evidence_documents")
        .select("id, user_id, application_id, storage_bucket, storage_path")
        .eq("id", documentId)
        .maybeSingle();
      if (docErr || !doc) return jsonResponse({ error: "Document not found" }, 404);

      const { data: isStaff } = await admin.rpc("is_staff", { _user_id: user.id });
      let allowed = Boolean(isStaff);
      if (!allowed) {
        if (doc.application_id) {
          const { data: isOwner } = await admin.rpc("is_application_owner", {
            p_application_id: doc.application_id,
            p_user_id: user.id,
          });
          allowed = Boolean(isOwner);
        } else {
          allowed = doc.user_id === user.id;
        }
      }
      if (!allowed) return jsonResponse({ error: "Forbidden" }, 403);

      const { data: signed, error: signErr } = await admin.storage
        .from(doc.storage_bucket)
        .createSignedUrl(doc.storage_path, 300);
      if (signErr || !signed) return jsonResponse({ error: "Could not sign URL" }, 500);
      return jsonResponse({ signed_url: signed.signedUrl, expires_in: 300 });
    }

    if (req.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    const form = await req.formData();
    const docType = String(form.get("doc_type") ?? "");
    const docSide = String(form.get("doc_side") ?? "single");
    const bankSubtypeRaw = form.get("bank_proof_subtype");
    const bankSubtype = bankSubtypeRaw ? String(bankSubtypeRaw) : null;
    const draftId = form.get("draft_id") ? String(form.get("draft_id")) : null;
    const applicationId = form.get("application_id") ? String(form.get("application_id")) : null;
    const intentId = form.get("intent_id") ? String(form.get("intent_id")) : null;
    const intentNonce = form.get("intent_nonce") ? String(form.get("intent_nonce")) : null;
    const idempotencyKey = form.get("idempotency_key") ? String(form.get("idempotency_key")) : null;
    const file = form.get("file");

    if (!ALLOWED_DOC_TYPES.has(docType)) {
      return jsonResponse({ error: "Unsupported document type" }, 400);
    }
    if (docType === "aadhaar" && !["front", "back"].includes(docSide)) {
      return jsonResponse({ error: "Aadhaar requires front or back side" }, 400);
    }
    if (docType !== "aadhaar" && docSide !== "single") {
      return jsonResponse({ error: "Invalid document side" }, 400);
    }
    if (docType === "bank_proof" && !["passbook", "cancelled_cheque"].includes(bankSubtype ?? "")) {
      return jsonResponse({ error: "Bank proof requires passbook or cancelled_cheque type" }, 400);
    }
    if (!(file instanceof File)) {
      return jsonResponse({ error: "Image file is required" }, 400);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_FINAL_BYTES) {
      return jsonResponse({
        error: `Compressed image must be 1 byte to ${MAX_FINAL_BYTES} bytes (300 KB). Received ${bytes.length} bytes.`,
      }, 400);
    }

    const parsedImage = detectImageFormatAndSize(bytes);
    if (!parsedImage) {
      return jsonResponse({
        error: "Invalid or unreadable JPEG/PNG image or dimensions out of bounds (100px - 6000px).",
      }, 400);
    }

    // Validate ownership of target draft or correction-requested application
    if (applicationId) {
      const { data: isOwner } = await admin.rpc("is_application_owner", {
        p_application_id: applicationId,
        p_user_id: user.id,
      });
      if (!isOwner) return jsonResponse({ error: "Application not found" }, 403);

      const { data: slotDoc } = await admin
        .from("customer_evidence_documents")
        .select("id, review_state")
        .eq("application_id", applicationId)
        .eq("doc_type", docType)
        .eq("doc_side", docSide)
        .eq("is_current", true)
        .maybeSingle();

      if (!slotDoc || slotDoc.review_state !== "correction_requested") {
        return jsonResponse({ error: "This document slot is not marked for correction" }, 409);
      }
    } else if (draftId) {
      const { data: draft } = await admin
        .from("customer_application_drafts")
        .select("id, user_id, status")
        .eq("id", draftId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!draft || draft.status !== "draft") {
        return jsonResponse({ error: "Active draft not found" }, 404);
      }
    } else {
      return jsonResponse({ error: "draft_id or application_id is required" }, 400);
    }

    // Camera-only slots MUST validate & consume a single-use server-issued intent
    let consumedIntentId: string | null = null;
    if (CAMERA_ONLY_TYPES.has(docType)) {
      if (!intentId || !intentNonce) {
        return jsonResponse({ error: "A valid camera capture intent is required for live captures" }, 403);
      }

      const { data: intent } = await admin
        .from("camera_capture_intents")
        .select("*")
        .eq("id", intentId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (!intent || intent.nonce !== intentNonce) {
        return jsonResponse({ error: "Invalid camera capture intent" }, 403);
      }
      if (intent.purpose !== docType) {
        return jsonResponse({ error: "Camera intent purpose mismatch" }, 403);
      }
      if (draftId && intent.draft_id !== draftId) {
        return jsonResponse({ error: "Camera intent draft mismatch" }, 403);
      }
      if (applicationId && intent.application_id !== applicationId) {
        return jsonResponse({ error: "Camera intent application mismatch" }, 403);
      }
      if (new Date(intent.expires_at).getTime() <= Date.now()) {
        await admin.from("camera_capture_intents").update({ status: "expired" }).eq("id", intent.id);
        return jsonResponse({ error: "Camera capture session expired. Please take a fresh photo." }, 410);
      }

      // Idempotent retry check if network dropped after intent consumption
      if (intent.status === "consumed") {
        if (idempotencyKey && intent.idempotency_key === idempotencyKey) {
          const { data: existingDoc } = await admin
            .from("customer_evidence_documents")
            .select("id, doc_type, doc_side, version, byte_size, review_state, storage_bucket, storage_path")
            .eq("capture_intent_id", intent.id)
            .eq("is_current", true)
            .maybeSingle();
          if (existingDoc) {
            const { data: signed } = await admin.storage
              .from(existingDoc.storage_bucket)
              .createSignedUrl(existingDoc.storage_path, 300);
            return jsonResponse({
              idempotent: true,
              document_id: existingDoc.id,
              doc_type: existingDoc.doc_type,
              doc_side: existingDoc.doc_side,
              version: existingDoc.version,
              byte_size: existingDoc.byte_size,
              review_state: existingDoc.review_state,
              signed_url: signed?.signedUrl ?? null,
            });
          }
        }
        return jsonResponse({ error: "Camera capture intent has already been used" }, 409);
      }

      if (intent.status !== "issued") {
        return jsonResponse({ error: "Camera capture intent is not active" }, 409);
      }

      const { data: updatedIntent, error: consumeErr } = await admin
        .from("camera_capture_intents")
        .update({
          status: "consumed",
          consumed_at: new Date().toISOString(),
          idempotency_key: idempotencyKey,
        })
        .eq("id", intent.id)
        .eq("status", "issued")
        .select("id")
        .maybeSingle();

      if (consumeErr || !updatedIntent) {
        return jsonResponse({ error: "Camera capture intent could not be claimed" }, 409);
      }
      consumedIntentId = updatedIntent.id;
    }

    // Check if the customer already has a verified member_id so we can store directly
    // in the existing website's `member-documents` bucket.
    let targetMemberId: string | null = null;
    if (applicationId) {
      const { data: appRow } = await admin
        .from("loan_applications")
        .select("member_id")
        .eq("id", applicationId)
        .maybeSingle();
      targetMemberId = appRow?.member_id ?? null;
    }
    if (!targetMemberId) {
      const { data: linkRow } = await admin
        .from("customer_member_links")
        .select("member_id")
        .eq("user_id", user.id)
        .eq("status", "verified")
        .maybeSingle();
      targetMemberId = linkRow?.member_id ?? null;
    }

    const memberDocKindMap: Record<string, { column?: string; filePrefix: string }> = {
      "live_selfie:single": { column: "photo_url", filePrefix: "photo" },
      "handwritten_signature:single": { column: "signature_url", filePrefix: "signature" },
      "aadhaar:front": { column: "aadhaar_image_url", filePrefix: "aadhaar" },
      "aadhaar:back": { filePrefix: "aadhaar-back" },
      "pan:single": { column: "pan_image_url", filePrefix: "pan" },
      "bank_proof:single": { column: "bank_proof_url", filePrefix: "bank_proof" },
    };
    const mapping = memberDocKindMap[`${docType}:${docSide}`] ?? { filePrefix: docType };

    const targetBucket = targetMemberId ? "member-documents" : "customer-draft-evidence";
    const digest = await sha256Hex(bytes);
    const storagePath = targetMemberId
      ? `${targetMemberId}/${mapping.filePrefix}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${parsedImage.ext}`
      : `evidence/${crypto.randomUUID()}.${parsedImage.ext}`;

    const { error: uploadErr } = await admin.storage
      .from(targetBucket)
      .upload(storagePath, bytes, {
        contentType: parsedImage.mime,
        upsert: false,
      });

    if (uploadErr) {
      return jsonResponse({ error: `Storage upload failed: ${uploadErr.message}` }, 500);
    }

    // Find current version for this slot and supersede cleanly
    let slotQuery = admin
      .from("customer_evidence_documents")
      .select("id, version")
      .eq("doc_type", docType)
      .eq("doc_side", docSide)
      .eq("is_current", true);

    slotQuery = applicationId
      ? slotQuery.eq("application_id", applicationId)
      : slotQuery.eq("draft_id", draftId!).is("application_id", null);

    const { data: currentSlot } = await slotQuery.maybeSingle();
    const nextVersion = (currentSlot?.version ?? 0) + 1;

    if (currentSlot) {
      await admin
        .from("customer_evidence_documents")
        .update({ is_current: false, review_state: "superseded" })
        .eq("id", currentSlot.id);
    }

    const { data: inserted, error: insertErr } = await admin
      .from("customer_evidence_documents")
      .insert({
        user_id: user.id,
        draft_id: draftId,
        application_id: applicationId,
        member_id: targetMemberId,
        doc_type: docType,
        doc_side: docSide,
        bank_proof_subtype: docType === "bank_proof" ? bankSubtype : null,
        version: nextVersion,
        is_current: true,
        storage_bucket: targetBucket,
        storage_path: storagePath,
        mime_type: parsedImage.mime,
        byte_size: bytes.length,
        width: parsedImage.width,
        height: parsedImage.height,
        sha256: digest,
        capture_intent_id: consumedIntentId,
        review_state: "pending",
        promoted_to_member_at: targetMemberId && applicationId && mapping.column ? new Date().toISOString() : null,
      })
      .select("id, doc_type, doc_side, version, byte_size, review_state")
      .single();

    if (insertErr || !inserted) {
      await admin.storage.from(targetBucket).remove([storagePath]);
      return jsonResponse({ error: insertErr?.message ?? "Could not record evidence" }, 500);
    }

    // If correcting an already-submitted application, keep members table in sync immediately
    if (targetMemberId && applicationId && mapping.column) {
      await admin
        .from("members")
        .update({ [mapping.column]: storagePath })
        .eq("id", targetMemberId);
    }

    const { data: signed } = await admin.storage
      .from(targetBucket)
      .createSignedUrl(storagePath, 300);

    return jsonResponse({
      idempotent: false,
      document_id: inserted.id,
      doc_type: inserted.doc_type,
      doc_side: inserted.doc_side,
      version: inserted.version,
      byte_size: inserted.byte_size,
      review_state: inserted.review_state,
      signed_url: signed?.signedUrl ?? null,
    });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Unexpected error" }, 500);
  }
});
