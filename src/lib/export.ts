import ExcelJS from "exceljs";

export type ExportableListing = {
  companyName: string; mcNumber: string; dotNumber: string; authorityType: string; verificationStatus: string;
  status: string; authorityAgeMonths: number; safetyRating: string; insuranceActive: boolean; outOfService: boolean;
  region: string; priceCents: number; featured: boolean; boostTier?: string | null; boostExpiresAt?: Date | string | null;
  isDemo: boolean; createdAt: Date | string;
};

export type ExportableBoostOrder = {
  invoiceNumber: string; createdAt: Date | string; status: string; paidAt?: Date | string | null;
  tier: string; amountCents: number; paymentIntentId?: string | null; receiptUrl?: string | null;
};

const navy = "14202B";
const orange = "F28B42";
const white = "FFFFFF";

function toDateOrValue(value: Date | string | null | undefined, fallback: string | Date = "—") {
  if (!value) return fallback;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed;
}

function styleHeader(row: ExcelJS.Row) {
  row.height = 28;
  row.eachCell((cell) => {
    cell.font = { name: "Aptos", size: 10, bold: true, color: { argb: white } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: navy } };
    cell.alignment = { vertical: "middle", wrapText: true };
    cell.border = { bottom: { style: "medium", color: { argb: orange } } };
  });
}

export function createInventoryWorkbook(items: ExportableListing[]) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "WEUNDY MC/DOT Marketplace";
  workbook.created = new Date();
  workbook.subject = "Authority marketplace inventory export";
  workbook.title = "Weundy Marketplace Inventory";
  const sheet = workbook.addWorksheet("Authority inventory", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = [
    { header: "Company", key: "company", width: 28 }, { header: "MC number", key: "mc", width: 16 },
    { header: "USDOT number", key: "dot", width: 16 }, { header: "Authority type", key: "type", width: 16 },
    { header: "Verification", key: "verification", width: 16 }, { header: "Availability", key: "status", width: 14 },
    { header: "Authority age (months)", key: "age", width: 22 }, { header: "Safety rating", key: "safety", width: 20 },
    { header: "Insurance on file", key: "insurance", width: 18 }, { header: "Out of service", key: "oos", width: 16 },
    { header: "Location", key: "region", width: 24 }, { header: "Asking price (USD)", key: "price", width: 20 },
    { header: "Boost tier", key: "boost", width: 18 }, { header: "Preview sample", key: "preview", width: 16 },
    { header: "Listed", key: "listed", width: 22 },
  ];
  const now = Date.now();
  items.forEach((item) => {
    const expiry = item.boostExpiresAt ? new Date(item.boostExpiresAt).getTime() : 0;
    const boostActive = Boolean(item.featured && expiry > now);
    sheet.addRow({
      company: item.companyName, mc: item.mcNumber, dot: item.dotNumber, type: item.authorityType,
      verification: item.verificationStatus, status: item.status, age: item.authorityAgeMonths, safety: item.safetyRating,
      insurance: item.insuranceActive ? "On file" : item.verificationStatus === "verified" ? "Not on file" : "Not verified",
      oos: item.outOfService ? "Flagged" : item.verificationStatus === "verified" ? "Clear" : "Not verified",
      region: item.region, price: item.priceCents / 100, boost: boostActive ? item.boostTier ?? "Active boost" : "—",
      preview: item.isDemo ? "Yes — sample only" : "No", listed: toDateOrValue(item.createdAt, new Date()),
    });
  });
  styleHeader(sheet.getRow(1));
  sheet.autoFilter = { from: "A1", to: "O1" };
  sheet.getColumn("price").numFmt = '"$"#,##0.00';
  sheet.getColumn("listed").numFmt = "mmm d, yyyy h:mm AM/PM";
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber > 1) {
      row.height = 22;
      row.eachCell((cell) => {
        cell.font = { name: "Aptos", size: 10, color: { argb: navy } };
        cell.alignment = { vertical: "middle" };
        if (rowNumber % 2 === 0) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "F3F6F7" } };
      });
    }
  });
  return workbook;
}

export function createInvoiceWorkbook(order: ExportableBoostOrder, listing: ExportableListing) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "WEUNDY MC/DOT Marketplace";
  workbook.title = `Invoice ${order.invoiceNumber}`;
  workbook.subject = "Authority listing boost receipt";
  const sheet = workbook.addWorksheet("Boost invoice");
  sheet.columns = [{ width: 30 }, { width: 62 }];
  sheet.mergeCells("A1:B1");
  sheet.getCell("A1").value = "WEUNDY / AUTHORITY MARKETPLACE";
  sheet.getCell("A1").font = { name: "Aptos Display", size: 18, bold: true, color: { argb: white } };
  sheet.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: navy } };
  sheet.getRow(1).height = 36;
  sheet.mergeCells("A2:B2");
  sheet.getCell("A2").value = "BOOST ORDER INVOICE / RECEIPT";
  sheet.getCell("A2").font = { size: 12, bold: true, color: { argb: orange } };
  const details: Array<[string, string | number | Date]> = [
    ["Invoice number", order.invoiceNumber], ["Order date", toDateOrValue(order.createdAt, new Date())],
    ["Payment status", order.status.toUpperCase()], ["Paid at", toDateOrValue(order.paidAt, "Not paid")],
    ["Listing", listing.companyName], ["MC / USDOT", `MC ${listing.mcNumber} / USDOT ${listing.dotNumber}`],
    ["Boost tier", order.tier], ["Boost amount", order.amountCents / 100],
    ["Payment intent reference", order.paymentIntentId ?? "Pending"],
    ["Stripe receipt", order.receiptUrl ?? "Available after successful payment"],
  ];
  details.forEach(([label, value], index) => {
    const row = sheet.getRow(index + 4);
    row.getCell(1).value = label;
    row.getCell(1).font = { bold: true, color: { argb: navy } };
    row.getCell(2).value = value;
    row.getCell(2).alignment = { wrapText: true, vertical: "middle" };
    row.height = 24;
    if (index % 2 === 0) row.eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "F3F6F7" } }; });
  });
  sheet.getCell("B5").numFmt = "mmm d, yyyy h:mm AM/PM";
  sheet.getCell("B7").numFmt = "mmm d, yyyy h:mm AM/PM";
  sheet.getCell("B11").numFmt = '"$"#,##0.00';
  sheet.getCell("A16").value = "Payment status is verified only by WEUNDY's signed Stripe webhook; this document is an order summary, not a carrier authority or escrow guarantee.";
  sheet.mergeCells("A16:B17");
  sheet.getCell("A16").font = { size: 9, italic: true, color: { argb: "5B6871" } };
  sheet.getCell("A16").alignment = { wrapText: true, vertical: "top" };
  return workbook;
}
