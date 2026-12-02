/* forms.js — v0.50.0: the public site's two forms, made real.
 *
 * Careers (#wf-form-Careers-Application, careers.html) and the
 * contact modal's multi-step form (#wf-form-Multi-form-23-Home-1,
 * on every page) POST to the TES sync endpoint's pre-auth form
 * actions (careerApply / contactSubmit, FORM_KEY-gated with a
 * honeypot trap). Bismark gets every submission by email
 * automatically — careers applications arrive with the resume
 * attached, and the file is also filed into the TESSA FILES
 * "resumes" Drive folder. No outside form service.
 *
 * UX is unchanged: on success the page shows the same .w-form-done
 * block the clone has always shown; on failure the form's own
 * .w-form-fail block. Step navigation of the multi-step form is
 * untouched — this file only owns the final submit.
 *
 * One quiet repair: the careers page has NO real file input — its
 * "File Upload" button links out to a Google Form. forms.js keeps
 * the button's exact look but points it at a real file picker, and
 * the chosen file rides along with the application. If the form
 * ever gains real <input type="file"> elements, they are used
 * instead (first = resume, second = extra file), in DOM order. */
(function () {
  var ENDPOINT = "https://script.google.com/macros/s/AKfycbwF6vA8NZbtkh2DX2OG77QMvk814-ayzmnmkvetkClBnZeRjFyYwCCpRNgYVfexO2igfQ/exec";
  var FORM_KEY = "tes-form-9d2kx7q4";
  var FILE_ACCEPT = ".pdf,.doc,.docx,.jpg,.jpeg,.png";

  function val(form, name) {
    var el = form.querySelector('[name="' + name + '"]');
    return el ? String(el.value || "").trim() : "";
  }

  function addHoneypot(form) {
    var hp = document.createElement("input");
    hp.type = "text";
    hp.name = "company_website";
    hp.tabIndex = -1;
    hp.autocomplete = "off";
    hp.setAttribute("aria-hidden", "true");
    hp.style.cssText = "position:absolute;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;";
    form.appendChild(hp);
    return hp;
  }

  function readFileB64(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () {
        var url = String(r.result || "");
        resolve(url.slice(url.indexOf(",") + 1));
      };
      r.onerror = function () { reject(new Error("could not read file")); };
      r.readAsDataURL(file);
    });
  }

  function post(payload) {
    return fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify(payload)
    }).then(function (resp) { return resp.json(); })
      .then(function (data) {
        if (!data || data.error) throw new Error((data && data.error) || "send failed");
        return data;
      });
  }

  function showDone(form) {
    var wrap = form.closest(".w-form");
    form.style.display = "none";
    if (wrap) {
      var fail = wrap.querySelector(".w-form-fail");
      if (fail) fail.style.display = "none";
      var done = wrap.querySelector(".w-form-done");
      if (done) done.style.display = "block";
    }
  }

  function showFail(form) {
    var wrap = form.closest(".w-form");
    var fail = wrap ? wrap.querySelector(".w-form-fail") : null;
    if (fail) { fail.style.display = "block"; return; }
    var note = form.querySelector(".tes-form-note");
    if (!note) {
      note = document.createElement("div");
      note.className = "tes-form-note";
      note.style.cssText = "margin-top:12px;color:#e06c5c;font-size:14px;";
      form.appendChild(note);
    }
    note.textContent = "Something went wrong sending the form — please try again, or email us directly.";
  }

  function setBusy(form, busy) {
    var btn = form.querySelector('input[type="submit"]');
    if (!btn) return;
    if (busy) {
      btn.disabled = true;
      btn.setAttribute("data-tes-label", btn.value);
      if (btn.getAttribute("data-wait")) btn.value = btn.getAttribute("data-wait");
    } else {
      btn.disabled = false;
      var label = btn.getAttribute("data-tes-label");
      if (label) btn.value = label;
    }
  }

  /* Fills the payload's file fields from up to two chosen Files. */
  function attachFiles(payload, files) {
    var chain = Promise.resolve();
    files.slice(0, 2).forEach(function (file, i) {
      chain = chain.then(function () {
        return readFileB64(file).then(function (b64) {
          var prefix = i === 0 ? "file" : "file2";
          payload[prefix + "Name"] = file.name;
          payload[prefix + "Mime"] = file.type || "application/octet-stream";
          payload[prefix + "B64"] = b64;
        });
      });
    });
    return chain;
  }

  function bindCareers() {
    var form = document.getElementById("wf-form-Careers-Application");
    if (!form || form.getAttribute("data-tes-bound")) return;
    form.setAttribute("data-tes-bound", "1");
    var hp = addHoneypot(form);

    var realInputs = Array.prototype.slice.call(form.querySelectorAll('input[type="file"]'));
    var picked = null;
    if (!realInputs.length) {
      // No real file input on the page: wire the "File Upload"
      // button (a Google Forms link) to a hidden picker instead.
      var picker = document.createElement("input");
      picker.type = "file";
      picker.accept = FILE_ACCEPT;
      picker.style.display = "none";
      form.appendChild(picker);
      var uploadLink = null;
      Array.prototype.forEach.call(form.querySelectorAll("a[href*='forms.gle']"), function (a) {
        if (!uploadLink) uploadLink = a;
      });
      if (uploadLink) {
        uploadLink.removeAttribute("target");
        uploadLink.addEventListener("click", function (e) { e.preventDefault(); picker.click(); });
        picker.addEventListener("change", function () {
          picked = picker.files && picker.files[0] ? picker.files[0] : null;
          if (picked) {
            var label = uploadLink.querySelector(".gold-text") || uploadLink;
            label.textContent = picked.name;
          }
        });
      }
    }

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      setBusy(form, true);
      var payload = {
        action: "careerApply",
        key: FORM_KEY,
        honeypot: hp.value,
        fields: {
          fullName: val(form, "Full-Name"),
          email: val(form, "Email"),
          phone: val(form, "Phone-Number"),
          city: val(form, "City"),
          state: val(form, "State"),
          zip: val(form, "ZIP"),
          position: val(form, "Position"),
          years: val(form, "Years-of-Experience"),
          willingness: val(form, "Willingess-to-Travel"),
          travelNote: val(form, "Willingness-to-Travel-Explanation"),
          additional: val(form, "Additional-information")
        }
      };
      var files = [];
      if (realInputs.length) {
        realInputs.forEach(function (input) {
          if (input.files && input.files[0]) files.push(input.files[0]);
        });
      } else if (picked) {
        files.push(picked);
      }
      attachFiles(payload, files).then(function () {
        return post(payload);
      }).then(function () {
        showDone(form);
      }).catch(function () {
        setBusy(form, false);
        showFail(form);
      });
    });
  }

  function bindContact() {
    var form = document.getElementById("wf-form-Multi-form-23-Home-1");
    if (!form || form.getAttribute("data-tes-bound")) return;
    form.setAttribute("data-tes-bound", "1");
    var hp = addHoneypot(form);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      setBusy(form, true);
      var services = [];
      Array.prototype.forEach.call(form.querySelectorAll('input[type="checkbox"]:checked'), function (cb) {
        services.push(cb.getAttribute("data-name") || cb.name);
      });
      post({
        action: "contactSubmit",
        key: FORM_KEY,
        honeypot: hp.value,
        fields: {
          clientName: val(form, "Client-Name"),
          email: val(form, "Client-Email"),
          phone: val(form, "Client-Phone-Number"),
          eventDates: val(form, "Event-Dates"),
          eventLocation: val(form, "Event-Location"),
          services: services,
          notes: val(form, "Special-Requests-Additional-Notes")
        }
      }).then(function () {
        showDone(form);
      }).catch(function () {
        setBusy(form, false);
        showFail(form);
      });
    });
  }

  function init() { bindCareers(); bindContact(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
