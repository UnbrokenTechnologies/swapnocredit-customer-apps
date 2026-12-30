import { Asset } from "expo-asset";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { Image, Platform } from "react-native";
import { formatINR, formatSqlDate, formatTimestampIST, weeklyDueDate } from "@/domain/loanCalculations";
import type { CustomerLoanDetailPayload, SiteSettingsRecord } from "./api";
import { safeDeleteFile } from "./tempCleanup";

const esc = (v: unknown): string =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]!);

async function loadBundledLogoDataUri(): Promise<string> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const assetModule = require("../../assets/branding/swapno-credit-logo.png");
    let uri = Image.resolveAssetSource?.(assetModule)?.uri ?? "";
    if (!uri) {
      const asset = Asset.fromModule(assetModule);
      await asset.downloadAsync();
      uri = asset.localUri ?? asset.uri ?? "";
    }
    if (!uri) return "";
    if (uri.startsWith("data:")) return uri;
    const response = await fetch(uri);
    const blob = await response.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => resolve("");
      reader.readAsDataURL(blob);
    });
  } catch {
    return "";
  }
}

const baseDocCss = `
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    color: #163047;
    font: 10pt/1.45 "Noto Sans", "Noto Sans Bengali", Arial, sans-serif;
    font-variant-numeric: tabular-nums;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 2px solid #163047;
    padding-bottom: 10px;
    margin-bottom: 14px;
  }
  header img { width: 110px; height: 64px; object-fit: contain; }
  .eyebrow { color: #1C8740; font-size: 8pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px; margin: 0; }
  h1 { font-size: 16pt; color: #163047; margin: 2px 0 0; }
  h2 { font-size: 11pt; color: #174182; margin: 16px 0 6px; border-bottom: 1px solid #DFE7F0; padding-bottom: 3px; }
  .grid { display: flex; flex-wrap: wrap; gap: 10px; margin: 8px 0; }
  .box { flex: 1; min-width: 140px; background: #F2F6FB; border-left: 3px solid #174182; padding: 8px 10px; }
  .box small { display: block; color: #64748B; font-size: 8pt; }
  .box strong { font-size: 11pt; color: #163047; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 9pt; }
  th, td { padding: 6px 7px; border-bottom: 1px solid #DFE7F0; text-align: left; }
  th { background: #163047; color: #FFFFFF; font-weight: 600; }
  tr { break-inside: avoid; }
  .right { text-align: right; }
  .paid { color: #1C8740; font-weight: 700; }
  footer { margin-top: 18px; padding-top: 8px; border-top: 1px solid #1C8740; font-size: 8pt; color: #64748B; display: flex; justify-content: space-between; }
`;

