// BFP public website — intake form submitter (Piece 9).
// Posts the site's forms (maintenance, sell-your-home, contact) to
// Ezzie's public intake endpoint, which files each submission into
// Ezzie Capture.
// The endpoint is public by design (allowlisted fields, rate-limited);
// no credential of any kind lives here.
(function () {
  var ENDPOINT =
    "https://hpuugxbrvdxdpnyeueyv.supabase.co/functions/v1/public_website_intake";

  function newSubmissionKey() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function wire(form) {
    var status = form.querySelector("[data-intake-status]");
    var button = form.querySelector("button[type=submit]");
    // One key per submission attempt (Ezzie line 579): kept across
    // retries so a double-click or a retry after a lost response
    // returns the standing receipt instead of filing a second one;
    // cleared only on a confirmed success, so the next message from
    // the same page is a new receipt.
    var submissionKey = null;
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (!submissionKey) submissionKey = newSubmissionKey();
      var payload = {
        form_kind: form.getAttribute("data-intake-form"),
        submission_key: submissionKey,
      };
      var data = new FormData(form);
      data.forEach(function (value, key) {
        if (typeof value === "string" && value.trim() !== "") {
          payload[key] = value;
        }
      });
      if (button) button.disabled = true;
      if (status) status.textContent = "Sending…";
      fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
        .then(function (res) {
          if (button) button.disabled = false;
          if (res.ok) {
            submissionKey = null;
            form.reset();
            if (status) {
              status.textContent =
                "Thank you — your message is in. We will follow up from here.";
            }
          } else if (res.status === 429) {
            if (status) {
              status.textContent =
                "Too many submissions in a short window — please wait a few minutes and try again.";
            }
          } else {
            if (status) {
              status.textContent =
                "That didn't go through. Please check the form and try again.";
            }
          }
        })
        .catch(function () {
          if (button) button.disabled = false;
          if (status) {
            status.textContent =
              "That didn't go through. Please check your connection and try again.";
          }
        });
    });
  }

  document.querySelectorAll("form[data-intake-form]").forEach(wire);
})();
