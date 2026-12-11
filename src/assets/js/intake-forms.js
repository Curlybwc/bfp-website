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
    // One key per submission CONTENT (Ezzie line 579; Codex P2 on
    // PR #7): kept across retries of the identical payload so a
    // double-click or a retry after a lost response returns the
    // standing receipt instead of filing a second one, but rotated
    // the moment the content changes — otherwise an edited retry
    // would ride the original key, the endpoint would return the
    // original receipt without filing the changed content, and the
    // page would report success for a message nobody received.
    // Cleared on a confirmed success, so the next message from the
    // same page is a new receipt.
    var submissionKey = null;
    var submissionSnapshot = null;
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var payload = { form_kind: form.getAttribute("data-intake-form") };
      var data = new FormData(form);
      data.forEach(function (value, key) {
        if (typeof value === "string" && value.trim() !== "") {
          payload[key] = value;
        }
      });
      var snapshot = JSON.stringify(
        Object.keys(payload)
          .sort()
          .map(function (key) {
            return [key, payload[key]];
          })
      );
      if (!submissionKey || snapshot !== submissionSnapshot) {
        submissionKey = newSubmissionKey();
        submissionSnapshot = snapshot;
      }
      payload.submission_key = submissionKey;
      var sentKey = submissionKey;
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
            // Only the attempt that succeeded clears the key: an
            // edited submission already in flight keeps its own.
            if (submissionKey === sentKey) {
              submissionKey = null;
              submissionSnapshot = null;
            }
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
