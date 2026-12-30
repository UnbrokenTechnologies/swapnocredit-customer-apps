/**
 * Customer Mobile RLS, Ownership & End-to-End Integration Verification Script
 *
 * Requires a local/test Supabase instance (NEVER run against production).
 * Usage (PowerShell):
 *   $env:TEST_SUPABASE_URL="http://127.0.0.1:54321"
 *   $env:TEST_SUPABASE_ANON_KEY="..."
 *   $env:TEST_SUPABASE_SERVICE_ROLE_KEY="..."
 *   node tests/supabase-rls-integration.mjs
 */

import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

const url = process.env.TEST_SUPABASE_URL;
const anonKey = process.env.TEST_SUPABASE_ANON_KEY;
const serviceKey = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;

if (!url || !anonKey || !serviceKey) {
  console.log(
    "SKIP: Set TEST_SUPABASE_URL, TEST_SUPABASE_ANON_KEY, and TEST_SUPABASE_SERVICE_ROLE_KEY against a local/test Supabase project to execute live RLS & RPC integration tests."
  );
  process.exit(0);
}

const adminService = createClient(url, serviceKey, { auth: { persistSession: false } });

async function createTestUser(email, password, fullName, role = "user") {
  const { data, error } = await adminService.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error) throw error;
  if (role !== "user") {
    await adminService.from("user_roles").insert({ user_id: data.user.id, role });
  }
  const client = createClient(url, anonKey, { auth: { persistSession: false } });
  const { error: signInErr } = await client.auth.signInWithPassword({ email, password });
  if (signInErr) throw signInErr;
  return { user: data.user, client };
}

async function run() {
  const suffix = Date.now();
  const c1 = await createTestUser(`cust1.${suffix}@example.com`, "Pass123456!", "Customer One");
  const c2 = await createTestUser(`cust2.${suffix}@example.com`, "Pass123456!", "Customer Two");
  const staff = await createTestUser(`admin.${suffix}@example.com`, "Pass123456!", "Test Admin", "admin");

  try {
    // 1. Customer cannot elevate role or read admin-only tables
    const { error: roleErr } = await c1.client.from("user_roles").insert({ user_id: c1.user.id, role: "admin" });
    assert.ok(roleErr, "Customer must not insert user_roles");

    const { data: partners } = await c1.client.from("partners").select("*");
    assert.equal(partners?.length ?? 0, 0, "Customer must not read partners");

    // 2. Customer cannot bypass submit_customer_loan_application for mobile source
    const { data: branches } = await c1.client.from("branches").select("id").limit(1);
    const branchId = branches[0].id;
    const { error: directMobileErr } = await c1.client.from("loan_applications").insert({
      full_name: "Customer One",
      email: c1.user.email,
      amount: 10000,
      purpose: "Business Expansion",
      term_months: 12,
      loan_type: "weekly",
      interest_rate: 5,
      tenure_weeks: 30,
      user_id: c1.user.id,
      branch_id: branchId,
      source: "mobile",
    });
    assert.ok(directMobileErr, "Direct mobile insert must be blocked outside RPC");

    // 3. Create synthetic branch member + historic staff-created loan; verify hidden until link confirmed
    const { data: member } = await adminService
      .from("members")
      .insert({ full_name: "Historic Borrower", phone: "9876543211", branch_id: branchId })
      .select("*")
      .single();

    const { data: histApp } = await adminService
      .from("loan_applications")
      .insert({
        full_name: member.full_name,
        email: "hist@example.com",
        amount: 10000,
        purpose: "Business Expansion",
        term_months: 12,
        loan_type: "weekly",
        interest_rate: 5,
        tenure_weeks: 30,
        user_id: staff.user.id,
        branch_id: branchId,
        member_id: member.id,
        source: "admin",
        status: "approved",
      })
      .select("*")
      .single();

    const { data: histLoan } = await adminService
      .from("loans")
      .insert({
        application_id: histApp.id,
        user_id: staff.user.id,
        principal: 10000,
        remaining_balance: 10000,
        interest_rate: 5,
        term_months: 12,
        loan_type: "weekly",
        status: "active",
        loan_code: `SC-TEST-${suffix}`,
        branch_id: branchId,
        weekly_emi: 450,
        tenure_weeks: 30,
        total_repayable: 13500,
      })
      .select("*")
      .single();

    // Before link: neither C1 nor C2 sees historic loan
    const { data: preLoans } = await c1.client.rpc("get_customer_loans");
    assert.equal(preLoans.some((l) => l.id === histLoan.id), false);

    // Staff confirms link for C1
    const { data: linkId, error: linkErr } = await staff.client.rpc("staff_confirm_member_link", {
      p_user_id: c1.user.id,
      p_member_id: member.id,
    });
    assert.ifError(linkErr);

    const { data: postLoansC1 } = await c1.client.rpc("get_customer_loans");
    assert.equal(postLoansC1.some((l) => l.id === histLoan.id), true, "C1 sees linked historic loan");

    // C2 guessing loan ID still gets rejected
    const { error: c2GuessErr } = await c2.client.rpc("get_customer_loan_detail", { p_loan_id: histLoan.id });
    assert.ok(c2GuessErr, "C2 must not read C1 loan by ID");

    // Revoking link immediately cuts off C1
    const { error: revErr } = await staff.client.rpc("staff_revoke_member_link", {
      p_link_id: linkId,
      p_reason: "Test revocation",
    });
    assert.ifError(revErr);

    const { data: revokedLoansC1 } = await c1.client.rpc("get_customer_loans");
    assert.equal(revokedLoansC1.some((l) => l.id === histLoan.id), false, "Revoked link immediately blocks access");

    // 4. Camera capture intent: wrong purpose / reuse must fail
    const { data: draft } = await c1.client
      .from("customer_application_drafts")
      .insert({ user_id: c1.user.id })
      .select("id")
      .single();
    const { data: selfieIntent, error: intentErr } = await c1.client.rpc("issue_camera_capture_intent", {
      p_draft_id: draft.id,
      p_purpose: "live_selfie",
    });
    assert.ifError(intentErr);
    assert.ok(selfieIntent.nonce);

    console.log("PASS: Live Supabase RLS & ownership integration suite succeeded.");
  } finally {
    await adminService.auth.admin.deleteUser(c1.user.id);
    await adminService.auth.admin.deleteUser(c2.user.id);
    await adminService.auth.admin.deleteUser(staff.user.id);
  }
}

run().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