export function buildAgreementHtml(
  detail: CustomerLoanDetailPayload,
  settings: SiteSettingsRecord,
  logoDataUri: string
): string {
  const { loan, schedule } = detail;
  const code = loan.loan_code ?? loan.id.slice(0, 8);
  const feeAmount = Number(loan.fee_amount ?? 0);
  const feePercent = Number(loan.fee_percent ?? 0);
  const principal = Number(loan.principal);
  const netDisbursed = Math.max(0, Math.round((principal - feeAmount) * 100) / 100);
  const firstRow = schedule[0];
  const lastRow = schedule[schedule.length - 1];

  return `<!doctype html><html><head><meta charset="utf-8"><title>Agreement ${esc(code)}</title><style>${baseDocCss}</style></head><body>
    <header>
      ${logoDataUri ? `<img src="${esc(logoDataUri)}" alt="Swapno Credit" />` : `<strong>${esc(settings.company_name)}</strong>`}
      <div style="text-align:right">
        <p class="eyebrow">Approved Loan Summary</p>
        <h1>Loan Agreement</h1>
      </div>
    </header>
    <div class="grid">
      <div class="box"><small>Loan Code</small><strong>${esc(code)}</strong></div>
      <div class="box"><small>Borrower</small><strong>${esc(loan.borrower_name)}</strong></div>
      <div class="box"><small>Branch</small><strong>${esc(loan.branch_name ?? "Head Office")}</strong></div>
      <div class="box"><small>Disbursed / Start</small><strong>${esc(formatSqlDate(loan.approved_date ?? loan.start_date))}</strong></div>
    </div>
    <h2>Financial Terms</h2>
    <table><tbody>
      <tr><th>Principal</th><td class="right">${esc(formatINR(principal))}</td><th>Interest Rate</th><td class="right">${esc(loan.interest_rate)}% (${esc(loan.loan_type)})</td></tr>
      <tr><th>Processing Fee (${esc(feePercent)}%)</th><td class="right">${esc(formatINR(feeAmount))}</td><th>Net Disbursement</th><td class="right">${esc(formatINR(netDisbursed))}</td></tr>
      <tr><th>Total Repayable</th><td class="right">${esc(loan.total_repayable ? formatINR(loan.total_repayable) : "Per schedule / ledger")}</td><th>Status</th><td class="right">${esc(loan.status.toUpperCase())}</td></tr>
      ${firstRow ? `<tr><th>First Due Date</th><td class="right">${esc(formatSqlDate(firstRow.due_date))}</td><th>Final Due Date</th><td class="right">${esc(formatSqlDate(lastRow?.due_date))}</td></tr>` : ""}
    </tbody></table>
    <h2>Recorded Terms & Disclosures</h2>
    <ol>
      <li>This summary reflects the approved loan snapshot recorded by ${esc(settings.company_name)}${loan.branch_name ? ` (${esc(loan.branch_name)})` : ""}.</li>
      <li>The processing fee of ${esc(formatINR(feeAmount))} is recorded once at disbursement and is never charged again on instalments.</li>
      <li>Repayments are collected exclusively by authorised Swapno Credit staff and recorded against loan ${esc(code)}.</li>
      ${loan.loan_type === "weekly" && loan.tenure_weeks ? `<li>Weekly flat interest accrues at ${esc(loan.interest_rate)}% per 30-day month across ${esc(loan.tenure_weeks)} weekly instalments (${esc(weeklyDueDate(loan.start_date.slice(0, 10), 1))} to ${esc(weeklyDueDate(loan.start_date.slice(0, 10), loan.tenure_weeks))}).</li>` : ""}
    </ol>
    <footer>
      <span>${esc(settings.company_name)} · ${esc(settings.company_address ?? "")}</span>
      <span>Generated ${esc(formatTimestampIST(new Date().toISOString()))}</span>
    </footer>
  </body></html>`;
}

export function buildScheduleHtml(
  detail: CustomerLoanDetailPayload,
  settings: SiteSettingsRecord,
  logoDataUri: string
): string {
  const { loan, schedule } = detail;
  const code = loan.loan_code ?? loan.id.slice(0, 8);
  const totalScheduled = schedule.reduce((s, r) => s + Number(r.amount || 0), 0);
  const totalPaid = schedule.reduce((s, r) => s + Number(r.paid_amount || 0), 0);

  return `<!doctype html><html><head><meta charset="utf-8"><title>Schedule ${esc(code)}</title><style>${baseDocCss}</style></head><body>
    <header>
      ${logoDataUri ? `<img src="${esc(logoDataUri)}" alt="Swapno Credit" />` : `<strong>${esc(settings.company_name)}</strong>`}
      <div style="text-align:right">
        <p class="eyebrow">Repayment Calendar</p>
        <h1>EMI Schedule</h1>
      </div>
    </header>
    <div class="grid">
      <div class="box"><small>Loan Code</small><strong>${esc(code)}</strong></div>
      <div class="box"><small>Borrower</small><strong>${esc(loan.borrower_name)}</strong></div>
      <div class="box"><small>Total Scheduled</small><strong>${esc(formatINR(totalScheduled))}</strong></div>
      <div class="box"><small>Paid / Remaining</small><strong>${esc(formatINR(totalPaid))} / ${esc(formatINR(Math.max(0, totalScheduled - totalPaid)))}</strong></div>
    </div>
    <table>
      <thead><tr><th>#</th><th>Due Date</th><th class="right">EMI Amount</th><th class="right">Paid</th><th>Status</th><th>Paid Date</th></tr></thead>
      <tbody>
        ${schedule.map((r) => `<tr>
          <td>${esc(r.installment_no)}</td>
          <td>${esc(formatSqlDate(r.due_date))}</td>
          <td class="right">${esc(formatINR(r.amount))}</td>
          <td class="right">${esc(formatINR(r.paid_amount))}</td>
          <td class="${r.status === "paid" ? "paid" : ""}">${esc(r.status === "paid" ? "Paid" : "Pending")}</td>
          <td>${esc(r.paid_date ? formatTimestampIST(r.paid_date) : "—")}</td>
        </tr>`).join("")}
      </tbody>
    </table>
    <footer>
      <span>${esc(settings.company_name)} · ${esc(loan.branch_name ?? "")}</span>
      <span>${esc(code)}</span>
    </footer>
  </body></html>`;
}

