import { z } from "zod";

export const indianPhoneRegex = /^[6-9][0-9]{9}$/;
export const aadhaarRegex = /^[0-9]{12}$/;
export const panRegex = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const ifscRegex = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const accountNumberRegex = /^[0-9]{6,30}$/;

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, "Enter your full name (min 2 chars)").max(100),
    email: z.string().trim().email("Enter a valid email address").max(255),
    phone: z
      .string()
      .trim()
      .regex(indianPhoneRegex, "Enter a valid 10-digit Indian mobile number"),
    password: z.string().min(8, "Password must be at least 8 characters").max(72),
    confirmPassword: z.string(),
    acceptedTerms: z.boolean().refine((v) => v === true, "Accept Terms & Privacy Notice"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const signInSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(6, "Enter your password"),
});

export const personalDetailsSchema = z.object({
  full_name: z.string().trim().min(2, "Enter full name").max(100),
  phone: z.string().trim().regex(indianPhoneRegex, "Enter a valid 10-digit mobile number"),
  address: z.string().trim().min(5, "Enter full residential address").max(500),
  aadhaar_number: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, ""))
    .refine((v) => v === "" || aadhaarRegex.test(v), "Aadhaar must be 12 digits"),
  pan_number: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => panRegex.test(v), "Enter a valid 10-character PAN (e.g. ABCDE1234F)"),
});

export const bankDetailsSchema = z
  .object({
    account_holder_name: z.string().trim().min(2, "Enter account holder name").max(100),
    bank_name: z.string().trim().min(2, "Enter bank name").max(100),
    bank_branch: z.string().trim().min(2, "Enter bank branch name").max(100),
    account_number: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s+/g, ""))
      .refine((v) => accountNumberRegex.test(v), "Account number must be 6 to 30 digits"),
    confirm_account_number: z
      .string()
      .trim()
      .transform((v) => v.replace(/\s+/g, "")),
    ifsc_code: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => ifscRegex.test(v), "Enter a valid 11-character IFSC (e.g. SBIN0001234)"),
    bank_proof_type: z.enum(["passbook", "cancelled_cheque"]),
  })
  .refine((d) => d.account_number === d.confirm_account_number, {
    message: "Account numbers do not match",
    path: ["confirm_account_number"],
  });

export function maskAadhaar(aadhaar?: string | null): string {
  const digits = (aadhaar ?? "").replace(/\D/g, "");
  if (digits.length < 4) return "—";
  return `XXXX XXXX ${digits.slice(-4)}`;
}

export function maskPan(pan?: string | null): string {
  const clean = (pan ?? "").trim().toUpperCase();
  if (clean.length < 4) return "—";
  return `${clean.slice(0, 2)}XXXXXX${clean.slice(-2)}`;
}

export function maskAccountNumber(account?: string | null): string {
  const clean = (account ?? "").replace(/\s+/g, "");
  if (clean.length < 4) return "—";
  return `${"X".repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
}
