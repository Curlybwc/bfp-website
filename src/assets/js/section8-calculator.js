// Section 8 rent calculator — tenant-facing twin of the Integrity Realty
// STL portal calculator. Standards helpers and math are ported line for line
// from the Integrity fix merged 2026-12-10 (PR #60, a537932):
// src/data/section8Standards.ts + src/lib/section8Math.ts. Tables come from
// section8-data.js, generated from the shared section8-canonical.json.
// Four distinct sources, never blended or relabeled:
//   1. County Housing 2027 Payment Standards — the authority's adopted
//      schedule, 20 printed areas, only the 55 ZIPs it prints. No effective
//      date is printed, so none is asserted anywhere on this page.
//   2. NECAC / St. Charles County PHA adopted standards (9 ZIPs).
//   3. HUD FY2027 SAFMR benchmark — raw HUD Small Area FMRs for 268 ZIPs.
//      This is NOT any named authority's payment standard, and the page
//      says so wherever the figure appears. HUD publishes Efficiency-4BR;
//      5BR/6BR are HUD-method estimates and are always labeled estimated.
//   4. SLHA (St. Louis city), date-aware: 2026 Resolution 3057 (57 ZIPs,
//      Efficiency-9BR, 100% column) through Dec 31, 2026; 2027 Resolution
//      3080 (76 ZIPs, Efficiency-4BR only) from Jan 1, 2027, with SLHA's
//      own utility schedules both years. From slha-data-2026-12-10.json,
//      not yet in the canonical; parity in section8-slha-parity-addendum.md.
// Labels and result order are reframed for a tenant: your payment first.
// Investor-only inputs (address, rent comps) are dropped; no calculation is
// dropped and no new cap or rule is added.
// Client-side only: nothing typed here is stored or sent anywhere.
(function () {
  "use strict";
  var DATA = (typeof window !== "undefined" && window.S8_DATA) || null;

  var BUILDING_TYPE_LABELS = {
    singleFamily: "Single Family Detached",
    semiDetachedDuplex: "Semi-Detached / Duplex",
    rowhouseTownhouse: "Rowhouse / Townhouse",
    lowRiseHighRise: "Low-Rise / High-Rise"
  };
  // NECAC prints five building types of its own — not a remap of County
  // Housing's four. Rowhouse/townhouse is not a NECAC type.
  var NECAC_BUILDING_TYPE_LABELS = {
    singleFamily: "Single Family House",
    manufacturedHome: "Manufactured Home",
    semiDetachedDuplex: "Semi-detached (Duplex)",
    lowriseApartment: "Lowrise Apartment",
    largerApartments: "Larger Apartments"
  };
  var NECAC_UA_PAGE_URL = "https://bahrfamilyproperties.com/assets/docs/" +
    "necac-st-charles-utility-allowances-oct-2025.pdf";
  var NECAC_PACKET_URL = "https://www.necac.org/images/pdfs/housing/" +
    "necac-section-8-briefing-packet.pdf";

  function validBeds(beds, max) {
    return Number.isInteger(beds) && beds >= 0 && beds <= max;
  }

  // County Housing 2027 Payment Standards, Efficiency-9BR as printed.
  // Null for any ZIP the schedule does not print — never inferred — and for
  // bedroom counts outside the printed table. No clamping.
  function getCountyPaymentStandard(data, zip, bedrooms) {
    var area = data.COUNTY_ZIP_TO_AREA[zip];
    if (area === undefined || !validBeds(bedrooms, 9)) return null;
    var row = data.COUNTY_2027_AREAS[area];
    var amount = row ? row[bedrooms] : undefined;
    return amount === undefined ? null : { amount: amount, area: area };
  }

  // HUD FY2027 SAFMR benchmark. 0-4BR published; 5BR is the existing literal
  // (4BR x 1.15 as previously stored — kept as-is, no $1 rounding shifts);
  // 6BR is floor(4BR x 1.30). 5BR and 6BR are estimates. Outside 0-6BR
  // there is no figure: null, never a silently substituted 5BR amount.
  function getHudSafmr(data, zip, bedrooms) {
    var arr = data.HUD_SAFMR_BY_ZIP[zip];
    if (!arr || !validBeds(bedrooms, 6)) return null;
    if (bedrooms <= 4) return { amount: arr[bedrooms], estimated: false };
    if (bedrooms === 5) return { amount: arr[5], estimated: true };
    return { amount: Math.floor(arr[4] * 1.3), estimated: true };
  }

  function getNecacPaymentStandard(data, zip, bedrooms) {
    var arr = data.NECAC_PAYMENT_STANDARDS_BY_ZIP[zip];
    if (!arr || !validBeds(bedrooms, 6)) return null;
    return arr[bedrooms] != null ? arr[bedrooms] : null;
  }

  // The one source rule for a single Section 8 figure: the County Housing
  // 2027 payment standard when the ZIP is on its printed schedule, otherwise
  // the clearly labeled HUD FY2027 SAFMR benchmark.
  function resolveSection8Standard(data, zip, bedrooms) {
    var county = getCountyPaymentStandard(data, zip, bedrooms);
    if (county) {
      return { amount: county.amount, source: "county", area: county.area,
        estimated: false,
        label: "County Housing 2027 Payment Standards — Area " + county.area };
    }
    var safmr = getHudSafmr(data, zip, bedrooms);
    if (safmr) {
      return { amount: safmr.amount, source: "hudSafmr", estimated: safmr.estimated,
        label: safmr.estimated
          ? "HUD FY2027 SAFMR benchmark (HUD-method estimate, not a payment standard)"
          : "HUD FY2027 SAFMR benchmark (not a payment standard)" };
    }
    return null;
  }

  // Date-aware HASLC utility allowance: the 2026 schedule through 2026-12-31,
  // the 2027 schedule from 2027-01-01 (both effective dates are printed on
  // the HUD-52667 forms). Local calendar date.
  function getUtilityAllowanceSchedule(data, date, buildingType) {
    date = date || new Date();
    buildingType = buildingType || "singleFamily";
    var year = date.getFullYear() >= 2027 ? 2027 : 2026;
    var d = data.UTILITY_ALLOWANCE_SCHEDULES[year][buildingType];
    return { year: year, buildingType: buildingType,
      effectiveDate: d.effectiveDate, unitTypeAsPrinted: d.unitTypeAsPrinted,
      sourceUrl: d.sourceUrl, rows: d.rows,
      label: "HASLC " + year + " utility allowance, effective " + d.effectiveDate +
        " — " + BUILDING_TYPE_LABELS[buildingType] };
  }

  // Sum only the tenant-paid items off the active schedule. Null outside the
  // printed Efficiency-9BR table — no clamping to a neighboring size.
  function calculateUtilityAllowance(data, bedrooms, selections, buildingType, date) {
    if (!validBeds(bedrooms, 9)) return null;
    // A NECAC-only fuel (propane, heat pump, wood) or NECAC's single water
    // row has no County Housing row: null, because no row is never $0.
    var fuels = [selections.heating, selections.cooking, selections.waterHeating];
    for (var f = 0; f < fuels.length; f++) {
      if (["owner", "naturalGas", "electric", undefined].indexOf(fuels[f]) < 0) return null;
    }
    if (["owner", "city", "county", undefined].indexOf(selections.water) < 0) return null;
    var rows = getUtilityAllowanceSchedule(data, date, buildingType).rows;
    var i = bedrooms, total = 0;
    if (selections.heating === "naturalGas") total += rows.heatingNaturalGas[i];
    if (selections.heating === "electric") total += rows.heatingElectric[i];
    if (selections.cooking === "naturalGas") total += rows.cookingNaturalGas[i];
    if (selections.cooking === "electric") total += rows.cookingElectric[i];
    if (selections.waterHeating === "naturalGas") total += rows.waterHeatingNaturalGas[i];
    if (selections.waterHeating === "electric") total += rows.waterHeatingElectric[i];
    if (selections.water === "city") total += rows.waterCity[i];
    if (selections.water === "county") total += rows.waterCounty[i];
    if (selections.otherElectric) total += rows.otherElectric[i];
    if (selections.sewer) total += rows.sewer[i];
    if (selections.trash) total += rows.trash[i];
    if (selections.range) total += rows.range[i];
    if (selections.refrigerator) total += rows.refrigerator[i];
    return total;
  }

  // --- NECAC's own utility allowances -------------------------------------
  // "ST CHARLES COUNTY HAP OCT 2025", NECAC Section 8 briefing packet
  // page 98. Five printed types: single family 0-5BR, manufactured /
  // duplex / lowrise / larger apartments 0-4BR. The Lincoln County table
  // in the same packet (p.96) is a different county and is never used.
  function necacMaxPrintedBedrooms(data, buildingType) {
    var d = data.NECAC_UTILITY_ALLOWANCE_SCHEDULES[buildingType];
    return d ? d.rows.airConditioning.length - 1 : null;
  }
  function getNecacUtilityAllowanceSchedule(data, buildingType) {
    if (!data.NECAC_UTILITY_ALLOWANCE_SCHEDULES[buildingType]) buildingType = "singleFamily";
    var d = data.NECAC_UTILITY_ALLOWANCE_SCHEDULES[buildingType];
    return { isNecac: true, buildingType: buildingType, rows: d.rows,
      effectiveDate: "OCT 2025", unitTypeAsPrinted: d.unitTypeAsPrinted,
      printedBedrooms: d.printedBedrooms, sourceUrl: NECAC_UA_PAGE_URL,
      label: "NECAC St. Charles County utility allowance (Oct 2025) — " +
        NECAC_BUILDING_TYPE_LABELS[buildingType] };
  }
  // Tenant-paid items only, off NECAC's printed rows. Null outside the
  // printed table (6BR anything; 5BR duplex/apartment/manufactured) and
  // for a fuel NECAC does not print for that use — never a silent clamp to
  // a smaller size, never a borrowed figure, never $0 for a missing row.
  // City and county water both read NECAC's one water row, so old links
  // carrying water=county keep working.
  function calculateNecacUtilityAllowance(data, bedrooms, selections, buildingType) {
    var max = necacMaxPrintedBedrooms(data, buildingType || "singleFamily");
    if (max === null || !validBeds(bedrooms, max)) return null;
    var rows = getNecacUtilityAllowanceSchedule(data, buildingType).rows;
    var i = bedrooms, total = 0, bad = false;
    function add(map, value) {
      if (value === "owner" || value === undefined) return;
      if (!map[value]) { bad = true; return; }
      total += rows[map[value]][i];
    }
    add({ naturalGas: "heatingNaturalGas", electric: "heatingElectric",
      propane: "heatingPropane", heatPump: "heatingHeatPump",
      wood: "heatingWood" }, selections.heating);
    add({ naturalGas: "cookingNaturalGas", electric: "cookingElectric",
      propane: "cookingPropane" }, selections.cooking);
    add({ naturalGas: "waterHeatingNaturalGas", electric: "waterHeatingElectric",
      propane: "waterHeatingPropane" }, selections.waterHeating);
    add({ tenant: "water", city: "water", county: "water" }, selections.water);
    if (bad) return null;
    if (selections.airConditioning) total += rows.airConditioning[i];
    if (selections.otherElectric) total += rows.otherElectric[i];
    if (selections.sewer) total += rows.sewer[i];
    if (selections.trash) total += rows.trash[i];
    if (selections.range) total += rows.range[i];
    if (selections.refrigerator) total += rows.refrigerator[i];
    return total;
  }
  function necacGapSentence(data, bedrooms, buildingType) {
    var max = necacMaxPrintedBedrooms(data, buildingType);
    return "NECAC does not print a " + bedrooms + "-bedroom utility allowance for " +
      (NECAC_BUILDING_TYPE_LABELS[buildingType] || "this kind of home") +
      " — its October 2025 St. Charles County schedule stops at " + max +
      " bedrooms for that kind of home. Ask NECAC for the allowance for this " +
      "unit. We won't figure answers off a smaller size or off $0.";
  }

  // --- SLHA (St. Louis Housing Authority, the city) ----------------------
  // Date-aware both halves. Standards: 2026 Resolution 3057, 57 ZIPs,
  // Efficiency-9BR, the 100% column (the packet prints 100/110/120 and
  // never expressly names the adopted percent; 100% is evidenced by the
  // FY2026 SEMAP certification entering PS = FMR = this table's 63101 100%
  // row, staff reporting FY2027 as generally an increase, and 2027's
  // express 100% — slha-evidence-2026-12-10.md. Tenant prose does not
  // carry that caveat). 63017 5/6BR 2026 are a printed misprint (63144's
  // dollars), coded as printed. 2027 Resolution 3080: 76 ZIPs,
  // Efficiency-4BR ONLY — no 5BR+ figure exists, and 19 of its ZIPs have
  // no 2026 figure. Utility allowances: 2026 Resolution 3056 / 2027
  // Resolution 3081, three general types, 0-8BR, trash split city $14 /
  // county $20. The 2026 site-specific Arlington Grove / North Sarah
  // sheets are deliberately not in the UI. SLHA's table includes county
  // ZIPs County Housing also serves — the voucher picks the authority,
  // so overlap never blocks.
  var SLHA_BUILDING_TYPE_LABELS = {
    singleFamily: "Single-Family / Townhouse / Manufactured",
    semiDetachedDuplex: "Duplex / Two-Family Flat",
    lowRiseHighRise: "Apartment Building"
  };
  function slhaYear(date) { return (date || new Date()).getFullYear() >= 2027 ? 2027 : 2026; }
  function getSlhaPaymentStandard(data, zip, bedrooms, date) {
    var year = slhaYear(date);
    var arr = data.SLHA_PAYMENT_STANDARDS_BY_ZIP[year][zip];
    if (!arr || !validBeds(bedrooms, arr.length - 1)) return null;
    return { amount: arr[bedrooms], year: year, estimated: false };
  }
  function getSlhaUtilityAllowanceSchedule(data, date, buildingType) {
    var year = slhaYear(date);
    if (!data.SLHA_UTILITY_ALLOWANCE_SCHEDULES[year][buildingType]) buildingType = "singleFamily";
    var d = data.SLHA_UTILITY_ALLOWANCE_SCHEDULES[year][buildingType];
    return { isSlha: true, year: year, buildingType: buildingType, rows: d.rows,
      effectiveDate: d.effectiveDate, unitTypeAsPrinted: d.unitTypeAsPrinted,
      label: "SLHA " + year + " utility allowance — " +
        SLHA_BUILDING_TYPE_LABELS[buildingType] };
  }
  // Tenant-paid items only. Null past the printed 0-8BR table, for a fuel
  // SLHA does not print, and for tenant trash with no city/county named —
  // SLHA prints two trash rows, so a bare "trash" has no one figure.
  function calculateSlhaUtilityAllowance(data, bedrooms, selections, buildingType, date) {
    if (!validBeds(bedrooms, 8)) return null;
    var rows = getSlhaUtilityAllowanceSchedule(data, date, buildingType).rows;
    var i = bedrooms, total = 0, bad = false;
    function add(map, value) {
      if (value === "owner" || value === undefined) return;
      if (!map[value]) { bad = true; return; }
      total += rows[map[value]][i];
    }
    add({ naturalGas: "heatingNaturalGas", electric: "heatingElectric" }, selections.heating);
    add({ naturalGas: "cookingNaturalGas", electric: "cookingElectric" }, selections.cooking);
    add({ naturalGas: "waterHeatingNaturalGas", electric: "waterHeatingElectric" },
      selections.waterHeating);
    add({ city: "waterCity", county: "waterCounty" }, selections.water);
    if (selections.trash) {
      var area = selections.trashArea ||
        (selections.trash === "city" || selections.trash === "county" ? selections.trash : null);
      if (area === "city") total += rows.trashCity[i];
      else if (area === "county") total += rows.trashCounty[i];
      else bad = true;
    }
    if (bad) return null;
    if (selections.airConditioning) total += rows.airConditioning[i];
    if (selections.otherElectric) total += rows.otherElectric[i];
    if (selections.sewer) total += rows.sewer[i];
    if (selections.range) total += rows.range[i];
    if (selections.refrigerator) total += rows.refrigerator[i];
    return total;
  }
  function slhaGapSentence(bedrooms, year) {
    return "SLHA does not print a " + bedrooms + "-bedroom utility allowance — its " +
      year + " schedule stops at 8 bedrooms. Ask SLHA for the allowance for this " +
      "unit. We won't figure answers off a smaller size or off $0.";
  }

  var DEFAULT_UTILITY_SELECTIONS = {
    heating: "naturalGas", cooking: "electric", waterHeating: "naturalGas",
    water: "county", otherElectric: true, sewer: true, trash: true,
    range: false, refrigerator: false
  };
  var DEFAULT_UTILITY_ASSUMPTIONS =
    "tenant pays natural gas heating, electric cooking, natural gas water heating, other electric, county water, sewer, and trash; owner provides range and refrigerator";

  function getDefaultUtilityAllowances(data, date, buildingType) {
    return [0, 1, 2, 3, 4, 5, 6].map(function (bedrooms) {
      var amount = calculateUtilityAllowance(data, bedrooms,
        DEFAULT_UTILITY_SELECTIONS, buildingType, date);
      return { bedrooms: bedrooms, amount: amount == null ? 0 : amount };
    });
  }

  // --- Math, identical to Integrity src/lib/section8Math.ts ---------------
  // TTP (Total Tenant Payment) here = 30% of adjusted monthly income. The
  // authority's real TTP also weighs deductions and any minimum rent —
  // disclosed on the page, not modeled here. HAP = lower of (payment
  // standard - TTP) and (gross rent - TTP), >= 0. Tenant rent payment =
  // rent - HAP (negative is a utility reimbursement). Actual tenant share =
  // tenant rent payment + utility allowance; above the standard it rises
  // dollar-for-dollar past 30% — it is NOT automatically 40%. 40% is only
  // the initial lease-up cap.
  var INCOME_FLOOR_CAUTION_MONTHLY = 5000;

  function hapFor(paymentStandard, grossRent, ttp) {
    return Math.max(0, Math.min(Math.max(0, paymentStandard - ttp), grossRent - ttp));
  }

  function calculateSection8(inputs) {
    var paymentStandard = inputs.paymentStandard;
    var utilityAllowance = inputs.utilityAllowance;
    var requestedRentToOwner = inputs.requestedRentToOwner;
    var tenantMonthlyIncome = inputs.tenantMonthlyIncome;

    var baseRentToOwner = Math.max(0, paymentStandard - utilityAllowance);
    var grossRent = requestedRentToOwner + utilityAllowance;
    var ttpAt30 = tenantMonthlyIncome * 0.3;
    var leaseUpCapAt40 = tenantMonthlyIncome * 0.4;
    var maximumSubsidy = Math.max(0, paymentStandard - ttpAt30);
    var hapPayment = hapFor(paymentStandard, grossRent, ttpAt30);

    var tenantRentPayment = requestedRentToOwner - hapPayment;
    var actualTenantShare = tenantRentPayment + utilityAllowance;
    var actualTenantSharePct =
      tenantMonthlyIncome > 0 ? (actualTenantShare / tenantMonthlyIncome) * 100 : null;

    var minimumIncomeNeeded =
      requestedRentToOwner <= baseRentToOwner
        ? 0
        : (requestedRentToOwner - baseRentToOwner) / 0.1;
    var incomeDifference = tenantMonthlyIncome - minimumIncomeNeeded;
    var hapAtMinimumIncome =
      minimumIncomeNeeded > 0
        ? hapFor(paymentStandard, grossRent, minimumIncomeNeeded * 0.3)
        : null;

    var totalAllowableGrossRentAt40 = paymentStandard + tenantMonthlyIncome * 0.1;
    var maxRentToOwnerAt40 = Math.max(0, totalAllowableGrossRentAt40 - utilityAllowance);

    var coversAt30 = grossRent <= paymentStandard;
    var exceedsLeaseUpCap =
      !coversAt30 && (actualTenantSharePct === null || actualTenantSharePct > 40 + 1e-9);

    return {
      baseRentToOwner: baseRentToOwner,
      grossRent: grossRent,
      ttpAt30: ttpAt30,
      leaseUpCapAt40: leaseUpCapAt40,
      maximumSubsidy: maximumSubsidy,
      hapPayment: hapPayment,
      tenantRentPayment: tenantRentPayment,
      actualTenantShare: actualTenantShare,
      actualTenantSharePct: actualTenantSharePct,
      minimumIncomeNeeded: minimumIncomeNeeded,
      incomeDifference: incomeDifference,
      hapAtMinimumIncome: hapAtMinimumIncome,
      maxRentToOwnerAt40: maxRentToOwnerAt40,
      totalAllowableGrossRentAt40: totalAllowableGrossRentAt40,
      coversAt30: coversAt30,
      exceedsLeaseUpCap: exceedsLeaseUpCap,
      status: coversAt30 ? "fits-at-30"
        : exceedsLeaseUpCap ? "exceeds-lease-up-cap" : "fits-above-standard",
      incomeFloorEligibilityCaution: minimumIncomeNeeded > INCOME_FLOOR_CAUTION_MONTHLY
    };
  }

  // --- Presentation only ---------------------------------------------------
  // Everything below formats calculateSection8's output; it computes no
  // Section 8 amount of its own. Jen's ruling 2026-12-10: three big plain
  // answers and the most-rent lines first, everything technical behind a
  // closed "Show the math" fold. Jargon (HAP, TTP, SAFMR, gross rent,
  // payment standard) lives in the fold, not in the big answers.
  function money(v) {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD",
      minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(v);
  }
  function row(label, value, strong) {
    return '<div class="s8-row' + (strong ? " s8-row-strong" : "") + '"><span>' + label +
      "</span><span class=\"s8-amount\">" + value + "</span></div>";
  }

  function s8ModeTag(x) {
    if (x.authority === "hudSafmr") {
      return '<p class="s8-mode-tag"><strong>HUD benchmark only</strong> — this is not a ' +
        "payment standard, and not what any housing authority has agreed to pay.</p>";
    }
    if (x.authority === "necac") {
      return '<p class="s8-mode-tag"><strong>NECAC, St. Charles County.</strong> The utility ' +
        "credit is NECAC's own October 2025 schedule for this kind of home.</p>";
    }
    if (x.authority === "slha") {
      return '<p class="s8-mode-tag"><strong>SLHA, St. Louis city.</strong> ' +
        x.uaSchedule.year + " payment standard and utility credit.</p>";
    }
    return "";
  }

  function s8MaxRentHtml(x) {
    var c = x.c;
    var usual = x.authority === "hudSafmr"
      ? "Most rent this HUD benchmark would usually cover here"
      : "Most rent this voucher can usually cover here";
    return '<div class="s8-maxrent">' +
      '<div class="s8-maxrent-line"><span>' + usual + "</span>" +
      '<strong>' + money(c.baseRentToOwner) + '<span class="s8-per"> a month</span></strong></div>' +
      (x.hasIncome
        ? '<div class="s8-maxrent-line"><span>Most at your income when you first move in</span>' +
          '<strong>' + money(c.maxRentToOwnerAt40) + '<span class="s8-per"> a month</span></strong></div>'
        : '<p class="s8-maxrent-hint">Add your monthly income above and we\'ll also show ' +
          "the most at your income when you first move in" +
          (x.rentEntered > 0
            ? ", and split the rent into your part and the housing authority's part."
            : ".") + "</p>") +
      "</div>";
  }

  // Rent is required (Jen, 2026-12-10): the page never invents one. Without
  // a rent typed, no rent split is figured or shown — only the utility
  // credit above and the most-rent lines below, which need no rent.
  function s8RentPromptHtml() {
    return '<p class="s8-rent-prompt"><strong>Enter the monthly rent above and ' +
      "we'll figure your part.</strong> We won't guess a rent for you — use the " +
      "rent in the home's listing. The lines below can help you know what rent " +
      "to try.</p>";
  }

  function s8BigAnswersHtml(x) {
    var c = x.c;
    var pct = c.actualTenantSharePct === null ? null : c.actualTenantSharePct.toFixed(1) + "%";
    var homeLine = "On a " + money(x.rent) + " home.";
    var youPay = c.tenantRentPayment < 0
      ? '<p class="s8-big-label">You pay</p><p class="s8-big-num">' +
        money(Math.abs(c.tenantRentPayment)) + '<span class="s8-per"> back to you</span></p>' +
        '<p class="s8-big-sub">The housing authority covers the whole rent, and about this ' +
        "much a month comes back toward your utilities. " + homeLine + "</p>"
      : '<p class="s8-big-label">You pay</p><p class="s8-big-num">' +
        money(c.tenantRentPayment) + '<span class="s8-per"> a month in rent</span></p>' +
        '<p class="s8-big-sub">' +
        (x.ua > 0
          ? "Plus the utilities you pay for (about " + money(x.ua) + " a month). "
          : "No utilities are checked above. ") + homeLine + "</p>";
    var theyPay = '<p class="s8-big-label">' +
      (x.authority === "hudSafmr" ? "Authority part, on HUD numbers" : "Housing authority pays") +
      '</p><p class="s8-big-num">' + money(c.hapPayment) +
      '<span class="s8-per"> a month</span></p>' +
      '<p class="s8-big-sub">Paid for you, straight toward the rent.</p>';
    var works, worksClass;
    if (x.income === 0 && c.coversAt30) {
      worksClass = "s8-works-yes";
      works = '<p class="s8-big-num">Yes</p><p class="s8-big-sub">On these numbers — in ' +
        "real life most households have a minimum rent, so ask your caseworker for that " +
        "number.</p>";
    } else if (c.status === "fits-at-30") {
      worksClass = "s8-works-yes";
      works = '<p class="s8-big-num">Yes</p><p class="s8-big-sub">Your rent and utilities ' +
        "together come to about " + pct + " of your income.</p>";
    } else if (c.status === "fits-above-standard") {
      worksClass = "s8-works-maybe";
      works = '<p class="s8-big-num">Yes, but</p><p class="s8-big-sub">You would pay more ' +
        "than 30% of your income — about " + pct + " for rent and utilities together.</p>";
    } else {
      worksClass = "s8-works-no";
      works = '<p class="s8-big-num">No</p><p class="s8-big-sub">At your income, the most ' +
        "rent that can be approved when you first move in is " + money(c.maxRentToOwnerAt40) +
        " a month.</p>";
    }
    return '<div class="s8-answers">' +
      '<div class="s8-answer">' + youPay + "</div>" +
      '<div class="s8-answer">' + theyPay + "</div>" +
      '<div class="s8-answer ' + worksClass + '"><p class="s8-big-label">Does this rent ' +
      "work?</p>" + works + "</div></div>";
  }

  function s8CappedNoteHtml(x) {
    var c = x.c;
    if (!x.hasIncome) return "";
    if (c.hapPayment === 0) {
      return '<p class="s8-capped">Checking or unchecking utilities won\'t change your ' +
        "rent payment here, because at this income the housing authority's part figures " +
        "to $0 — but your utility credit above and the most rent allowed do move.</p>";
    }
    if (!c.coversAt30) {
      return '<p class="s8-capped">Your rent payment won\'t move when you check or ' +
        "uncheck utilities, because the housing authority is already paying its most — " +
        "but your total share (" + money(c.actualTenantShare) + " for rent and utilities) " +
        "and the most rent allowed above do move.</p>";
    }
    return "";
  }

  function s8MathFoldHtml(x) {
    var c = x.c, ps = x.ps, ua = x.ua, income = x.income, rent = x.rent;
    var shareText = c.actualTenantSharePct === null
      ? "—" : c.actualTenantSharePct.toFixed(1) + "%";
    var html = '<details class="s8-math"><summary>Show the math</summary>';
    if (x.authority === "hudSafmr") {
      html += '<p class="s8-status s8-warn"><strong>Benchmark only.</strong> Everything ' +
        "here is figured from HUD's raw FY2027 SAFMR for " + x.zip + ", not from a payment " +
        "standard any housing authority has adopted. It is not what you'll be paid. " +
        "Check the real standard with the authority that issued your voucher.</p>";
    }
    if (!x.hasIncome || !(x.rentEntered > 0)) {
      // No rent typed (or no income): standards and caps only, never a
      // rent split figured on a rent nobody entered.
      html += row(x.psLabel, money(ps) + (x.estimated ? " (estimated)" : ""), true);
      html += row("Utility allowance — credit for utilities you pay for", money(ua));
      html += row(x.authority === "hudSafmr"
        ? "Highest rent the benchmark carries at the 30% basis"
        : "Highest rent the standard carries at the 30% basis", money(c.baseRentToOwner));
      if (x.hasIncome) {
        html += row("Highest rent at the 40% lease-up cap", money(c.maxRentToOwnerAt40));
      }
    } else {
      if (income === 0) {
        html += '<p class="s8-status">With no income entered, the housing authority ' +
          "portion is capped at the " + (x.authority === "hudSafmr" ? "benchmark" : "payment standard") +
          ". In real life most households have a minimum rent — your caseworker has " +
          "that number.</p>";
      } else if (c.status === "fits-at-30") {
        html += '<p class="s8-status s8-good"><strong>Rent fits inside the ' +
          (x.authority === "hudSafmr" ? "benchmark" : "payment standard") + ".</strong> Gross rent " +
          money(c.grossRent) + " is at or below the " + money(ps) + " figure, so your share " +
          "stays at the 30% basis (" + money(c.actualTenantShare) + ", " + shareText +
          " of income).</p>";
      } else if (c.status === "fits-above-standard") {
        html += '<p class="s8-status s8-warn"><strong>Rent fits — your share is ' + shareText +
          " of income.</strong> Gross rent " + money(c.grossRent) + " is " +
          money(c.grossRent - ps) + " over the " +
          (x.authority === "hudSafmr" ? "benchmark" : "standard") +
          ". You cover that excess on top of the 30% basis: " + money(c.actualTenantShare) +
          " a month, " + shareText + " of income — inside the 40% cap that applies at " +
          "initial lease-up. The authority's part does not rise above " +
          money(c.maximumSubsidy) + ".</p>";
      } else {
        html += '<p class="s8-status s8-bad"><strong>Rent exceeds the 40% initial lease-up ' +
          "cap (your share would be " + shareText + ").</strong> At this income your share " +
          "would be " + money(c.actualTenantShare) + ". At initial lease-up the share cannot " +
          "pass 40% of adjusted income when gross rent exceeds the standard, so this rent " +
          "needs income of at least " + money(c.minimumIncomeNeeded) + " a month, or a lower " +
          "rent. The most rent at the cap here is " + money(c.maxRentToOwnerAt40) + ".</p>";
      }
      if (c.hapPayment === 0) {
        html += '<p class="s8-status"><strong>Why checking more utilities won\'t change ' +
          "the rent payment from here:</strong> at this income the housing authority's part " +
          "figures to $0, so the whole rent is yours either way. The utilities you check " +
          "still add up in the allowance above and in your total share below.</p>";
      } else if (c.coversAt30) {
        html += '<p class="s8-status">Utilities you check above <strong>lower your rent ' +
          "payment dollar for dollar</strong> — the housing authority picks up the " +
          "difference. Your total for rent and utilities together stays at the 30% basis, " +
          "which is why that total doesn't move.</p>";
      } else {
        html += '<p class="s8-status"><strong>Why checking more utilities won\'t change ' +
          "the rent payment from here:</strong> rent and utilities together are already over " +
          "the " + (x.authority === "hudSafmr" ? "benchmark" : "payment standard") +
          ", so the housing authority is already paying its most (" + money(c.hapPayment) +
          "). Checking sewer, trash, or any other utility can't bring more help — it " +
          "raises your total share below and lowers the rent that can be approved. " +
          "Uncheck a utility that is included in the rent and you'll see that share come down, even " +
          "though the rent payment itself stays put.</p>";
      }
      html += row(c.tenantRentPayment < 0
        ? "Utility reimbursement to you" : "Your rent payment (rent − HAP)",
        money(Math.abs(c.tenantRentPayment)), true);
      html += row("Housing authority pays (HAP)", money(c.hapPayment), true);
      html += row("Your actual share, rent payment + utilities",
        money(c.actualTenantShare) + " · " + shareText + " of income", true);
      html += row("Rent", money(rent));
      html += row(x.psLabel, money(ps) + (x.estimated ? " (estimated)" : ""));
      html += row("Utility allowance — credit for utilities you pay for", money(ua));
      html += row("Gross rent (rent + utility allowance)", money(c.grossRent));
      html += row("Total Tenant Payment (TTP) at 30% of income", money(c.ttpAt30));
      html += row("40% initial lease-up cap — a ceiling, not a payment", money(c.leaseUpCapAt40));
      html += row(x.authority === "hudSafmr"
        ? "Highest rent the benchmark carries at the 30% basis"
        : "Highest rent the standard carries at the 30% basis", money(c.baseRentToOwner));
      html += row("Highest rent at the 40% lease-up cap", money(c.maxRentToOwnerAt40));
      if (c.minimumIncomeNeeded > 0) {
        html += row("Monthly income needed for this rent", money(c.minimumIncomeNeeded));
        html += row("Income you entered", money(income));
        html += row(c.incomeDifference >= 0 ? "Above the minimum by" : "Short of the minimum by",
          money(Math.abs(c.incomeDifference)));
        if (c.hapAtMinimumIncome !== null) {
          html += row("HAP at exactly that minimum income", money(c.hapAtMinimumIncome));
        }
      }
      if (x.estimated) {
        html += '<p class="s8-status">HUD-method estimate: HUD does not publish ' + x.beds +
          "-bedroom SAFMRs. This is the 4-bedroom figure plus 15% per bedroom past 4 " +
          "bedrooms. Your authority's own number controls.</p>";
      }
      if (c.incomeFloorEligibilityCaution) {
        html += '<p class="s8-status s8-warn">The income this rent needs (' +
          money(c.minimumIncomeNeeded) + " a month) is high for a voucher household. " +
          "Eligibility limits vary by household size — check with your caseworker that a " +
          "household earning that much can still hold the voucher before counting on " +
          "this rent.</p>";
      }
      html += '<p class="s8-status">The 40% limit applies at initial lease-up, when you ' +
        "first sign, and only when gross rent is over the standard. It is not re-applied " +
        "the same way at renewal, so a share can drift past 40% later if rent rises or " +
        "income falls.</p>";
    }
    // No Sources block and no explanation paragraphs in the fold (Jen,
    // 2026-12-10): one Sources list total on the page, at the bottom.
    return html + "</details>";
  }


  // Sources, on screen and on paper (Jen, 2026-12-10, after printing it
  // herself and seeing two pages of URL soup): ONLY the authority picked
  // in the dropdown, just the labels, one item per line, with the Open
  // after. No explanatory paragraphs, no inline addresses. Print shows
  // the clean address under each label instead of a button, and the
  // paper sheet carries no links at all — so no browser add-on can print
  // its own "Open" buttons into the sheet, which is exactly what happened
  // in Jen's printout. Documents are clean copies hosted here (the
  // authorities' own paths are unprintable wp-content strings); labels
  // name the authority, document, and date.
  var S8_DOCS = "https://bahrfamilyproperties.com/assets/docs/";
  function s8PrettyDate(d) {
    var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d || "");
    if (!m) return d;
    return ["January","February","March","April","May","June","July","August",
      "September","October","November","December"][Number(m[1]) - 1] + " " +
      Number(m[2]) + ", " + m[3];
  }
  function s8CountyUaItem(ua) {
    var base = (ua.sourceUrl || "").split("/").pop().replace(/\.pdf$/i, "").toLowerCase();
    return { label: "County Housing Utility Allowance — " +
        (BUILDING_TYPE_LABELS[ua.buildingType] || ua.unitTypeAsPrinted) +
        ", effective " + s8PrettyDate(ua.effectiveDate),
      url: base ? S8_DOCS + "county-housing-utility-allowance-" + base + ".pdf"
        : ua.sourceUrl };
  }
  // Jen's exact shape (2026-12-10): heading "Sources", the authority,
  // document labels with dates, one per line, Open after. No explanation.
  function s8SourceItems(x) {
    var ua = x.uaSchedule;
    if (x.authority === "necac") {
      return { authority: "NECAC St. Charles County", note: "", items: [
        { label: "St. Charles County PHA Payment Standards effective July 1, 2026",
          url: S8_DOCS + "necac-st-charles-payment-standards-2026.pdf" },
        { label: "NECAC St. Charles County Utility Allowances October 2025",
          url: NECAC_UA_PAGE_URL },
        { label: "NECAC Section 8 Briefing Packet", url: NECAC_PACKET_URL } ] };
    }
    if (x.authority === "slha") {
      return ua.year === 2027
        ? { authority: "SLHA — St. Louis Housing Authority", note: "", items: [
            { label: "SLHA Payment Standards 2027 (Resolution 3080)",
              url: S8_DOCS + "slha-2027-payment-standards.pdf" },
            { label: "SLHA Utility Allowances 2027 (Resolution 3081)",
              url: S8_DOCS + "slha-2027-utility-allowances.pdf" },
            { label: "SLHA Board Packet, September 24, 2026",
              url: "https://www.slha.org/wp-content/uploads/2026/09/Regular-Meeting_Sept2026.pdf" } ] }
        : { authority: "SLHA — St. Louis Housing Authority", note: "", items: [
            { label: "SLHA Payment Standards 2026 (Resolution 3057)",
              url: S8_DOCS + "slha-2026-payment-standards.pdf" },
            { label: "SLHA Utility Allowance Schedules 2026",
              url: S8_DOCS + "slha-2026-utility-allowances.pdf" },
            { label: "SLHA Board Packet, October 23, 2025",
              url: "https://www.slha.org/wp-content/uploads/2025/10/Regular-Meeting.pdf" } ] };
    }
    if (x.authority === "hudSafmr") {
      return { authority: "HUD", note: "Benchmark only — not a payment standard. " +
          "City voucher? Pick SLHA above.",
        items: [
          { label: "HUD FY2027 Small Area Fair Market Rents", url: "" },
          s8CountyUaItem(ua) ] };
    }
    return { authority: "County Housing (HASLC)", note: "", items: [
      { label: "County Housing 2027 Payment Standards",
        url: S8_DOCS + "county-housing-2027-payment-standards.pdf" },
      s8CountyUaItem(ua) ] };
  }
  function s8SourcesHtml(x, forPrint) {
    var src = s8SourceItems(x);
    var html = "<h2>Sources</h2>" +
      '<p class="s8-sources-authority">' + src.authority + "</p>";
    if (src.note) html += '<p class="s8-sources-note">' + src.note + "</p>";
    html += '<ul class="s8-source-list">' + src.items.map(function (it) {
      if (forPrint) {
        return '<li><span class="s8-source-label">' + it.label + "</span>" +
          (it.url ? '<span class="s8-source-url">' +
            it.url.replace(/^https:\/\//, "") + "</span>" : "") + "</li>";
      }
      return '<li><span class="s8-source-label">' + it.label + "</span>" +
        (it.url ? ' <button type="button" class="s8-open" data-url="' + it.url +
          '">Open</button>' : "") + "</li>";
    }).join("") + "</ul>";
    return html;
  }

  // One entry point for the results panel, so the DOM wiring and the tests
  // render exactly the same strings.
  function renderSection8Results(x) {
    var hasRent = x.rentEntered > 0;
    return s8ModeTag(x) +
      (!hasRent ? s8RentPromptHtml() : x.hasIncome ? s8BigAnswersHtml(x) : "") +
      s8MaxRentHtml(x) + (hasRent ? s8CappedNoteHtml(x) : "") + s8MathFoldHtml(x);
  }

  // Shareable filled-in links (Jen, 2026-12-10): every input in readable
  // query parameters a person can eyeball and hand-edit — no blob. Defaults
  // and blanks are omitted, so a link carries only what was actually set;
  // authority always rides along so a ZIP never lands on a different
  // authority than the one shared. Decoding validates every field: a
  // mangled value is dropped, never repaired into a guess, and no rent
  // parameter still means no answers (rent is required). Client-side only.
  var S8_PARAM_MAPS = {
    authority: { county: "county", necac: "necac", slha: "slha", hudSafmr: "hud" },
    buildingType: { singleFamily: "house", semiDetachedDuplex: "duplex",
      rowhouseTownhouse: "townhouse", lowRiseHighRise: "apartment",
      manufacturedHome: "manufactured", lowriseApartment: "lowrise",
      largerApartments: "larger" },
    fuel: { owner: "included", naturalGas: "gas", electric: "electric",
      propane: "propane" },
    heatingFuel: { owner: "included", naturalGas: "gas", electric: "electric",
      propane: "propane", heatPump: "heatpump", wood: "wood" },
    water: { owner: "included", city: "city", county: "county", tenant: "tenant" }
  };
  function s8Flip(map) {
    var out = {};
    Object.keys(map).forEach(function (k) { out[map[k]] = k; });
    return out;
  }
  // [state field, parameter name, map name or null, default omitted]
  var S8_PARAM_FIELDS = [
    ["authority", "authority", "authority", null],
    ["zip", "zip", null, ""],
    ["propertyBeds", "home", null, "3"],
    ["voucherBeds", "voucher", null, "3"],
    ["buildingType", "kind", "buildingType", "singleFamily"],
    ["rent", "rent", null, ""],
    ["income", "income", null, ""],
    ["heating", "heat", "heatingFuel", "owner"],
    ["cooking", "cooking", "fuel", "owner"],
    ["waterHeating", "hotwater", "fuel", "owner"],
    ["water", "water", "water", "owner"]
  ];
  var S8_PARAM_CHECKS = [
    ["otherElectric", "electric"], ["sewer", "sewer"], ["trash", "trash"],
    ["range", "stove"], ["refrigerator", "fridge"], ["airConditioning", "ac"]
  ];
  function encodeSection8Params(s) {
    var parts = [];
    S8_PARAM_FIELDS.forEach(function (f) {
      var v = s[f[0]] == null ? "" : String(s[f[0]]);
      if (f[3] !== null && v === f[3]) return;
      if (f[2]) v = S8_PARAM_MAPS[f[2]][v] || v;
      if (v !== "") parts.push(f[1] + "=" + encodeURIComponent(v));
    });
    S8_PARAM_CHECKS.forEach(function (f) {
      if (!s[f[0]]) return;
      // SLHA prints city and county trash rows: trash=city / trash=county.
      // Every other authority keeps the plain trash=1 old links carry.
      if (f[0] === "trash" && s.authority === "slha" &&
          (s.trashArea === "city" || s.trashArea === "county")) {
        parts.push("trash=" + s.trashArea);
      } else parts.push(f[1] + "=1");
    });
    return parts.join("&");
  }
  function decodeSection8Params(search) {
    var q = {};
    String(search || "").replace(/^\?/, "").split("&").forEach(function (pair) {
      var i = pair.indexOf("=");
      if (i > 0) {
        try { q[pair.slice(0, i)] = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, " ")); }
        catch (e) { /* mangled escape: drop the field, keep the page */ }
      }
    });
    var out = {};
    S8_PARAM_FIELDS.forEach(function (f) {
      var v = q[f[1]];
      if (v === undefined) return;
      if (f[2]) {
        var back = s8Flip(S8_PARAM_MAPS[f[2]]);
        // Accept the form's own value too (authority=hudSafmr), never a stranger.
        v = back[v] || (S8_PARAM_MAPS[f[2]][v] ? v : undefined);
        if (v === undefined) return;
      }
      if (f[0] === "zip" && !/^\d{5}$/.test(v)) return;
      if ((f[0] === "propertyBeds" || f[0] === "voucherBeds") &&
          !/^[0-9]$/.test(v)) return;
      if (f[0] === "rent" && !(/^\d+(\.\d+)?$/.test(v) && Number(v) > 0)) return;
      if (f[0] === "income" && !/^\d+(\.\d+)?$/.test(v)) return;
      out[f[0]] = v;
    });
    // Legacy listing links: ?beds=3 set both sizes. Explicit home/voucher win.
    if (/^[0-9]$/.test(q.beds || "")) {
      if (out.propertyBeds === undefined) out.propertyBeds = q.beds;
      if (out.voucherBeds === undefined) out.voucherBeds = q.beds;
    }
    S8_PARAM_CHECKS.forEach(function (f) {
      if (q[f[1]] === "1" || q[f[1]] === "true") out[f[0]] = true;
      else if (q[f[1]] === "0" || q[f[1]] === "false") out[f[0]] = false;
    });
    if (q.trash === "city" || q.trash === "county") {
      out.trash = true; out.trashArea = q.trash;
    }
    return out;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      BUILDING_TYPE_LABELS: BUILDING_TYPE_LABELS,
      NECAC_BUILDING_TYPE_LABELS: NECAC_BUILDING_TYPE_LABELS,
      SLHA_BUILDING_TYPE_LABELS: SLHA_BUILDING_TYPE_LABELS,
      DEFAULT_UTILITY_SELECTIONS: DEFAULT_UTILITY_SELECTIONS,
      DEFAULT_UTILITY_ASSUMPTIONS: DEFAULT_UTILITY_ASSUMPTIONS,
      INCOME_FLOOR_CAUTION_MONTHLY: INCOME_FLOOR_CAUTION_MONTHLY,
      getCountyPaymentStandard: getCountyPaymentStandard,
      getHudSafmr: getHudSafmr,
      getNecacPaymentStandard: getNecacPaymentStandard,
      resolveSection8Standard: resolveSection8Standard,
      getUtilityAllowanceSchedule: getUtilityAllowanceSchedule,
      calculateUtilityAllowance: calculateUtilityAllowance,
      necacMaxPrintedBedrooms: necacMaxPrintedBedrooms,
      getNecacUtilityAllowanceSchedule: getNecacUtilityAllowanceSchedule,
      calculateNecacUtilityAllowance: calculateNecacUtilityAllowance,
      necacGapSentence: necacGapSentence,
      slhaYear: slhaYear,
      getSlhaPaymentStandard: getSlhaPaymentStandard,
      getSlhaUtilityAllowanceSchedule: getSlhaUtilityAllowanceSchedule,
      calculateSlhaUtilityAllowance: calculateSlhaUtilityAllowance,
      slhaGapSentence: slhaGapSentence,
      getDefaultUtilityAllowances: getDefaultUtilityAllowances,
      calculateSection8: calculateSection8,
      renderSection8Results: renderSection8Results,
      s8SourcesHtml: s8SourcesHtml,
      encodeSection8Params: encodeSection8Params,
      decodeSection8Params: decodeSection8Params
    };
  }
  if (typeof document === "undefined" || !DATA) return;

  var form = document.getElementById("s8-form");
  if (!form) return;
  var out = document.getElementById("s8-results");
  var note = document.getElementById("s8-note");

  function el(id) { return document.getElementById(id); }
  function selectedText(id) {
    var e = el(id); return e.options[e.selectedIndex].textContent.trim();
  }
  function utilitiesPaidList() {
    var list = [];
    var fuel = { naturalGas: "natural gas", electric: "electric",
      propane: "propane", heatPump: "heat pump", wood: "wood" };
    [["s8-heating", "Heat"], ["s8-cooking", "Cooking"],
     ["s8-water-heating", "Water heater"]].forEach(function (pair) {
      var v = el(pair[0]).value;
      if (fuel[v]) list.push(pair[1] + " (" + fuel[v] + ")");
    });
    if (el("s8-water").value !== "owner") {
      list.push(el("s8-water").value === "tenant"
        ? "Water" : "Water (" + el("s8-water").value + ")");
    }
    if (el("s8-authority").value !== "county" && el("s8-authority").value !== "hudSafmr" &&
        el("s8-air-conditioning").checked) {
      list.push("Air conditioning");
    }
    if (el("s8-authority").value === "slha" && el("s8-trash-area").value !== "owner") {
      list.push("Trash (" + el("s8-trash-area").value + ")");
    }
    [["s8-other-electric", "Other electric (lights, outlets)"],
     ["s8-sewer", "Sewer"],
     ["s8-trash", el("s8-authority").value === "slha" ? "" : "Trash"],
     ["s8-range", "Stove provided by tenant"],
     ["s8-refrigerator", "Refrigerator provided by tenant"]].forEach(function (pair) {
      if (pair[1] && el(pair[0]).checked) list.push(pair[1]);
    });
    return list.length ? list.join(", ") : "None checked — everything included in the rent";
  }
  // The paper page (Jen, 2026-12-10): one clean sheet a tenant can take to a
  // caseworker. Rebuilt from the same render pieces on every valid render,
  // and cleared at the top of every render so paper can never carry stale
  // numbers. The technical fold stays on screen; the sheet carries the
  // answers, the inputs, and ONLY the sources for the authority used
  // (Jen printed the all-authorities version 2026-12-10: it spilled
  // past one page and buried the two documents that mattered).
  function buildPrintSheet(x) {
    var hasRent = x.rentEntered > 0;
    var authorityName = { county: "County Housing (HASLC)",
      necac: "NECAC — St. Charles County", slha: "SLHA — St. Louis city",
      hudSafmr: "HUD FY2027 benchmark" }[x.authority] || selectedText("s8-authority");
    var inputs = [
      ["Housing authority", authorityName],
      ["ZIP code", x.zip],
      ["Bedrooms — home / voucher",
        el("s8-property-beds").value + " / " + el("s8-voucher-beds").value +
        " (figured as " + (x.beds === 0 ? "studio" : x.beds + " bedroom") + ")"],
      ["Kind of home", selectedText("s8-building-type").replace(/\s*\([^)]*\)$/, "")],
      ["Monthly rent", hasRent ? money(x.rent) : "Not entered"],
      ["Adjusted monthly income", x.hasIncome ? money(x.income) : "Not entered"],
      ["Utilities the tenant pays for", utilitiesPaidList()],
      ["Utility credit", money(x.ua) + " a month"],
      [x.authority === "hudSafmr" ? "HUD benchmark" : "Payment standard",
        money(x.ps) + (x.estimated ? " (estimated)" : "")]
    ];
    el("s8-print-sheet").innerHTML =
      '<p class="s8-print-brand">Bahr Family Properties</p>' +
      "<h1>Section 8 Rent Calculator — your numbers</h1>" +
      '<p class="s8-print-date">Printed <span id="s8-print-date"></span> from ' +
      "bahrfamilyproperties.com/section-8-calculator/</p>" +
      s8ModeTag(x) +
      (!hasRent ? s8RentPromptHtml() : x.hasIncome ? s8BigAnswersHtml(x) : "") +
      s8MaxRentHtml(x) + (hasRent ? s8CappedNoteHtml(x) : "") +
      "<h2>What you entered</h2>" +
      inputs.map(function (r) { return row(r[0], r[1]); }).join("") +
      '<p class="s8-print-disclaimer"><strong>This is an estimate. Your housing ' +
      "authority makes the final decision.</strong> Nothing here promises approval " +
      "or a specific payment.</p>" +
      '<div class="s8-print-sources">' + s8SourcesHtml(x, true) + "</div>" +
      '<p class="s8-print-link">Run it again: bahrfamilyproperties.com/section-8-calculator/ ' +
      "— everything entered is listed above.</p>";
    stampPrintDate();
  }
  function stampPrintDate() {
    var d = el("s8-print-date");
    if (d) d.textContent = new Date().toLocaleDateString("en-US",
      { year: "numeric", month: "long", day: "numeric" });
  }
  function num(id) { var v = parseFloat(el(id).value); return isFinite(v) && v > 0 ? v : 0; }
  function say(html) { note.innerHTML = html; note.hidden = !html; }

  function formState() {
    return {
      authority: el("s8-authority").value, zip: el("s8-zip").value.trim(),
      propertyBeds: el("s8-property-beds").value,
      voucherBeds: el("s8-voucher-beds").value,
      buildingType: el("s8-building-type").value,
      rent: el("s8-rent").value.trim(), income: el("s8-income").value.trim(),
      heating: el("s8-heating").value, cooking: el("s8-cooking").value,
      waterHeating: el("s8-water-heating").value, water: el("s8-water").value,
      otherElectric: el("s8-other-electric").checked,
      sewer: el("s8-sewer").checked,
      trash: el("s8-authority").value === "slha"
        ? el("s8-trash-area").value !== "owner" : el("s8-trash").checked,
      trashArea: el("s8-trash-area").value,
      range: el("s8-range").checked, refrigerator: el("s8-refrigerator").checked,
      airConditioning: (el("s8-authority").value === "necac" ||
        el("s8-authority").value === "slha") && el("s8-air-conditioning").checked
    };
  }
  function shareUrl() {
    var q = encodeSection8Params(formState());
    return location.origin + location.pathname + (q ? "?" + q : "");
  }
  // The address bar always carries the numbers on screen, so copying from
  // there works too. A pristine page stays a clean address.
  function syncAddressBar() {
    var s = formState();
    var touched = s.zip || s.rent || s.income || location.search;
    if (!touched) return;
    var url = shareUrl();
    if (url !== location.href) history.replaceState(null, "", url);
  }

  // NECAC mode is NECAC's own form: its five printed kinds of home, its
  // fuels (propane everywhere, heat pump and wood for heat), one water
  // row, and an air conditioning checkbox (its own printed row). County
  // and HUD keep County Housing's four types and city/county water.
  // Switching resets a NECAC-only fuel to included rather than pricing it
  // off a row that does not exist; city/county water becomes NECAC's one
  // tenant option.
  var uiAuthority = null;
  function setSelectOptions(id, options, value) {
    el(id).innerHTML = options.map(function (o) {
      return '<option value="' + o[0] + '">' + o[1] + "</option>";
    }).join("");
    el(id).value = options.some(function (o) { return o[0] === value; })
      ? value : options[0][0];
  }
  function applyAuthorityUi(authority) {
    if (uiAuthority === authority) return;
    var necac = authority === "necac", slha = authority === "slha";
    // Trash carries across the switch: SLHA's select names city or county
    // (city first, visible and changeable), the others keep the checkbox.
    if (slha && el("s8-trash").checked && el("s8-trash-area").value === "owner") {
      el("s8-trash-area").value = "city";
    }
    if (!slha && uiAuthority === "slha") {
      el("s8-trash").checked = el("s8-trash-area").value !== "owner";
    }
    var type = el("s8-building-type").value;
    if (necac) {
      type = { rowhouseTownhouse: "singleFamily",
        lowRiseHighRise: "lowriseApartment" }[type] || type;
    } else if (slha) {
      type = { rowhouseTownhouse: "singleFamily", manufacturedHome: "singleFamily",
        lowriseApartment: "lowRiseHighRise", largerApartments: "lowRiseHighRise" }[type] || type;
    } else {
      type = { manufacturedHome: "singleFamily", lowriseApartment: "lowRiseHighRise",
        largerApartments: "lowRiseHighRise" }[type] || type;
    }
    setSelectOptions("s8-building-type", necac ? [
      ["singleFamily", "Single-family house (through 5 bedrooms)"],
      ["manufacturedHome", "Manufactured home (through 4 bedrooms)"],
      ["semiDetachedDuplex", "Duplex / semi-detached (through 4 bedrooms)"],
      ["lowriseApartment", "Lowrise apartment (through 4 bedrooms)"],
      ["largerApartments", "Larger apartments (through 4 bedrooms)"]] : slha ? [
      ["singleFamily", "Single-family / townhouse / manufactured"],
      ["semiDetachedDuplex", "Duplex / two-family flat"],
      ["lowRiseHighRise", "Apartment building"]] : [
      ["singleFamily", "Single-family house"],
      ["semiDetachedDuplex", "Duplex / semi-detached"],
      ["rowhouseTownhouse", "Townhouse / rowhouse"],
      ["lowRiseHighRise", "Apartment building (low-rise / high-rise)"]], type);
    [["s8-heating", true], ["s8-cooking", false],
     ["s8-water-heating", false]].forEach(function (pair) {
      var opts = [["owner", "Included in the rent"],
        ["naturalGas", "I pay — natural gas"], ["electric", "I pay — electric"]];
      if (necac) {
        opts.push(["propane", "I pay — propane"]);
        if (pair[1]) opts.push(["heatPump", "I pay — heat pump"], ["wood", "I pay — wood"]);
      }
      setSelectOptions(pair[0], opts, el(pair[0]).value);
    });
    var water = el("s8-water").value;
    if (necac && (water === "city" || water === "county")) water = "tenant";
    if (!necac && water === "tenant") water = "county";
    setSelectOptions("s8-water", necac
      ? [["owner", "Included in the rent"], ["tenant", "I pay — water"]]
      : [["owner", "Included in the rent"], ["city", "I pay — city water"],
         ["county", "I pay — county water"]], water);
    el("s8-ac-row").hidden = !(necac || slha);
    el("s8-trash-row").hidden = slha;
    el("s8-trash-slha-row").hidden = !slha;
    uiAuthority = authority;
  }

  function zipsFor(authority) {
    return Object.keys(authority === "county" ? DATA.COUNTY_ZIP_TO_AREA
      : authority === "necac" ? DATA.NECAC_PAYMENT_STANDARDS_BY_ZIP
      : authority === "slha" ? DATA.SLHA_PAYMENT_STANDARDS_BY_ZIP[slhaYear()]
      : DATA.HUD_SAFMR_BY_ZIP).sort();
  }
  // The ZIP list follows the authority picked; County ZIPs carry their area.
  function fillZipList(authority) {
    el("s8-zip-list").innerHTML = zipsFor(authority).map(function (zip) {
      var label = authority === "county" ? zip + " — Area " + DATA.COUNTY_ZIP_TO_AREA[zip] : zip;
      return '<option value="' + zip + '" label="' + label + '"></option>';
    }).join("");
  }

  function render() {
    var authority = el("s8-authority").value;
    applyAuthorityUi(authority);
    syncAddressBar();
    var buildingType = el("s8-building-type").value;
    var uaSchedule = authority === "necac"
      ? getNecacUtilityAllowanceSchedule(DATA, buildingType)
      : authority === "slha"
        ? getSlhaUtilityAllowanceSchedule(DATA, new Date(), buildingType)
        : getUtilityAllowanceSchedule(DATA, new Date(), buildingType);
    el("s8-authority-note").innerHTML =
      authority === "county"
        ? "County Housing's adopted schedule: 20 areas, the 55 ZIP codes it prints. " +
          "Your ZIP's area sets the figure. No effective date is printed on the schedule."
      : authority === "necac"
        ? "NECAC's standards cover 9 St. Charles County ZIP codes (effective July 1, " +
          "2026), and the utility credit below is NECAC's own October 2025 St. Charles " +
          "County schedule — its five printed kinds of home, its fuels, one water row, " +
          "and its own air conditioning row."
      : authority === "slha"
        ? "SLHA's " + uaSchedule.year + " schedule: " + zipsFor("slha").length +
          " ZIP codes" + (uaSchedule.year === 2027 ? ", studio through 4 bedrooms." : ".") +
          " Standards and utility credit switch January 1."
        : "Raw HUD Small Area Fair Market Rents for 268 ZIP codes. <strong>This is a " +
          "benchmark, not a payment standard</strong> — not what any housing authority " +
          "has promised to pay. The authority that serves the home sets the real " +
          "standard, which can sit above or below this. HUD publishes studio through " +
          "4 bedrooms; 5 and 6 bedrooms are HUD-method estimates.";
    el("s8-ua-schedule").textContent = uaSchedule.isNecac
      ? "Utility credit schedule — " + uaSchedule.label + '. Source: NECAC briefing ' +
        'packet, "ST CHARLES COUNTY HAP OCT 2025" table (packet page 98), ' +
        uaSchedule.unitTypeAsPrinted + ", printed " + uaSchedule.printedBedrooms + "."
      : uaSchedule.isSlha
        ? "Utility credit schedule — " + uaSchedule.label + ", effective " +
          uaSchedule.effectiveDate + "."
        : "Utility credit schedule — " + uaSchedule.label + ". Source: County Housing / " +
        "HUD Form-52667, " + uaSchedule.unitTypeAsPrinted + ", effective " +
        uaSchedule.effectiveDate + ". The schedule switches on its printed effective date.";

    var zip = el("s8-zip").value.trim();
    // Footnotes follow the dropdown (Jen, 2026-12-10): only the picked
    // authority's documents, on screen exactly as on paper.
    el("s8-sources").innerHTML =
      s8SourcesHtml({ authority: authority, zip: zip, uaSchedule: uaSchedule });
    var beds = Math.min(Number(el("s8-property-beds").value),
                        Number(el("s8-voucher-beds").value));
    var county = authority === "county" && /^\d{5}$/.test(zip)
      ? getCountyPaymentStandard(DATA, zip, beds) : null;
    el("s8-effective").textContent = beds === 0 ? "Studio" : beds + " bedroom";
    el("s8-area").textContent = county ? " · County Housing Area " + county.area : "";
    // Utility allowance depends only on size, kind of home, and what's
    // checked — so it is figured and shown before any early return below.
    // A toggle must always move something on screen, even with no ZIP or
    // income yet, and even in states where the rent payment itself is
    // pinned (see the plain-language note with the results).
    var selections = {
      heating: el("s8-heating").value, cooking: el("s8-cooking").value,
      waterHeating: el("s8-water-heating").value, water: el("s8-water").value,
      otherElectric: el("s8-other-electric").checked, sewer: el("s8-sewer").checked,
      trash: authority === "slha" ? el("s8-trash-area").value !== "owner"
        : el("s8-trash").checked,
      trashArea: el("s8-trash-area").value,
      range: el("s8-range").checked,
      refrigerator: el("s8-refrigerator").checked,
      airConditioning: (authority === "necac" || authority === "slha") &&
        el("s8-air-conditioning").checked
    };
    var ua = authority === "necac"
      ? calculateNecacUtilityAllowance(DATA, beds, selections, buildingType)
      : authority === "slha"
        ? calculateSlhaUtilityAllowance(DATA, beds, selections, buildingType)
        : calculateUtilityAllowance(DATA, beds, selections, buildingType);
    el("s8-ua-total").innerHTML = ua === null
      ? "<strong>No printed utility credit for this size.</strong> " +
        (authority === "necac" ? necacGapSentence(DATA, beds, buildingType)
          : authority === "slha" ? slhaGapSentence(beds, uaSchedule.year)
          : "This schedule does not print that combination — ask your housing authority.")
      :
      "Utility allowance for what you've checked: <strong>" + money(ua) +
      " a month</strong>." +
      (ua > 0
        ? " That's the credit the voucher gives you toward those utilities. It counts " +
          "as part of the rent-and-utilities total, so every dollar checked here is a " +
          "dollar less rent the voucher can cover."
        : " Nothing is checked yet — check each utility you pay for, including anything billed back to you, and " +
          "this credit will add up here.");
    out.hidden = true;
    el("s8-print-row").hidden = true;
    el("s8-print-sheet").innerHTML = "";

    if (!zip) { say("Enter the ZIP code of the home to start."); return; }
    if (!/^\d{5}$/.test(zip)) { say("A ZIP code is 5 numbers — for example, 63074."); return; }

    var inCounty = DATA.COUNTY_ZIP_TO_AREA[zip] !== undefined;
    var inNecac = !!DATA.NECAC_PAYMENT_STANDARDS_BY_ZIP[zip];
    var inHud = !!DATA.HUD_SAFMR_BY_ZIP[zip];
    var inSlha = !!DATA.SLHA_PAYMENT_STANDARDS_BY_ZIP[slhaYear()][zip];
    var listed = authority === "county" ? inCounty : authority === "necac" ? inNecac
      : authority === "slha" ? inSlha : inHud;
    if (!listed) {
      if (authority === "county" && inNecac) {
        say(zip + " is not on County Housing's printed schedule — it's a St. Charles " +
          "County ZIP code. Pick NECAC above and we'll use NECAC's own standard.");
      } else if (authority === "county" && inHud) {
        say(zip + " is not one of the 55 ZIP codes on County Housing's printed schedule, " +
          "so we won't guess an area for it. You can pick the HUD FY2027 SAFMR benchmark " +
          "above to see HUD's raw figure — but that is a benchmark, not a payment " +
          "standard, and not what you'll be paid. Your housing authority can give you " +
          "the real standard for " + zip + ".");
      } else if (authority === "necac") {
        say("NECAC's published standards cover 9 St. Charles County ZIP codes: " +
          zipsFor("necac").join(", ") + ". " + zip + " is not one of them" +
          (inCounty ? " — it is on County Housing's schedule, so pick County Housing above."
           : inHud ? ". The HUD benchmark above has HUD's raw figure, but a benchmark is " +
             "not a payment standard — check with the authority that serves " + zip + "."
           : "."));
      } else if (authority === "slha") {
        say(zip + " is not on SLHA's " + slhaYear() + " schedule (" +
          zipsFor("slha").length + " ZIP codes), so we won't guess a figure for it." +
          (inCounty ? " It is on County Housing's schedule — pick County Housing above."
           : inNecac ? " It is one of NECAC's St. Charles County ZIP codes — pick NECAC above."
           : inHud ? " The HUD benchmark above has HUD's raw figure, but a benchmark is " +
             "not a payment standard — check with the authority that serves " + zip + "."
           : " Your caseworker can give you the exact standard."));
      } else {
        say("We don't have a figure for " + zip + ". This calculator covers County " +
          "Housing's 55 printed ZIP codes, NECAC's 9, SLHA's, and HUD's 268-ZIP benchmark for " +
          "the greater St. Louis area. We won't guess from a nearby ZIP — your " +
          "caseworker can give you the exact standard for " + zip + ".");
      }
      return;
    }

    var standard = authority === "county" ? county
      : authority === "necac"
        ? (function () { var a = getNecacPaymentStandard(DATA, zip, beds);
            return a == null ? null : { amount: a, estimated: false }; })()
      : authority === "slha" ? getSlhaPaymentStandard(DATA, zip, beds)
        : getHudSafmr(DATA, zip, beds);
    if (!standard) {
      say(authority === "necac"
        ? "NECAC publishes through 6 bedrooms, so there is no " + beds + "-bedroom " +
          "figure to show here — and we won't pass off a smaller home's number as yours. " +
          "Ask your caseworker what NECAC allows for your voucher size."
        : authority === "slha"
          ? "SLHA does not print a " + beds + "-bedroom standard for " + slhaYear() +
            " — its schedule stops at " + (slhaYear() === 2027 ? "4" : "9") +
            " bedrooms, and we won't pass off a smaller home's number as yours. " +
            "Ask SLHA what it allows for your voucher size."
          : "HUD's benchmark stops at 6 bedrooms, so there is no " + beds + "-bedroom " +
          "figure to show here — and we won't pass off a smaller home's number as yours. " +
          "Your housing authority sets larger sizes; ask your caseworker.");
      return;
    }
    var ps = standard.amount;
    var psLabel = authority === "county"
      ? "Payment standard (County Housing 2027 — Area " + standard.area + ")"
      : authority === "necac" ? "Payment standard (NECAC, St. Charles County)"
      : authority === "slha" ? "Payment standard (SLHA " + standard.year + ")"
      : "HUD FY2027 SAFMR benchmark (not a payment standard)";

    if (ua === null) {
      say("<strong>" + psLabel + " for " + zip + ": " + money(ps) + " a month.</strong> " +
        (authority === "necac" ? necacGapSentence(DATA, beds, buildingType)
          : authority === "slha" ? slhaGapSentence(beds, uaSchedule.year)
          : "The utility schedule does not print that combination, so no answers are " +
            "figured here — ask your housing authority for the allowance."));
      return;
    }
    var incomeRaw = el("s8-income").value.trim();
    var income = num("s8-income");
    var rentEntered = num("s8-rent");
    // Rent is required: blank, zero, or invalid stays 0 and is never
    // replaced with a guessed or maximum rent. When it is 0, the render
    // reads only the rent-independent caps (most rent usually covered, most
    // at this income) from the math — no rent split is shown anywhere.
    var rent = rentEntered;
    var c = calculateSection8({ paymentStandard: ps, utilityAllowance: ua,
      requestedRentToOwner: rent, tenantMonthlyIncome: income });

    say("");
    var ctx = {
      authority: authority, zip: zip, beds: beds, ps: ps, psLabel: psLabel,
      estimated: !!standard.estimated, ua: ua, uaSchedule: uaSchedule,
      income: income, hasIncome: incomeRaw !== "", rent: rent,
      rentEntered: rentEntered, c: c
    };
    out.innerHTML = renderSection8Results(ctx);
    out.hidden = false;
    buildPrintSheet(ctx);
    el("s8-print-row").hidden = false;
  }

  el("s8-authority").addEventListener("change", function () {
    fillZipList(el("s8-authority").value);
  });
  form.addEventListener("input", render);
  form.addEventListener("change", render);
  form.addEventListener("submit", function (e) { e.preventDefault(); render(); });
  el("s8-sources").addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest(".s8-open") : null;
    if (b) window.open(b.getAttribute("data-url"), "_blank", "noopener");
  });
  el("s8-print").addEventListener("click", function () { stampPrintDate(); window.print(); });
  window.addEventListener("beforeprint", stampPrintDate);
  el("s8-copy-link").addEventListener("click", function () {
    var url = shareUrl();
    var done = function (msg) { el("s8-copy-note").textContent = msg; };
    var fallback = function () {
      var t = document.createElement("textarea");
      t.value = url; t.style.position = "fixed"; t.style.opacity = "0";
      document.body.appendChild(t); t.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      t.remove();
      done(ok ? "Link copied." : "Copy didn't work here — the same link is in the address bar above.");
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { done("Link copied."); }, fallback);
    } else fallback();
  });
  // Arriving on a shared or listing link: every valid parameter fills the
  // form exactly as if typed; anything mangled was already dropped by the
  // decoder. A link with a ZIP but no authority (the old listing shape)
  // still lands on the authority that actually publishes the ZIP.
  var incoming = decodeSection8Params(location.search);
  if (incoming.zip && !incoming.authority) {
    incoming.authority = DATA.COUNTY_ZIP_TO_AREA[incoming.zip] !== undefined ? "county"
      : DATA.NECAC_PAYMENT_STANDARDS_BY_ZIP[incoming.zip] ? "necac" : "hudSafmr";
  }
  if (incoming.authority !== undefined) el("s8-authority").value = incoming.authority;
  // The SLHA option carries the year its tables are on today.
  [].forEach.call(el("s8-authority").options, function (o) {
    if (o.value === "slha") o.textContent = "SLHA — St. Louis city (" + slhaYear() + ")";
  });
  applyAuthorityUi(el("s8-authority").value);
  // Old NECAC links carry water=county (or city): NECAC prints one water
  // row, so both land on its single tenant option. The reverse for a
  // tenant-water link opened on County Housing.
  if (el("s8-authority").value === "necac" &&
      (incoming.water === "county" || incoming.water === "city")) incoming.water = "tenant";
  if (el("s8-authority").value !== "necac" && incoming.water === "tenant") {
    incoming.water = "county";
  }
  [["zip", "s8-zip"],
   ["propertyBeds", "s8-property-beds"], ["voucherBeds", "s8-voucher-beds"],
   ["buildingType", "s8-building-type"], ["rent", "s8-rent"],
   ["income", "s8-income"], ["heating", "s8-heating"], ["cooking", "s8-cooking"],
   ["waterHeating", "s8-water-heating"], ["water", "s8-water"]].forEach(function (p) {
    if (incoming[p[0]] === undefined) return;
    var e = el(p[1]);
    // A kind of home or fuel this authority does not print is dropped to
    // the visible default, never priced off a row that does not exist.
    if (e.options && ![].some.call(e.options, function (o) {
      return o.value === incoming[p[0]];
    })) return;
    e.value = incoming[p[0]];
  });
  [["otherElectric", "s8-other-electric"], ["sewer", "s8-sewer"],
   ["trash", "s8-trash"], ["range", "s8-range"],
   ["refrigerator", "s8-refrigerator"],
   ["airConditioning", "s8-air-conditioning"]].forEach(function (p) {
    if (incoming[p[0]] !== undefined) el(p[1]).checked = incoming[p[0]];
  });
  if (incoming.trashArea) el("s8-trash-area").value = incoming.trashArea;
  else if (el("s8-authority").value === "slha" && incoming.trash) {
    el("s8-trash-area").value = "city";
  }
  fillZipList(el("s8-authority").value);
  render();
})();