export function buildPaymentReceiptHtml(
  detail: CustomerLoanDetailPayload,
  payment: CustomerLoanDetailPayload["payments"][number],
  settings: SiteSettingsRecord,
  logoDataUri: string
): string {
  if (payment.status !== "paid") {
    throw new Error("Pending interest notices cannot be issued as paid receipts.");
  }
  const { loan } = detail;
  const code = loan.loan_code ?? loan.id.slice(0, 8);
  const methodLabel = payment.payment_method === "auto" ? "Auto / Digital Collection" : "Cash / Branch Collection";

  return `<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${esc(code)}</title><style>${baseDocCss}</style></head><body>
    <header>
      ${logoDataUri ? `<img src="${esc(logoDataUri)}" alt="Swapno Credit" />` : `<strong>${esc(settings.company_name)}</strong>`}
      <div style="text-align:right">
        <p class="eyebrow">Payment Receipt</p>
        <h1>Official Receipt</h1>
      </div>
    </header>
    <div class="grid">
      <div class="box"><small>Receipt Reference</small><strong>${esc(payment.id.slice(0, 12).toUpperCase())}</strong></div>
      <div class="box"><small>Loan Code</small><strong>${esc(code)}</strong></div>
      <div class="box"><small>Borrower</small><strong>${esc(loan.borrower_name)}</strong></div>
      <div class="box"><small>Payment Date (IST)</small><strong>${esc(formatTimestampIST(payment.payment_date))}</strong></div>
    </div>
    <table><tbody>
      <tr><th>Amount Received</th><td class="right"><strong>${esc(formatINR(payment.amount))}</strong></td></tr>
      <tr><th>Principal Portion</th><td class="right">${esc(formatINR(payment.principal_portion))}</td></tr>
      <tr><th>Interest Portion</th><td class="right">${esc(formatINR(payment.interest_portion))}</td></tr>
      <tr><th>Recorded Method</th><td class="right">${esc(methodLabel)}</td></tr>
      <tr><th>Status</th><td class="right paid">PAID</td></tr>
      <tr><th>Remaining Principal Balance</th><td class="right">${esc(formatINR(loan.remaining_balance))}</td></tr>
    </tbody></table>
    <footer>
      <span>${esc(settings.company_name)} · ${esc(loan.branch_name ?? "")}</span>
      <span>Computer-generated receipt · ${esc(code)}</span>
    </footer>
  </body></html>`;
}

export async function exportAndShareHtmlPdf(html: string, title: string): Promise<void> {
  if (Platform.OS === "web") {
    await Print.printAsync({ html });
    return;
  }
  const { uri } = await Print.printToFileAsync({ html, base64: false });
  try {
    const canShare = await Sharing.isAvailableAsync();
    if (canShare) {
      await Sharing.shareAsync(uri, {
        mimeType: "application/pdf",
        dialogTitle: title,
        UTI: "com.adobe.pdf",
      });
    } else {
      await Print.printAsync({ html });
    }
  } finally {
    safeDeleteFile(uri);
  }
}

export async function printHtmlDocument(html: string): Promise<void> {
  await Print.printAsync({ html });
}

export async function createAgreementPdf(detail: CustomerLoanDetailPayload, settings: SiteSettingsRecord, mode: "share" | "print") {
  const logo = await loadBundledLogoDataUri();
  const html = buildAgreementHtml(detail, settings, logo);
  if (mode === "print") await printHtmlDocument(html);
  else await exportAndShareHtmlPdf(html, `Agreement ${detail.loan.loan_code ?? ""}`);
}

export async function createSchedulePdf(detail: CustomerLoanDetailPayload, settings: SiteSettingsRecord, mode: "share" | "print") {
  const logo = await loadBundledLogoDataUri();
  const html = buildScheduleHtml(detail, settings, logo);
  if (mode === "print") await printHtmlDocument(html);
  else await exportAndShareHtmlPdf(html, `EMI Schedule ${detail.loan.loan_code ?? ""}`);
}

export async function createReceiptPdf(
  detail: CustomerLoanDetailPayload,
  payment: CustomerLoanDetailPayload["payments"][number],
  settings: SiteSettingsRecord,
  mode: "share" | "print"
) {
  const logo = await loadBundledLogoDataUri();
  const html = buildPaymentReceiptHtml(detail, payment, settings, logo);
  if (mode === "print") await printHtmlDocument(html);
  else await exportAndShareHtmlPdf(html, `Receipt ${detail.loan.loan_code ?? ""}`);
}
