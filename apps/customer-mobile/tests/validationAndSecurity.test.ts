/// <reference types="node" />
import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import {
  bankDetailsSchema,
  maskAadhaar,
  maskAccountNumber,
  maskPan,
  personalDetailsSchema,
  registerSchema,
} from "../src/domain/validation.ts";
import { en } from "../src/i18n/en.ts";
import { bn } from "../src/i18n/bn.ts";

function collectLeafKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v as Record<string, unknown>, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

describe("Validation, masking, and bilingual i18n parity", () => {
  it("validates Indian mobile, PAN, Aadhaar, and bank confirmation rules", () => {
    assert.equal(
      registerSchema.safeParse({
        fullName: "Riya Sen",
        email: "riya@example.com",
        phone: "9876543210",
        password: "Password123",
        confirmPassword: "Password123",
        acceptedTerms: true,
      }).success,
      true
    );

    assert.equal(
      registerSchema.safeParse({
        fullName: "Riya Sen",
        email: "riya@example.com",
        phone: "1234567890",
        password: "Password123",
        confirmPassword: "Password123",
        acceptedTerms: true,
      }).success,
      false
    );

    assert.equal(
      personalDetailsSchema.safeParse({
        full_name: "Riya Sen",
        phone: "9876543210",
        address: "12 Park Street, Kolkata",
        aadhaar_number: "123456789012",
        pan_number: "abcde1234f",
      }).success,
      true
    );

    assert.equal(
      bankDetailsSchema.safeParse({
        account_holder_name: "Riya Sen",
        bank_name: "State Bank of India",
        bank_branch: "Park Street",
        account_number: "123456789012",
        confirm_account_number: "123456789099",
        ifsc_code: "SBIN0001234",
        bank_proof_type: "passbook",
      }).success,
      false
    );
  });

  it("masks Aadhaar, PAN, and bank account numbers", () => {
    assert.equal(maskAadhaar("123456789012"), "XXXX XXXX 9012");
    assert.equal(maskPan("ABCDE1234F"), "ABXXXXXX4F");
    assert.equal(maskAccountNumber("123456789012"), "XXXXXXXX9012");
  });

  it("keeps complete English and Bengali translation key parity", () => {
    assert.deepEqual(collectLeafKeys(en as unknown as Record<string, unknown>), collectLeafKeys(bn as unknown as Record<string, unknown>));
  });
});
