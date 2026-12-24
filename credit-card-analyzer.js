"use strict";

const { createHash } = require("node:crypto");

const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_PDF_PAGES = 100;
const MAX_TRANSACTIONS = 2000;
const MONTHS = new Map([
  ["jan", 1], ["january", 1], ["feb", 2], ["february", 2], ["mar", 3], ["march", 3],
  ["apr", 4], ["april", 4], ["may", 5], ["jun", 6], ["june", 6], ["jul", 7], ["july", 7],
  ["aug", 8], ["august", 8], ["sep", 9], ["september", 9], ["oct", 10], ["october", 10],
  ["nov", 11], ["november", 11], ["dec", 12], ["december", 12],
]);

function requestError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function normalizeMerchantKey(description) {
  return String(description)
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\d+/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase()
    .slice(0, 120);
}

function defaultMerchantName(description) {
  return String(description).replace(/\s+/g, " ").trim().slice(0, 120);
}

function categoryFor(description) {
  const merchant = description.toLowerCase();
  if (/\b(swiggy|zomato|blinkit|instamart|restaurant|cafe|grocery|grocer|bigbasket|zepto|food)\b/.test(merchant)) return "Food & dining";
  if (/\b(uber|ola|rapido|petrol|fuel|parking|metro|irctc)\b/.test(merchant)) return "Transport";
  if (/\b(electricity|water bill|broadband|mobile bill|airtel|jio|vi postpaid|recharge)\b/.test(merchant)) return "Bills & utilities";
  if (/\b(amazon|flipkart|myntra|ajio|meesho|shopping)\b/.test(merchant)) return "Shopping";
  if (/\b(pharmacy|medical|hospital|clinic|apollo|medplus|chemist)\b/.test(merchant)) return "Health";
  if (/\b(movie|cinema|bookmyshow|spotify|netflix|prime video|hotstar)\b/.test(merchant)) return "Entertainment";
  if (/\b(furniture|hardware|home decor|ikea)\b/.test(merchant)) return "Home";
  if (/\b(airlines|airways|hotel|booking\.com|makemytrip|goibibo|agoda|airbnb)\b/.test(merchant)) return "Travel";
  return "Other";
}

function parseDate(token) {
  const numeric = token.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  let day;
  let month;
  let year;
  if (numeric) {
    [, day, month, year] = numeric;
  } else {
    const named = token.match(/^(\d{1,2})[-\s]+([A-Za-z]+)[-\s]+(\d{2,4})$/);
    if (!named) return null;
    day = named[1];
    month = MONTHS.get(named[2].toLowerCase());
    year = named[3];
  }
  day = Number(day);
  month = Number(month);
  year = Number(year);
  if (year < 100) year += year >= 70 ? 1900 : 2000;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function parseTransactionLine(line) {
  const dateMatch = line.match(/^\s*(\d{1,2}(?:[/-]\d{1,2}[/-]\d{2,4}|[-\s]+[A-Za-z]{3,9}[-\s]+\d{2,4}))\s+(.+)$/i);
  if (!dateMatch) return null;
  const transactionDate = parseDate(dateMatch[1].replace(/\s+/g, " ").trim());
  if (!transactionDate) return null;
  const remainder = dateMatch[2].trim();
  const amountMatch = remainder.match(/(?:₹|INR|Rs\.?)?\s*((?:\(?-?\s*)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?\)?)\s*(CR|DR)?\.?\s*$/i);
  if (!amountMatch) return null;
  const description = remainder.slice(0, amountMatch.index).replace(/[\s|•-]+$/g, "").trim();
  if (!description || description.length > 200) return null;
  if (/^(total|sub.?total|opening balance|closing balance|amount due|minimum due|previous balance|credit limit|available limit)\b/i.test(description)) return null;
  const rawAmount = amountMatch[1].replace(/[,\s()]/g, "");
  const unsignedAmount = Math.abs(Number(rawAmount));
  if (!Number.isFinite(unsignedAmount) || unsignedAmount <= 0 || unsignedAmount > 1_000_000_000_000) return null;
  const negative = rawAmount.startsWith("-") || amountMatch[1].includes("(") || amountMatch[2]?.toUpperCase() === "CR";
  const amountMinor = Math.round(unsignedAmount * 100) * (negative ? -1 : 1);
  if (!Number.isSafeInteger(amountMinor)) return null;
  return {
    date: transactionDate,
    description,
    merchantName: defaultMerchantName(description),
    amount: amountMinor / 100,
    category: categoryFor(description),
    merchantKey: normalizeMerchantKey(description),
    confirmed: false,
  };
}

function extractLines(items) {
  const positioned = items
    .filter((item) => typeof item.str === "string" && item.str.trim() && Array.isArray(item.transform))
    .map((item) => ({ text: item.str.trim(), x: Number(item.transform[4]), y: Number(item.transform[5]) }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const item of positioned) {
    let line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= 2.5);
    if (!line) {
      line = { y: item.y, parts: [] };
      lines.push(line);
    }
    line.parts.push(item);
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map((line) => line.parts.sort((a, b) => a.x - b.x).map((part) => part.text).join(" ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function fingerprintTransactions(transactions) {
  return createHash("sha256")
    .update(JSON.stringify(transactions.map(({ date, description, amount }) => [date, description, amount])))
    .digest("hex");
}

async function analyzeHdfcPdf(bytes, password) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 8 || bytes.length > MAX_PDF_BYTES) {
    throw requestError("Choose a PDF no larger than 10 MB.");
  }
  if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw requestError("The selected file is not a valid PDF.");
  }

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let loadingTask;
  try {
    loadingTask = pdfjs.getDocument({
      data: new Uint8Array(bytes),
      password: password || undefined,
      isEvalSupported: false,
      useSystemFonts: false,
      verbosity: 0,
    });
    const pdf = await loadingTask.promise;
    if (pdf.numPages > MAX_PDF_PAGES) throw requestError("Statements with more than 100 pages are not supported.");
    const lines = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      lines.push(...extractLines(content.items));
      page.cleanup();
    }
    const transactions = lines.map(parseTransactionLine).filter(Boolean);
    if (!transactions.length) {
      throw requestError("No transaction rows could be read. This HDFC PDF may use a different layout or contain scanned images; scanned PDFs are not supported yet.", 422);
    }
    if (transactions.length > MAX_TRANSACTIONS) {
      throw requestError("This statement contains too many transaction rows to review at once.", 422);
    }
    return { transactions, fingerprint: fingerprintTransactions(transactions) };
  } catch (error) {
    if (error.statusCode) throw error;
    if (error.name === "PasswordException") {
      if (error.code === 1 && !password) throw requestError("Enter the password for this statement PDF.");
      throw requestError("The statement PDF password is incorrect.");
    }
    if (["InvalidPDFException", "MissingPDFException", "FormatError", "XRefParseException"].includes(error.name)) {
      throw requestError("The selected PDF could not be read. Check the file and try again.");
    }
    throw error;
  } finally {
    if (loadingTask) await loadingTask.destroy();
  }
}

module.exports = {
  MAX_PDF_BYTES,
  analyzeHdfcPdf,
  categoryFor,
  fingerprintTransactions,
  normalizeMerchantKey,
  parseTransactionLine,
};
