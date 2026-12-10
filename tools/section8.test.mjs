// Section 8 calculator tests — the Integrity section8Standards.test.ts cases
// that apply to this tenant surface (PR #60, a537932), plus BFP wiring.
// Screening / rent-comp cases stay Integrity-only: this site has no such
// surface. Run: node --test tools/section8.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("..", import.meta.url).pathname;
const sandbox = { window: {}, module: { exports: {} }, console };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(readFileSync(root + "src/assets/js/section8-data.js", "utf8"), sandbox);
vm.runInContext(readFileSync(root + "src/assets/js/section8-calculator.js", "utf8"), sandbox);
const D = sandbox.window.S8_DATA;
const m = sandbox.module.exports;
const plain = (o) => JSON.parse(JSON.stringify(o));

test("County prints exactly 55 ZIPs and never infers another", () => {
  assert.equal(Object.keys(D.COUNTY_ZIP_TO_AREA).length, 55);
  assert.equal(m.getCountyPaymentStandard(D, "62001", 3), null);
  assert.equal(m.getCountyPaymentStandard(D, "63304", 3), null);
});
test("spot ZIPs land in their printed areas at printed amounts", () => {
  assert.deepEqual(plain(m.getCountyPaymentStandard(D, "63017", 3)), { amount: 2410, area: 19 });
  assert.equal(m.getCountyPaymentStandard(D, "63017", 4).amount, 2780);
  assert.equal(m.getCountyPaymentStandard(D, "63017", 5).amount, 3197);
  assert.deepEqual(plain(m.getCountyPaymentStandard(D, "63147", 3)), { amount: 1530, area: 4 });
  assert.equal(m.getCountyPaymentStandard(D, "63147", 4).amount, 1760);
  assert.deepEqual(plain(m.getCountyPaymentStandard(D, "63137", 3)), { amount: 1680, area: 7 });
  assert.equal(m.getCountyPaymentStandard(D, "63137", 5).amount, 2231);
  assert.deepEqual(plain(m.getCountyPaymentStandard(D, "63031", 3)), { amount: 2120, area: 17 });
  assert.equal(m.getCountyPaymentStandard(D, "63031", 6).amount, 3172);
});
test("6BR is the printed figure, not a clamp or an estimate", () => {
  assert.equal(m.getCountyPaymentStandard(D, "63017", 6).amount, 3614);
  assert.equal(m.getCountyPaymentStandard(D, "63147", 6).amount, 2288);
  assert.equal(m.getCountyPaymentStandard(D, "63137", 6).amount, 2522);
  assert.equal(m.getCountyPaymentStandard(D, "63017", 9).amount, 4865);
  assert.equal(m.getCountyPaymentStandard(D, "63017", 10), null);
  assert.equal(m.getCountyPaymentStandard(D, "63017", -1), null);
});
test("HUD 5BR/6BR are flagged HUD-method estimates, no clamp", () => {
  assert.deepEqual(plain(m.getHudSafmr(D, "62001", 4)), { amount: 1420, estimated: false });
  assert.deepEqual(plain(m.getHudSafmr(D, "62001", 5)), { amount: 1633, estimated: true });
  assert.equal(m.getHudSafmr(D, "62001", 6).amount, 1846);
  assert.equal(m.getHudSafmr(D, "62001", 7), null);
  assert.equal(m.getHudSafmr(D, "62001", -1), null);
});
test("resolve prefers County, labels the benchmark honestly", () => {
  const county = m.resolveSection8Standard(D, "63137", 3);
  assert.equal(county.amount, 1680); assert.equal(county.source, "county");
  assert.match(county.label, /2027 Payment Standards/);
  const bench = m.resolveSection8Standard(D, "62001", 6);
  assert.equal(bench.amount, 1846); assert.equal(bench.estimated, true);
  assert.match(bench.label, /not a payment standard/);
  assert.equal(m.resolveSection8Standard(D, "62001", 8), null);
});
test("NECAC unchanged, published sizes only", () => {
  assert.equal(m.getNecacPaymentStandard(D, "63304", 3), 2587);
  assert.equal(m.getNecacPaymentStandard(D, "63304", 6), 3876);
  assert.equal(m.getNecacPaymentStandard(D, "63301", 0), 1114);
  assert.equal(m.getNecacPaymentStandard(D, "63304", 7), null);
});
test("date-aware UA: 2026 through Dec 31, 2027 from Jan 1", () => {
  const dec31 = new Date(2026, 11, 31), jan1 = new Date(2027, 0, 1);
  assert.equal(m.getUtilityAllowanceSchedule(D, dec31).year, 2026);
  assert.equal(m.getUtilityAllowanceSchedule(D, dec31).effectiveDate, "01/01/2026");
  assert.equal(m.getUtilityAllowanceSchedule(D, jan1).year, 2027);
  assert.equal(m.getUtilityAllowanceSchedule(D, jan1).effectiveDate, "01/01/2027");
  assert.equal(m.calculateUtilityAllowance(D, 3, m.DEFAULT_UTILITY_SELECTIONS, "singleFamily", dec31), 371);
  assert.equal(m.calculateUtilityAllowance(D, 3, m.DEFAULT_UTILITY_SELECTIONS, "singleFamily", jan1), 399);
  assert.equal(m.getDefaultUtilityAllowances(D, jan1).find((r) => r.bedrooms === 3).amount, 399);
});
test("building type changes the allowance; anomalies as printed", () => {
  const jan1 = new Date(2027, 0, 1), dec31 = new Date(2026, 11, 31);
  const gas = (t) => m.getUtilityAllowanceSchedule(D, jan1, t).rows.heatingNaturalGas[3];
  assert.deepEqual(["singleFamily", "semiDetachedDuplex", "rowhouseTownhouse", "lowRiseHighRise"].map(gas),
    [95, 84, 81, 72]);
  assert.equal(m.getUtilityAllowanceSchedule(D, dec31, "semiDetachedDuplex").rows.range[6], 44);
  assert.deepEqual(plain(m.getUtilityAllowanceSchedule(D, jan1).rows.waterHeatingElectric.slice(4, 7)), [57, 54, 61]);
  assert.equal(m.calculateUtilityAllowance(D, 10, m.DEFAULT_UTILITY_SELECTIONS, "singleFamily", jan1), null);
});
test("math: lower-of HAP, actual share, 40% lease-up cap only", () => {
  const a = m.calculateSection8({ paymentStandard: 2000, utilityAllowance: 300, requestedRentToOwner: 1500, tenantMonthlyIncome: 2000 });
  assert.equal(a.hapPayment, 1200); assert.equal(a.tenantRentPayment, 300);
  assert.equal(a.status, "fits-at-30"); assert.equal(a.hapAtMinimumIncome, null);
  const b = m.calculateSection8({ paymentStandard: 2000, utilityAllowance: 300, requestedRentToOwner: 1720, tenantMonthlyIncome: 2000 });
  assert.equal(b.hapPayment, 1400); assert.equal(b.tenantRentPayment, 320);
  assert.ok(Math.abs(b.actualTenantSharePct - 31) < 1e-9);
  assert.equal(b.status, "fits-above-standard"); assert.equal(b.minimumIncomeNeeded, 200);
  assert.equal(b.hapAtMinimumIncome, 1940);
  const over = m.calculateSection8({ paymentStandard: 2000, utilityAllowance: 300, requestedRentToOwner: 1950, tenantMonthlyIncome: 2000 });
  assert.equal(over.status, "exceeds-lease-up-cap"); assert.equal(over.incomeDifference, -500);
  const high = m.calculateSection8({ paymentStandard: 1530, utilityAllowance: 399, requestedRentToOwner: 1900, tenantMonthlyIncome: 2000 });
  assert.equal(high.incomeFloorEligibilityCaution, true);
});
test("canonical checksum is stamped in the data", () => {
  assert.equal(D.CANONICAL_SHA256,
    "e2ff2101637c1c7a0c8924559acf5210d088f8f528ceefebe952cf28bd5ba36b");
});
