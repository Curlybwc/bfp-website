// Section 8 rent calculator — tenant-facing twin of the Integrity Realty
// STL portal calculator. Standards helpers and math are ported line for line
// from the Integrity fix merged 2026-12-10 (PR #60, a537932):
// src/data/section8Standards.ts + src/lib/section8Math.ts. Tables come from
// section8-data.js, generated from the shared section8-canonical.json.
// Three distinct sources, never blended or relabeled:
//   1. County Housing 2027 Payment Standards — the authority's adopted
//      schedule, 20 printed areas, only the 55 ZIPs it prints. No effective
//      date is printed, so none is asserted anywhere on this page.
//   2. NECAC / St. Charles County PHA adopted standards (9 ZIPs).
//   3. HUD FY2027 SAFMR benchmark — raw HUD Small Area FMRs for 268 ZIPs.
//      This is NOT any named authority's payment standard, and the page
//      says so wherever the figure appears. HUD publishes Efficiency-4BR;
//      5BR/6BR are HUD-method estimates and are always labeled estimated.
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

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      BUILDING_TYPE_LABELS: BUILDING_TYPE_LABELS,
      DEFAULT_UTILITY_SELECTIONS: DEFAULT_UTILITY_SELECTIONS,
      DEFAULT_UTILITY_ASSUMPTIONS: DEFAULT_UTILITY_ASSUMPTIONS,
      INCOME_FLOOR_CAUTION_MONTHLY: INCOME_FLOOR_CAUTION_MONTHLY,
      getCountyPaymentStandard: getCountyPaymentStandard,
      getHudSafmr: getHudSafmr,
      getNecacPaymentStandard: getNecacPaymentStandard,
      resolveSection8Standard: resolveSection8Standard,
      getUtilityAllowanceSchedule: getUtilityAllowanceSchedule,
      calculateUtilityAllowance: calculateUtilityAllowance,
      getDefaultUtilityAllowances: getDefaultUtilityAllowances,
      calculateSection8: calculateSection8
    };
  }
  if (typeof document === "undefined" || !DATA) return;

  var form = document.getElementById("s8-form");
  if (!form) return;
  var out = document.getElementById("s8-results");
  var note = document.getElementById("s8-note");

  function money(v) {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD",
      minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(v);
  }
  function el(id) { return document.getElementById(id); }
  function num(id) { var v = parseFloat(el(id).value); return isFinite(v) && v > 0 ? v : 0; }
  function row(label, value, strong) {
    return '<div class="s8-row' + (strong ? " s8-row-strong" : "") + '"><span>' + label +
      "</span><span class=\"s8-amount\">" + value + "</span></div>";
  }
  function say(html) { note.innerHTML = html; note.hidden = !html; }
  function sizeWords(beds) { return beds === 0 ? "studio" : beds + "-bedroom"; }

  function zipsFor(authority) {
    return Object.keys(authority === "county" ? DATA.COUNTY_ZIP_TO_AREA
      : authority === "necac" ? DATA.NECAC_PAYMENT_STANDARDS_BY_ZIP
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
    var buildingType = el("s8-building-type").value;
    var uaSchedule = getUtilityAllowanceSchedule(DATA, new Date(), buildingType);
    el("s8-authority-note").innerHTML =
      authority === "county"
        ? "County Housing's adopted schedule: 20 areas, the 55 ZIP codes it prints. " +
          "Your ZIP's area sets the figure. No effective date is printed on the schedule."
      : authority === "necac"
        ? "NECAC's standards cover 9 St. Charles County ZIP codes. NECAC's own utility " +
          "allowance schedule is not loaded here, so the allowance below borrows the " +
          uaSchedule.label + " — close, not exact. Check it against NECAC's schedule."
        : "Raw HUD Small Area Fair Market Rents for 268 ZIP codes. <strong>This is a " +
          "benchmark, not a payment standard</strong> — not what any housing authority " +
          "has promised to pay. The authority that serves the home sets the real " +
          "standard, which can sit above or below this. HUD publishes studio through " +
          "4 bedrooms; 5 and 6 bedrooms are HUD-method estimates.";
    el("s8-ua-schedule").textContent =
      "Utilities you pay yourself — " + uaSchedule.label + ". Source: County Housing / " +
      "HUD Form-52667, " + uaSchedule.unitTypeAsPrinted + ", effective " +
      uaSchedule.effectiveDate + ". The schedule switches on its printed effective date.";

    var zip = el("s8-zip").value.trim();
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
    var ua = calculateUtilityAllowance(DATA, beds, {
      heating: el("s8-heating").value, cooking: el("s8-cooking").value,
      waterHeating: el("s8-water-heating").value, water: el("s8-water").value,
      otherElectric: el("s8-other-electric").checked, sewer: el("s8-sewer").checked,
      trash: el("s8-trash").checked, range: el("s8-range").checked,
      refrigerator: el("s8-refrigerator").checked
    }, buildingType);
    el("s8-ua-total").innerHTML =
      "Utility allowance for what you've checked: <strong>" + money(ua) +
      " a month</strong>." +
      (ua > 0
        ? " That's the credit the voucher gives you toward those utilities. It counts " +
          "as part of the rent-and-utilities total, so every dollar checked here is a " +
          "dollar less rent the voucher can cover."
        : " Nothing is checked yet — check each utility you would pay yourself, and " +
          "this credit will add up here.");
    out.hidden = true;

    if (!zip) { say("Enter the ZIP code of the home to start."); return; }
    if (!/^\d{5}$/.test(zip)) { say("A ZIP code is 5 numbers — for example, 63074."); return; }

    var inCounty = DATA.COUNTY_ZIP_TO_AREA[zip] !== undefined;
    var inNecac = !!DATA.NECAC_PAYMENT_STANDARDS_BY_ZIP[zip];
    var inHud = !!DATA.HUD_SAFMR_BY_ZIP[zip];
    var listed = authority === "county" ? inCounty : authority === "necac" ? inNecac : inHud;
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
      } else {
        say("We don't have a figure for " + zip + ". This calculator covers County " +
          "Housing's 55 printed ZIP codes, NECAC's 9, and HUD's 268-ZIP benchmark for " +
          "the greater St. Louis area. We won't guess from a nearby ZIP — your " +
          "caseworker can give you the exact standard for " + zip + ".");
      }
      return;
    }

    var standard = authority === "county" ? county
      : authority === "necac"
        ? (function () { var a = getNecacPaymentStandard(DATA, zip, beds);
            return a == null ? null : { amount: a, estimated: false }; })()
        : getHudSafmr(DATA, zip, beds);
    if (!standard) {
      say(authority === "necac"
        ? "NECAC publishes through 6 bedrooms, so there is no " + beds + "-bedroom " +
          "figure to show here — and we won't pass off a smaller home's number as yours. " +
          "Ask your caseworker what NECAC allows for your voucher size."
        : "HUD's benchmark stops at 6 bedrooms, so there is no " + beds + "-bedroom " +
          "figure to show here — and we won't pass off a smaller home's number as yours. " +
          "Your housing authority sets larger sizes; ask your caseworker.");
      return;
    }
    var ps = standard.amount;
    var psLabel = authority === "county"
      ? "Payment standard (County Housing 2027 — Area " + standard.area + ")"
      : authority === "necac" ? "Payment standard (NECAC, St. Charles County)"
      : "HUD FY2027 SAFMR benchmark (not a payment standard)";

    var incomeRaw = el("s8-income").value.trim();
    var income = num("s8-income");
    var rentEntered = num("s8-rent");
    // No rent typed: show the home at the highest rent the standard carries
    // at the 30% basis (standard minus utility allowance), and say so.
    var rent = rentEntered > 0 ? rentEntered : Math.max(0, ps - ua);
    var c = calculateSection8({ paymentStandard: ps, utilityAllowance: ua,
      requestedRentToOwner: rent, tenantMonthlyIncome: income });
    var shareText = c.actualTenantSharePct === null
      ? "—" : c.actualTenantSharePct.toFixed(1) + "%";

    if (incomeRaw === "") {
      say((authority === "hudSafmr"
            ? "HUD's benchmark for a " + sizeWords(beds) + " home in " + zip + " is <strong>" +
              money(ps) + "</strong> — a benchmark, not a payment standard. "
            : "The payment standard for a " + sizeWords(beds) + " home in " + zip +
              (county ? " (County Housing Area " + county.area + ")" : "") +
              " is <strong>" + money(ps) + "</strong>. ") +
          (ua > 0
            ? "With the " + money(ua) + " utility allowance you checked above, that " +
              "leaves up to <strong>" + money(Math.max(0, ps - ua)) + "</strong> for the " +
              "rent itself at the 30% basis — check more utilities and the rent it can " +
              "cover goes down by the same amount. "
            : "That figure covers rent and utilities together, so utilities you check " +
              "above will lower the rent it can cover. ") +
          "Add your monthly income and we'll split it into your part and the housing " +
          "authority's part.");
      return;
    }
    say("");

    var html = "";
    if (authority === "hudSafmr") {
      html += '<p class="s8-status s8-warn"><strong>Benchmark only.</strong> Everything ' +
        "below is figured from HUD's raw FY2027 SAFMR for " + zip + ", not from a payment " +
        "standard any housing authority has adopted. It is not what you'll be paid. " +
        "Check the real standard with the authority that issued your voucher.</p>";
    }
    html += '<p class="s8-headline">' +
      (c.tenantRentPayment < 0
        ? "The housing authority would cover the whole rent and about <strong>" +
          money(Math.abs(c.tenantRentPayment)) + "</strong> a month would come back " +
          "toward your utilities"
        : "You would pay about <strong>" + money(c.tenantRentPayment) +
          "</strong> a month toward rent") +
      (rentEntered > 0 ? " on a " + money(rent) + " home"
        : " on a home renting at " + money(rent) +
          ", the most the standard carries at the 30% basis here") +
      (ua > 0 && c.tenantRentPayment >= 0 ? ", plus the utilities you pay yourself" : "") +
      ".</p>";

    // Rent-fits headline, same three states as Integrity.
    if (income === 0) {
      html += '<p class="s8-status">With no income entered, the housing authority ' +
        "portion is capped at the " + (authority === "hudSafmr" ? "benchmark" : "payment standard") +
        ". In real life most households have a minimum rent — your caseworker has " +
        "that number.</p>";
    } else if (c.status === "fits-at-30") {
      html += '<p class="s8-status s8-good"><strong>Rent fits inside the ' +
        (authority === "hudSafmr" ? "benchmark" : "payment standard") + ".</strong> Gross rent " +
        money(c.grossRent) + " is at or below the " + money(ps) + " figure, so your share " +
        "stays at the 30% basis (" + money(c.actualTenantShare) + ", " + shareText +
        " of income).</p>";
    } else if (c.status === "fits-above-standard") {
      html += '<p class="s8-status s8-warn"><strong>Rent fits — your share is ' + shareText +
        " of income.</strong> Gross rent " + money(c.grossRent) + " is " +
        money(c.grossRent - ps) + " over the " +
        (authority === "hudSafmr" ? "benchmark" : "standard") +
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

    // Say plainly what the utility checkboxes do in the state on screen.
    // In two of the three states a headline number is pinned by the rules,
    // and a toggle that moves nothing visible reads as broken.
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
        "the " + (authority === "hudSafmr" ? "benchmark" : "payment standard") +
        ", so the housing authority is already paying its most (" + money(c.hapPayment) +
        "). Checking sewer, trash, or any other utility can't bring more help — it " +
        "raises your total share below and lowers the rent that can be approved. " +
        "Uncheck a utility the landlord pays and you'll see that share come down, even " +
        "though the rent payment itself stays put.</p>";
    }

    html += row(c.tenantRentPayment < 0
      ? "Utility reimbursement to you" : "Your rent payment (rent − HAP)",
      money(Math.abs(c.tenantRentPayment)), true);
    html += row("Housing authority pays (HAP)", money(c.hapPayment), true);
    html += row("Your actual share, rent payment + utilities",
      money(c.actualTenantShare) + " · " + shareText + " of income", true);
    html += row("Rent", money(rent));
    html += row(psLabel, money(ps) + (standard.estimated ? " (estimated)" : ""));
    html += row("Utility allowance — credit for utilities you pay", money(ua));
    html += row("Gross rent (rent + utility allowance)", money(c.grossRent));
    html += row("Total Tenant Payment (TTP) at 30% of income", money(c.ttpAt30));
    html += row("40% initial lease-up cap — a ceiling, not a payment", money(c.leaseUpCapAt40));
    html += row(authority === "hudSafmr"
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

    if (standard.estimated) {
      html += '<p class="s8-status">HUD-method estimate: HUD does not publish ' + beds +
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
    out.innerHTML = html;
    out.hidden = false;
  }

  el("s8-authority").addEventListener("change", function () {
    fillZipList(el("s8-authority").value);
  });
  form.addEventListener("input", render);
  form.addEventListener("change", render);
  form.addEventListener("submit", function (e) { e.preventDefault(); render(); });
  // Arriving from a listing: ?zip=63074&beds=3&rent=1500. Land on the
  // authority that actually publishes the ZIP; an out-of-range size is not
  // silently priced as a smaller home.
  var q = new URLSearchParams(location.search);
  var qZip = q.get("zip");
  if (qZip) {
    el("s8-authority").value = DATA.COUNTY_ZIP_TO_AREA[qZip] !== undefined ? "county"
      : DATA.NECAC_PAYMENT_STANDARDS_BY_ZIP[qZip] ? "necac" : "hudSafmr";
    el("s8-zip").value = qZip;
  }
  if (q.get("rent")) el("s8-rent").value = q.get("rent");
  var qBeds = q.get("beds") ? Number(q.get("beds")) : undefined;
  if (qBeds !== undefined && Number.isInteger(qBeds) && qBeds >= 0 && qBeds <= 9) {
    el("s8-property-beds").value = String(qBeds);
    el("s8-voucher-beds").value = String(qBeds);
  }
  fillZipList(el("s8-authority").value);
  render();
})();
