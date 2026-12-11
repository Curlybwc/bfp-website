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
    "e3acb15b1fe29f42e8c0edf37c37cc3c61e248ab6954f700dd12cf8d662e3644");
});
test("presentation: three plain answers, max rent visible, math folded shut", () => {
  const sched = m.getUtilityAllowanceSchedule(D, new Date(2026, 11, 10), "singleFamily");
  const ctx = (o) => ({ authority: "county", zip: "63074", beds: 3, estimated: false,
    uaSchedule: sched, hasIncome: true, rentEntered: o.rent,
    psLabel: "Payment standard (test)", ...o,
    c: m.calculateSection8({ paymentStandard: o.ps, utilityAllowance: o.ua,
      requestedRentToOwner: o.rent, tenantMonthlyIncome: o.income }) });
  // Jen's inside-the-standard case: PS 2000, rent 1500, income 2000.
  const a300 = m.renderSection8Results(ctx({ ps: 2000, ua: 300, rent: 1500, income: 2000 }));
  const a200 = m.renderSection8Results(ctx({ ps: 2000, ua: 200, rent: 1500, income: 2000 }));
  assert.match(a300, /\$300<span class="s8-per"> a month in rent/);
  assert.match(a200, /\$400<span class="s8-per"> a month in rent/);
  assert.match(a300, /Most rent this voucher can usually cover here[\s\S]*?\$1,700/);
  assert.match(a200, /Most at your income when you first move in[\s\S]*?\$2,000/);
  // Ramona capped: payment pinned, share and max rent move, one capped line.
  const ram = (ua) => m.renderSection8Results(ctx({ authority: "necac", zip: "63304",
    uaSchedule: m.getNecacUtilityAllowanceSchedule(D, "singleFamily"),
    ps: 2587, ua, rent: 2500, income: 2000,
    psLabel: "Payment standard (NECAC, St. Charles County)" }));
  assert.match(ram(371), /\$513<span class="s8-per"> a month in rent/);
  assert.match(ram(260), /\$513<span class="s8-per"> a month in rent/);
  assert.match(ram(371), /already paying its most[\s\S]*?\$884/);
  assert.match(ram(260), /already paying its most[\s\S]*?\$773/);
  assert.match(ram(371), /NECAC's own October 2025 schedule/);
  assert.doesNotMatch(ram(371), /<strong>Sources\.<\/strong>|Where the numbers come from/);
  assert.doesNotMatch(ram(371), /borrow/i);
  // Fold closed by default; jargon only inside it.
  for (const html of [a300, ram(371)]) {
    assert.match(html, /<details class="s8-math"><summary>Show the math<\/summary>/);
    assert.doesNotMatch(html, /<details[^>]*\bopen\b/);
    const big = html.slice(html.indexOf("s8-answers"), html.indexOf("s8-maxrent"));
    assert.doesNotMatch(big, /HAP|TTP|SAFMR|gross rent|payment standard/i);
    assert.match(html.slice(html.indexOf("s8-math")), /Gross rent/);
  }
  // Benchmark stays honest up top; no income still shows the usual max rent.
  const hud = m.renderSection8Results(ctx({ authority: "hudSafmr", ps: 2000, ua: 300,
    rent: 1500, income: 2000, psLabel: "HUD FY2027 SAFMR benchmark (not a payment standard)" }));
  assert.match(hud, /HUD benchmark only[\s\S]*?not a payment standard/);
  const noInc = m.renderSection8Results({ ...ctx({ ps: 2587, ua: 371, rent: 2500, income: 0 }),
    hasIncome: false });
  assert.match(noInc, /Most rent this voucher can usually cover here[\s\S]*?\$2,216/);
  assert.match(noInc, /Add your monthly income above/);
  assert.doesNotMatch(noInc, /s8-answers|s8-rent-prompt/);
  // Rent required (Jen 2026-12-10): blank rent never becomes the maximum
  // rent. No big answers, no rent split in the fold, plain prompt instead;
  // the most-rent lines still show because they need no rent.
  const noRent = m.renderSection8Results(ctx({ ps: 1530, ua: 111, rent: 0, income: 2000 }));
  assert.match(noRent, /Enter the monthly rent above and we'll figure your part\./);
  assert.match(noRent, /Most rent this voucher can usually cover here[\s\S]*?\$1,419/);
  assert.match(noRent, /Most at your income when you first move in[\s\S]*?\$1,619/);
  assert.doesNotMatch(noRent, /s8-answers|You pay|Does this rent work|Gross rent|Your rent payment|renting at/);
  const noRentNoInc = m.renderSection8Results({ ...ctx({ ps: 1530, ua: 111, rent: 0, income: 0 }),
    hasIncome: false });
  assert.match(noRentNoInc, /Enter the monthly rent above/);
  assert.doesNotMatch(noRentNoInc, /s8-answers|split the rent/);
});

test("share links: readable params round-trip, mangled fields drop", () => {
  const ramona = { authority: "necac", zip: "63304", propertyBeds: "3",
    voucherBeds: "3", buildingType: "singleFamily", rent: "2500", income: "2000",
    heating: "naturalGas", cooking: "electric", waterHeating: "naturalGas",
    water: "county", otherElectric: true, sewer: true, trash: true,
    range: false, refrigerator: false };
  const q = m.encodeSection8Params(ramona);
  assert.equal(q, "authority=necac&zip=63304&rent=2500&income=2000&heat=gas" +
    "&cooking=electric&hotwater=gas&water=county&electric=1&sewer=1&trash=1");
  // Defaults omitted on the way out, restored by the form on the way in.
  assert.deepEqual(plain(m.decodeSection8Params("?" + q)),
    { authority: "necac", zip: "63304", rent: "2500", income: "2000",
      heating: "naturalGas", cooking: "electric", waterHeating: "naturalGas",
      water: "county", otherElectric: true, sewer: true, trash: true });
  // Every non-default field survives, including kind, sizes, stove/fridge.
  const full = { authority: "hudSafmr", zip: "63118", propertyBeds: "2",
    voucherBeds: "4", buildingType: "semiDetachedDuplex", rent: "1500.50",
    income: "0", heating: "electric", cooking: "naturalGas",
    waterHeating: "electric", water: "city", otherElectric: true, sewer: true,
    trash: true, range: true, refrigerator: true };
  assert.deepEqual(plain(m.decodeSection8Params(m.encodeSection8Params(full))), full);
  // Mangled or invented values are dropped, never repaired; no rent stays no rent.
  assert.deepEqual(plain(m.decodeSection8Params(
    "?zip=6330X&rent=-5&income=abc&home=12&heat=coal&authority=nowhere&sewer=maybe&trash=1")),
    { trash: true });
  assert.deepEqual(plain(m.decodeSection8Params("?zip=63304&rent=0")),
    { zip: "63304" });
  // Legacy listing shape still works; explicit sizes win over beds.
  assert.deepEqual(plain(m.decodeSection8Params("?zip=63074&beds=2&rent=1500")),
    { zip: "63074", rent: "1500", propertyBeds: "2", voucherBeds: "2" });
  assert.equal(m.decodeSection8Params("?beds=2&voucher=4").voucherBeds, "4");
});

test("NECAC totals rows reconcile in all 26 printed cells", () => {
  let cells = 0;
  for (const [type, sched] of Object.entries(D.NECAC_UTILITY_ALLOWANCE_SCHEDULES)) {
    const r = sched.rows;
    for (let i = 0; i < r.airConditioning.length; i++) {
      cells++;
      // "All Electric" excludes range and refrigerator, as printed.
      assert.equal(r.airConditioning[i] + r.cookingElectric[i] + r.heatingElectric[i] +
        r.otherElectric[i] + r.waterHeatingElectric[i], r.allElectric[i], type + " " + i);
      assert.equal(r.allElectric[i] + r.water[i] + r.sewer[i] + r.trash[i],
        r.allElectricWithSewerTrashWater[i], type + " " + i);
    }
  }
  assert.equal(cells, 26);
  // One all-electric calculator setup lands on the printed total.
  assert.equal(m.calculateNecacUtilityAllowance(D, 3,
    { heating: "electric", cooking: "electric", waterHeating: "electric",
      water: "tenant", airConditioning: true, otherElectric: true,
      sewer: true, trash: true, range: false, refrigerator: false },
    "singleFamily"), 342);
});
test("NECAC gap rule: no printed row, no figure, no clamp", () => {
  const sel = m.DEFAULT_UTILITY_SELECTIONS;
  for (const t of Object.keys(m.NECAC_BUILDING_TYPE_LABELS)) {
    assert.equal(m.calculateNecacUtilityAllowance(D, 6, sel, t), null, t);
  }
  for (const t of ["manufacturedHome", "semiDetachedDuplex", "lowriseApartment",
                   "largerApartments"]) {
    assert.equal(m.calculateNecacUtilityAllowance(D, 5, sel, t), null, t);
    assert.equal(m.necacMaxPrintedBedrooms(D, t), 4);
  }
  assert.equal(m.necacMaxPrintedBedrooms(D, "singleFamily"), 5);
  assert.ok(m.calculateNecacUtilityAllowance(D, 5, sel, "singleFamily") > 0);
  assert.match(m.necacGapSentence(D, 6, "singleFamily"),
    /does not print a 6-bedroom.*stops at 5.*Ask NECAC/s);
  // NECAC-only fuels price off NECAC rows; County Housing has no such row.
  const propane = { ...sel, heating: "propane", cooking: "propane",
    waterHeating: "propane", water: "tenant" };
  assert.equal(m.calculateNecacUtilityAllowance(D, 3, propane, "singleFamily"),
    55 + 7 + 21 + 71 + 61 + 92 + 19);
  assert.equal(m.calculateUtilityAllowance(D, 3, propane, "singleFamily",
    new Date(2026, 11, 10)), null);
  assert.equal(m.calculateNecacUtilityAllowance(D, 3,
    { ...sel, heating: "heatPump" }, "singleFamily"), 314 - 43 + 24);
  assert.equal(m.calculateNecacUtilityAllowance(D, 3,
    { ...sel, heating: "wood" }, "singleFamily"), 314 - 43 + 41);
  // One water row: old city/county links read the same printed figure.
  for (const w of ["tenant", "city", "county"]) {
    assert.equal(m.calculateNecacUtilityAllowance(D, 3, { ...sel, water: w },
      "singleFamily"), 314);
  }
});
test("NECAC receipt: default selections, then the verified Ramona house", () => {
  // Parity item 20, DEFAULT selections (not any real house): UA $314.
  assert.equal(m.calculateNecacUtilityAllowance(D, 3, m.DEFAULT_UTILITY_SELECTIONS,
    "singleFamily"), 314);
  assert.equal(m.calculateNecacUtilityAllowance(D, 3,
    { ...m.DEFAULT_UTILITY_SELECTIONS, airConditioning: true }, "singleFamily"), 327);
  const c = m.calculateSection8({ paymentStandard: 2587, utilityAllowance: 314,
    requestedRentToOwner: 2500, tenantMonthlyIncome: 4000 });
  assert.equal(c.grossRent, 2814); assert.equal(c.hapPayment, 1387);
  assert.equal(c.tenantRentPayment, 1113); assert.equal(c.actualTenantShare, 1427);
  assert.equal(c.status, "fits-above-standard");
  assert.equal(c.baseRentToOwner, 2273); assert.equal(c.maxRentToOwnerAt40, 2673);
  // 1428 Ramona as verified 2026-12-10: gas heat/cooking/hot water, central
  // air on tenant electric, tenant water, sewer and trash included in the
  // rent, stove and refrigerator provided. 43+6+16+71+61+13 = $210.
  assert.equal(m.calculateNecacUtilityAllowance(D, 3,
    { heating: "naturalGas", cooking: "naturalGas", waterHeating: "naturalGas",
      water: "tenant", airConditioning: true, otherElectric: true,
      sewer: false, trash: false, range: false, refrigerator: false },
    "singleFamily"), 210);
});
test("share links: NECAC kind, fuels, AC, one water row; old links live", () => {
  const necac = { authority: "necac", zip: "63304", propertyBeds: "3",
    voucherBeds: "3", buildingType: "manufacturedHome", rent: "1800",
    income: "2000", heating: "heatPump", cooking: "propane",
    waterHeating: "propane", water: "tenant", otherElectric: true,
    sewer: false, trash: false, range: false, refrigerator: false,
    airConditioning: true };
  const q = m.encodeSection8Params(necac);
  assert.match(q, /kind=manufactured/); assert.match(q, /heat=heatpump/);
  assert.match(q, /cooking=propane/); assert.match(q, /water=tenant/);
  assert.match(q, /(^|&)ac=1/);
  const back = m.decodeSection8Params(q);
  assert.equal(back.buildingType, "manufacturedHome");
  assert.equal(back.heating, "heatPump"); assert.equal(back.airConditioning, true);
  for (const [kind, type] of [["lowrise", "lowriseApartment"],
                              ["larger", "largerApartments"]]) {
    assert.equal(m.decodeSection8Params("?kind=" + kind).buildingType, type);
  }
  assert.equal(m.decodeSection8Params("?heat=wood").heating, "wood");
  // The old Ramona listing link, water=county and all, still decodes whole;
  // the page maps it to NECAC's one water row.
  assert.deepEqual(plain(m.decodeSection8Params(
    "?authority=necac&zip=63304&home=3&voucher=3&rent=2500&heat=gas&cooking=gas" +
    "&hotwater=gas&water=county&electric=1")),
    { authority: "necac", zip: "63304", propertyBeds: "3", voucherBeds: "3",
      rent: "2500", heating: "naturalGas", cooking: "naturalGas",
      waterHeating: "naturalGas", water: "county", otherElectric: true });
});
test("footnotes follow the dropdown: labels, one per line, Open after (Jen 2026-12-10)", () => {
  const countySched = m.getUtilityAllowanceSchedule(D, new Date(2026, 11, 10), "semiDetachedDuplex");
  const necac = m.s8SourcesHtml({ authority: "necac", zip: "63304",
    uaSchedule: m.getNecacUtilityAllowanceSchedule(D, "singleFamily") });
  // Jen's exact example, verbatim labels, no explanation.
  assert.match(necac, /<h2>Sources<\/h2>/);
  assert.match(necac, /NECAC St\. Charles County/);
  assert.match(necac, /St\. Charles County PHA Payment Standards effective July 1, 2026/);
  assert.match(necac, /NECAC St\. Charles County Utility Allowances October 2025/);
  assert.match(necac, /NECAC Section 8 Briefing Packet/);
  assert.equal((necac.match(/<li>/g) || []).length, 3);
  assert.equal((necac.match(/>Open<\/button>/g) || []).length, 3);
  assert.doesNotMatch(necac, /countyhousing|SLHA|Where these numbers/);
  const county = m.s8SourcesHtml({ authority: "county", zip: "63031", uaSchedule: countySched });
  assert.match(county, /County Housing 2027 Payment Standards/);
  assert.match(county, /County Housing Utility Allowance — Semi-Detached \/ Duplex, effective January 1, 2026/);
  assert.match(county, /county-housing-utility-allowance-2026-semi\.pdf/);
  assert.equal((county.match(/<li>/g) || []).length, 2);
  assert.doesNotMatch(county, /necac|SLHA/i);
  const hud = m.s8SourcesHtml({ authority: "hudSafmr", zip: "63118", uaSchedule: countySched });
  assert.match(hud, /Benchmark only — not a payment standard\./);
  assert.match(hud, /HUD FY2027 Small Area Fair Market Rents/);
  assert.doesNotMatch(hud, /necac/i);
  // Paper: same labels, clean address under each, NO links and NO buttons
  // (a browser add-on printed its own Open buttons into Jen's sheet).
  const paper = m.s8SourcesHtml({ authority: "necac", zip: "63304",
    uaSchedule: m.getNecacUtilityAllowanceSchedule(D, "singleFamily") }, true);
  assert.doesNotMatch(paper, /<a |<button|href=/);
  assert.match(paper, /bahrfamilyproperties\.com\/assets\/docs\/necac-st-charles-payment-standards-2026\.pdf/);
  assert.doesNotMatch(m.s8SourcesHtml({ authority: "hudSafmr", zip: "",
    uaSchedule: countySched }), /undefined/);
});

test("SLHA: date-aware standards, printed sizes and ZIPs only", () => {
  const dec31 = new Date(2026, 11, 31), jan1 = new Date(2027, 0, 1);
  assert.equal(Object.keys(D.SLHA_PAYMENT_STANDARDS_BY_ZIP[2026]).length, 57);
  assert.equal(Object.keys(D.SLHA_PAYMENT_STANDARDS_BY_ZIP[2027]).length, 76);
  assert.equal(D.SLHA_SHA256,
    "52127420cb56d29a6f216ac0e8470684d243ab34d7aa93da838e13c112b86738");
  // The boundary flips the figure, not just the label.
  assert.deepEqual(plain(m.getSlhaPaymentStandard(D, "63118", 3, dec31)),
    { amount: 1490, year: 2026, estimated: false });
  assert.deepEqual(plain(m.getSlhaPaymentStandard(D, "63118", 3, jan1)),
    { amount: 1690, year: 2027, estimated: false });
  // 2027 prints Efficiency-4BR only: 5BR+ is null, never a clamp/estimate.
  assert.equal(m.getSlhaPaymentStandard(D, "63118", 4, jan1).amount, 1950);
  for (const b of [5, 6, 9]) assert.equal(m.getSlhaPaymentStandard(D, "63118", b, jan1), null);
  assert.equal(m.getSlhaPaymentStandard(D, "63118", 9, dec31).amount, 3480);
  // 19 ZIPs print in 2027 with no 2026 figure (63005 is one); never back-filled.
  const gap = Object.keys(D.SLHA_PAYMENT_STANDARDS_BY_ZIP[2027])
    .filter((z) => !D.SLHA_PAYMENT_STANDARDS_BY_ZIP[2026][z]);
  assert.equal(gap.length, 19); assert.ok(gap.includes("63005"));
  assert.equal(m.getSlhaPaymentStandard(D, "63005", 3, dec31), null);
  assert.ok(m.getSlhaPaymentStandard(D, "63005", 3, jan1).amount > 0);
  // 63017 5/6BR 2026 as printed (the misprint), and unprinted ZIPs stay null.
  assert.equal(m.getSlhaPaymentStandard(D, "63017", 5, dec31).amount, 2806);
  assert.equal(m.getSlhaPaymentStandard(D, "63017", 6, dec31).amount, 3227);
  assert.equal(m.getSlhaPaymentStandard(D, "63304", 3, dec31), null);
});
test("SLHA utility credit: hand case, trash rows, printed table only", () => {
  const dec31 = new Date(2026, 11, 31), jan1 = new Date(2027, 0, 1);
  // Named case, 3BR single-family, Dec 2026, by hand off the printed sheet:
  // gas heat 67 + gas cooking 8 + gas hot water 18 + city water 46 + other
  // electric 53 + AC 33 + sewer 93 + city trash 14 = 332.
  const sel = { heating: "naturalGas", cooking: "naturalGas",
    waterHeating: "naturalGas", water: "city", otherElectric: true,
    airConditioning: true, sewer: true, trash: true, trashArea: "city",
    range: false, refrigerator: false };
  assert.equal(m.calculateSlhaUtilityAllowance(D, 3, sel, "singleFamily", dec31), 332);
  // County trash is its own printed row: $20, six dollars more.
  assert.equal(m.calculateSlhaUtilityAllowance(D, 3,
    { ...sel, trashArea: "county" }, "singleFamily", dec31), 338);
  // Bare trash with no city/county has no one figure; included trash is $0 of it.
  assert.equal(m.calculateSlhaUtilityAllowance(D, 3,
    { ...sel, trashArea: undefined }, "singleFamily", dec31), null);
  assert.equal(m.calculateSlhaUtilityAllowance(D, 3,
    { ...sel, trash: false }, "singleFamily", dec31), 318);
  // Jan 1 flips the UA too: 79+10+23+66+56+34+108+14 = 390.
  assert.equal(m.calculateSlhaUtilityAllowance(D, 3, sel, "singleFamily", jan1), 390);
  assert.equal(m.getSlhaUtilityAllowanceSchedule(D, dec31, "singleFamily").year, 2026);
  assert.equal(m.getSlhaUtilityAllowanceSchedule(D, jan1, "singleFamily").year, 2027);
  // 0-8BR printed, 9BR null; NECAC fuels have no SLHA row; three types only.
  assert.ok(m.calculateSlhaUtilityAllowance(D, 8, sel, "singleFamily", dec31) > 0);
  assert.equal(m.calculateSlhaUtilityAllowance(D, 9, sel, "singleFamily", dec31), null);
  assert.equal(m.calculateSlhaUtilityAllowance(D, 3,
    { ...sel, heating: "propane" }, "singleFamily", dec31), null);
  for (const y of [2026, 2027]) {
    assert.deepEqual(Object.keys(D.SLHA_UTILITY_ALLOWANCE_SCHEDULES[y]).sort(),
      ["lowRiseHighRise", "semiDetachedDuplex", "singleFamily"]);
  }
  assert.match(m.slhaGapSentence(9, 2026), /does not print a 9-bedroom.*stops at 8/s);
  // Named case whole: PS 1490, UA 332, rent 1500, income 2000, by hand.
  const c = m.calculateSection8({ paymentStandard: 1490, utilityAllowance: 332,
    requestedRentToOwner: 1500, tenantMonthlyIncome: 2000 });
  assert.equal(c.grossRent, 1832); assert.equal(c.ttpAt30, 600);
  assert.equal(c.hapPayment, 890); assert.equal(c.tenantRentPayment, 610);
  assert.equal(c.actualTenantShare, 942);
  assert.ok(Math.abs(c.actualTenantSharePct - 47.1) < 1e-9);
  assert.equal(c.status, "exceeds-lease-up-cap");
  assert.equal(c.baseRentToOwner, 1158); assert.equal(c.maxRentToOwnerAt40, 1358);
  assert.equal(c.minimumIncomeNeeded, 3420);
});
test("SLHA sources follow the year; share links round-trip trash and AC", () => {
  const s26 = m.s8SourcesHtml({ authority: "slha", zip: "63118",
    uaSchedule: m.getSlhaUtilityAllowanceSchedule(D, new Date(2026, 11, 10), "singleFamily") });
  assert.match(s26, /SLHA — St\. Louis Housing Authority/);
  assert.match(s26, /SLHA Payment Standards 2026 \(Resolution 3057\)/);
  assert.match(s26, /SLHA Utility Allowance Schedules 2026/);
  assert.match(s26, /SLHA Board Packet, October 23, 2025/);
  assert.equal((s26.match(/<li>/g) || []).length, 3);
  assert.doesNotMatch(s26, /necac|County Housing|2027/i);
  const s27 = m.s8SourcesHtml({ authority: "slha", zip: "63118",
    uaSchedule: m.getSlhaUtilityAllowanceSchedule(D, new Date(2027, 0, 1), "singleFamily") });
  assert.match(s27, /SLHA Payment Standards 2027 \(Resolution 3080\)/);
  assert.match(s27, /SLHA Utility Allowances 2027 \(Resolution 3081\)/);
  assert.match(s27, /SLHA Board Packet, September 24, 2026/);
  const paper = m.s8SourcesHtml({ authority: "slha", zip: "63118",
    uaSchedule: m.getSlhaUtilityAllowanceSchedule(D, new Date(2026, 11, 10), "singleFamily") }, true);
  assert.doesNotMatch(paper, /<a |<button|href=/);
  assert.match(paper, /bahrfamilyproperties\.com\/assets\/docs\/slha-2026-payment-standards\.pdf/);
  // trash=county and ac=1 survive; other authorities keep trash=1.
  const st = { authority: "slha", zip: "63118", propertyBeds: "3", voucherBeds: "3",
    buildingType: "semiDetachedDuplex", rent: "1500", income: "2000",
    heating: "naturalGas", cooking: "naturalGas", waterHeating: "naturalGas",
    water: "city", otherElectric: true, sewer: true, trash: true,
    trashArea: "county", range: false, refrigerator: false, airConditioning: true };
  const q = m.encodeSection8Params(st);
  assert.match(q, /authority=slha/); assert.match(q, /trash=county/);
  assert.match(q, /kind=duplex/); assert.match(q, /(^|&)ac=1/);
  const back = m.decodeSection8Params(q);
  assert.equal(back.authority, "slha"); assert.equal(back.trash, true);
  assert.equal(back.trashArea, "county"); assert.equal(back.airConditioning, true);
  assert.equal(back.buildingType, "semiDetachedDuplex");
  assert.match(m.encodeSection8Params({ ...st, trashArea: "city" }), /trash=city/);
  assert.match(m.encodeSection8Params({ ...st, authority: "county" }), /trash=1/);
  assert.deepEqual(plain(m.decodeSection8Params("?trash=sideways")), {});
});
