// Section 8 rent calculator — tenant-facing duplicate of the Integrity
// Realty STL portal calculator (src/components/portal/Section8Calculator.tsx
// at origin/main 1f5fc23, ported 2026-12-10 at Jen's direction).
// Same tables (section8-data.js), same formulas, line for line. Labels and
// result order are reframed for a tenant: your payment first. Investor-only
// inputs (property address, five Rentometer comps, highest comp) are dropped;
// no calculation is dropped and no new cap or rule is added.
// Client-side only: nothing typed here is stored or sent anywhere.
(function () {
  "use strict";
  var DATA = (typeof window !== "undefined" && window.S8_DATA) || null;

  // --- Table reads, as in stlZipData.ts -----------------------------------
  // One deliberate difference: the Integrity getFmr clamps 6BR down to the
  // 5BR figure silently. Here a bedroom count the table lacks returns null
  // and the page says so, instead of showing a smaller home's number.
  function getFmr(data, zip, bedrooms) {
    var arr = data.FMR_BY_ZIP[zip];
    if (!arr || bedrooms < 0 || bedrooms > 5) return null;
    return arr[bedrooms] != null ? arr[bedrooms] : null;
  }
  function getNecacPaymentStandard(data, zip, bedrooms) {
    var arr = data.NECAC_PAYMENT_STANDARDS_BY_ZIP[zip];
    if (!arr || bedrooms < 0 || bedrooms > 6) return null;
    return arr[bedrooms] != null ? arr[bedrooms] : null;
  }

  // 2027 HASLC Single Family Detached utility allowance: tenant-paid items only.
  function utilityAllowance(data, effectiveBeds, u) {
    var B = data.UTILITY_BREAKDOWN;
    var i = Math.min(Math.max(effectiveBeds, 0), 6);
    var ua = 0;
    if (u.heating === "naturalGas") ua += B.heatingNaturalGas[i];
    if (u.heating === "electric") ua += B.heatingElectric[i];
    if (u.cooking === "naturalGas") ua += B.cookingNaturalGas[i];
    if (u.cooking === "electric") ua += B.cookingElectric[i];
    if (u.waterHeating === "naturalGas") ua += B.waterHeatingNaturalGas[i];
    if (u.waterHeating === "electric") ua += B.waterHeatingElectric[i];
    if (u.water === "city") ua += B.waterCity[i];
    if (u.water === "county") ua += B.waterCounty[i];
    if (u.otherElectric) ua += B.otherElectric[i];
    if (u.sewer) ua += B.sewer[i];
    if (u.trash) ua += B.trash[i];
    if (u.range) ua += B.range[i];
    if (u.refrigerator) ua += B.refrigerator[i];
    return ua;
  }

  // --- Core calculations, identical to the Integrity calculator ----------
  function calculate(paymentStandard, ua, tenantMonthlyIncome, requestedRentToOwner) {
    var baseRentToOwner = Math.max(0, paymentStandard - ua);
    var minimumIncomeNeeded = requestedRentToOwner <= baseRentToOwner
      ? 0
      : (requestedRentToOwner - baseRentToOwner) / 0.10;
    var incomeDifference = tenantMonthlyIncome - minimumIncomeNeeded;
    var ttpAt30 = tenantMonthlyIncome * 0.30;
    var ttpAt40 = tenantMonthlyIncome * 0.40;
    var tenantRentPortionAt30 = Math.max(0, ttpAt30 - ua);
    var tenantRentPortionAt40 = Math.max(0, ttpAt40 - ua);
    var maximumSubsidy = Math.max(0, paymentStandard - ttpAt30);
    var grossRentFromRRO = requestedRentToOwner + ua;
    var hapPayment = Math.max(0, Math.min(maximumSubsidy, grossRentFromRRO - ttpAt30));
    var totalAllowableGRAt30 = paymentStandard;
    var rentToOwnerAt30 = baseRentToOwner;
    var totalAllowableGRAt40 = paymentStandard + (tenantMonthlyIncome * 0.10);
    var maxRentToOwnerAt40 = Math.max(0, totalAllowableGRAt40 - ua);
    return {
      paymentStandard: paymentStandard,
      utilityAllowance: ua,
      requestedRentToOwner: requestedRentToOwner,
      baseRentToOwner: baseRentToOwner,
      minimumIncomeNeeded: minimumIncomeNeeded,
      incomeDifference: incomeDifference,
      ttpAt30: ttpAt30,
      ttpAt40: ttpAt40,
      tenantRentPortionAt30: tenantRentPortionAt30,
      tenantRentPortionAt40: tenantRentPortionAt40,
      maximumSubsidy: maximumSubsidy,
      hapPayment: hapPayment,
      // The tenant's rent payment for THIS rent: rent minus what the housing
      // authority pays. Arithmetic on the two figures above, not new math.
      tenantRentPayment: Math.max(0, requestedRentToOwner - hapPayment),
      totalAllowableGRAt30: totalAllowableGRAt30,
      totalAllowableGRAt40: totalAllowableGRAt40,
      rentToOwnerAt30: rentToOwnerAt30,
      maxRentToOwnerAt40: maxRentToOwnerAt40,
      grossRentFromRRO: grossRentFromRRO,
      covers30: rentToOwnerAt30 >= requestedRentToOwner,
      covers40: maxRentToOwnerAt40 >= requestedRentToOwner
    };
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { getFmr: getFmr, getNecacPaymentStandard: getNecacPaymentStandard,
      utilityAllowance: utilityAllowance, calculate: calculate };
  }
  if (typeof document === "undefined" || !DATA) return;

  var form = document.getElementById("s8-form");
  if (!form) return;
  var out = document.getElementById("s8-results");
  var note = document.getElementById("s8-note");
  var necacNote = document.getElementById("s8-necac-note");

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

  function render() {
    var authority = el("s8-authority").value;
    necacNote.hidden = authority !== "necac";
    var zip = el("s8-zip").value.trim();
    var propertyBeds = Number(el("s8-property-beds").value);
    var voucherBeds = Number(el("s8-voucher-beds").value);
    var beds = Math.min(propertyBeds, voucherBeds);
    el("s8-effective").textContent = beds === 0 ? "Studio" : beds + " bedroom";
    out.hidden = true;

    if (!zip) { say("Enter the ZIP code of the home to start."); return; }
    if (!/^\d{5}$/.test(zip)) { say("A ZIP code is 5 numbers — for example, 63074."); return; }

    var table = authority === "necac" ? DATA.NECAC_PAYMENT_STANDARDS_BY_ZIP : DATA.FMR_BY_ZIP;
    if (!table[zip]) {
      say(authority === "necac"
        ? "NECAC's published standards cover 9 St. Charles County ZIP codes: " +
          Object.keys(table).sort().join(", ") + ". " + zip + " is not one of them — " +
          "if your voucher is with County Housing, pick County Housing above."
        : "We don't have a payment standard for " + zip + ". This calculator covers " +
          Object.keys(table).length + " ZIP codes in the greater St. Louis area, on both " +
          "sides of the river. We won't guess from a nearby ZIP — your caseworker can " +
          "give you the exact standard for " + zip + ".");
      return;
    }
    var ps = authority === "necac"
      ? getNecacPaymentStandard(DATA, zip, beds)
      : getFmr(DATA, zip, beds);
    if (ps == null) {
      say("The published table for " + zip + " stops at 5 bedrooms, so we can't " +
        "calculate a " + beds + "-bedroom standard here. Your housing authority " +
        "sets larger sizes case by case — ask your caseworker.");
      return;
    }

    var incomeRaw = el("s8-income").value.trim();
    var income = num("s8-income");
    var ua = utilityAllowance(DATA, beds, {
      heating: el("s8-heating").value, cooking: el("s8-cooking").value,
      waterHeating: el("s8-water-heating").value, water: el("s8-water").value,
      otherElectric: el("s8-other-electric").checked, sewer: el("s8-sewer").checked,
      trash: el("s8-trash").checked, range: el("s8-range").checked,
      refrigerator: el("s8-refrigerator").checked
    });
    var rentEntered = num("s8-rent");
    // No rent typed: show the home at the highest rent covered at 30% of
    // income (payment standard minus utility allowance), and say so.
    var rent = rentEntered > 0 ? rentEntered : Math.max(0, ps - ua);
    var c = calculate(ps, ua, income, rent);

    if (incomeRaw === "") {
      say("The payment standard for a " + (beds === 0 ? "studio" : beds + "-bedroom") +
        " home in " + zip + " is <strong>" + money(ps) + "</strong>. Add your monthly " +
        "income and we'll split it into your part and the housing authority's part.");
      return;
    }
    say("");

    var psLabel = authority === "necac"
      ? "Payment standard (NECAC, St. Charles County)"
      : "Payment standard (SAFMR, FY2027)";
    var html = "";
    html += '<p class="s8-headline">You would pay about <strong>' + money(c.tenantRentPayment) +
      "</strong> a month toward rent" +
      (rentEntered > 0 ? " on a " + money(rent) + " home" :
        " on a home renting at " + money(rent) + ", the most covered at 30% of income here") +
      (ua > 0 ? ", plus the utilities you pay yourself" : "") + ".</p>";
    html += row("Your rent payment", money(c.tenantRentPayment), true);
    html += row("Housing authority pays (HAP)", money(c.hapPayment), true);
    html += row("Rent", money(rent));
    html += row(psLabel, money(ps));
    html += row("Utility allowance — credit for utilities you pay", money(ua));
    html += row("Gross rent (rent + utility allowance)", money(c.grossRentFromRRO));
    html += row("30% of your monthly income, rent and utilities together", money(c.ttpAt30));
    html += row("Your rent portion at 30% of income", money(c.tenantRentPortionAt30));
    html += row("Highest rent covered at 30% of income", money(c.rentToOwnerAt30));
    html += row("Highest rent at the 40% move-in limit", money(c.maxRentToOwnerAt40));
    if (c.minimumIncomeNeeded > 0) {
      html += row("Monthly income needed for this rent", money(c.minimumIncomeNeeded));
    }

    if (income === 0) {
      html += '<p class="s8-status">With no income entered, the housing authority ' +
        "portion is capped at the payment standard. In real life most households " +
        "have a minimum rent — your caseworker has that number.</p>";
    } else if (c.covers30) {
      html += '<p class="s8-status s8-good">This rent fits inside the payment ' +
        "standard, so your part stays at the normal 30% of income, rent and " +
        "utilities together.</p>";
    } else if (c.covers40) {
      html += '<p class="s8-status s8-warn">This rent is above the payment ' +
        "standard. The housing authority still pays up to its cap and you cover " +
        "the difference, which puts you above 30% of income — allowed at move-in " +
        "only up to 40%.</p>";
    } else {
      html += '<p class="s8-status s8-bad">This rent is above what the voucher ' +
        "can cover at your income: even at the 40% move-in limit, the most rent " +
        "here is " + money(c.maxRentToOwnerAt40) + ". A lower rent, or a ZIP code " +
        "with a higher payment standard, is what changes this.</p>";
    }
    if (c.hapPayment > rent) {
      html += '<p class="s8-status">The housing authority figure is higher than ' +
        "the rent because at this income the utility allowance is more than your " +
        "30% share — the difference usually comes back to the household as a " +
        "utility reimbursement. Your authority confirms how they pay it.</p>";
    }
    if (beds === 5 && authority !== "necac") {
      html += '<p class="s8-status">HUD publishes through 4 bedrooms; the ' +
        "5-bedroom standard here is estimated at 1.15 times the 4-bedroom " +
        "figure, the usual HUD convention. Your authority's own 5-bedroom " +
        "number controls.</p>";
    }
    out.innerHTML = html;
    out.hidden = false;
  }

  form.addEventListener("input", render);
  form.addEventListener("change", render);
  form.addEventListener("submit", function (e) { e.preventDefault(); render(); });
  // Arriving from a listing: ?zip=63074&beds=3&rent=1500
  var q = new URLSearchParams(location.search);
  if (q.get("zip")) el("s8-zip").value = q.get("zip");
  if (q.get("rent")) el("s8-rent").value = q.get("rent");
  if (q.get("beds")) { el("s8-property-beds").value = q.get("beds"); el("s8-voucher-beds").value = q.get("beds"); }
  render();
})();
