/* Bible tab: import versions, manage them, preview and project passages. */

let versionsCache = [];
let pendingPassage = null;
const pickedVerses = new Set();

async function loadVersions() {
  try {
    const data = await TPH.get("/api/bible/versions");
    versionsCache = data.versions;
    renderVersions();
  } catch (error) {
    fail(error);
  }
}

function renderVersions() {
  const host = qs("#version-list");
  const select = qs("#lookup-version");
  const current = select.value;

  if (!versionsCache.length) {
    host.innerHTML =
      '<div class="empty"><b>No Scripture imported yet.</b><br>Load an XML file above — Zefania, OSIS or TPH format.</div>';
  } else {
    host.innerHTML = versionsCache
      .map(
        (version) => `
      <div class="list-card" data-id="${version.id}" data-code="${esc(version.code)}">
        <span class="badge amber">${esc(version.code)}</span>
        <div class="grow">
          <h3>${esc(version.name)} ${version.is_default ? '<span class="badge green">default</span>' : ""}</h3>
          <div class="sub">${version.verse_count.toLocaleString()} verses · ${version.book_count} books · ${esc(version.source_format)} format</div>
        </div>
        <div class="card-ctrl">
          ${version.is_default ? "" : '<button class="btn small" data-act="default">Make default</button>'}
          <button class="btn small danger" data-act="delete">Remove</button>
        </div>
      </div>`
      )
      .join("");
  }

  select.innerHTML =
    '<option value="">default version</option>' +
    versionsCache
      .map((v) => `<option value="${esc(v.code)}">${esc(v.code)} — ${esc(v.name)}</option>`)
      .join("");
  select.value = current;
}

document.addEventListener("DOMContentLoaded", () => {
  loadVersions();

  /* ---- import ---------------------------------------------------------- */
  const importForm = qs("#bible-import");
  stopSubmit(importForm);
  importForm.addEventListener("submit", async () => {
    const fields = importForm.elements;
    const file = fields["file"].files[0];
    if (!file) return toast("Choose a XML file first.", "error");
    const extra = {};
    if (fields["code"].value.trim()) extra.code = fields["code"].value.trim();
    if (fields["name"].value.trim()) extra.name = fields["name"].value.trim();
    if (fields["replace"].checked) extra.replace = "true";
    try {
      const summary = await TPH.postFile("/api/bible/import", file, extra);
      toast(
        `${summary.version.code}: ${summary.verses.toLocaleString()} verses, ` +
          `${summary.books} books in ${summary.seconds}s (${summary.format})`
      );
      importForm.reset();
      loadVersions();
    } catch (error) {
      fail(error);
    }
  });

  /* ---- version actions -------------------------------------------------- */
  on("#version-list", "click", async (evt) => {
    const actionEl = evt.target.closest("[data-act]");
    const card = evt.target.closest(".list-card");
    if (!actionEl || !card) return;
    const id = Number(card.dataset.id);
    const action = actionEl.dataset.act;
    try {
      if (action === "default") {
        await TPH.post(`/api/bible/versions/${id}/default`);
        toast(`${card.dataset.code} is now the default version.`);
        loadVersions();
      }
      if (action === "delete") {
        if (!(await confirmBox(`Remove ${card.dataset.code} and all its verses?`))) return;
        await TPH.del(`/api/bible/versions/${id}`);
        toast("Version removed.");
        loadVersions();
      }
    } catch (error) {
      fail(error);
    }
  });

  /* ---- lookup preview ---------------------------------------------------- */
  const lookupForm = qs("#lookup-form");
  stopSubmit(lookupForm);
  lookupForm.addEventListener("submit", async () => {
    const fields = lookupForm.elements;
    const ref = fields["ref"].value.trim();
    if (!ref) return;
    try {
      const params = new URLSearchParams({
        ref,
        verses_per_slide: fields["verses_per_slide"].value,
      });
      if (fields["version"].value) params.set("version", fields["version"].value);
      const found = await TPH.get(`/api/bible/lookup?${params}`);
      pendingPassage = {
        reference: found.reference,
        version: fields["version"].value || null,
        verses_per_slide: Number(fields["verses_per_slide"].value),
      };
      const verses = found.groups.flatMap((group) => group.verses || []);
      const host = qs("#lookup-preview");
      host.innerHTML = `
        <div class="scripture-reader">
          <div class="reader-bar">
            <b>${esc(found.reference)}</b>
            <span class="badge">${esc(found.version.code)} · ${found.verse_count} verse(s) · ${found.groups.length} slide(s)</span>
          </div>
          <div class="reader-body">
            <aside class="verse-rail">
              ${verses
                .map(
                  (v) =>
                    `<button type="button" class="vnum-chip" data-v="${Number(v.verse)}">${v.verse}</button>`
                )
                .join("")}
            </aside>
            <div class="verse-list">
              ${verses
                .map(
                  (v) =>
                    `<div class="verse-row" data-v="${Number(v.verse)}"><span class="vnum">${v.verse}</span><span>${esc(v.text)}</span></div>`
                )
                .join("")}
            </div>
          </div>
          <div class="reader-foot">
            <button class="btn ghost" type="button" id="reader-clear">Clear</button>
            <span class="grow"></span>
            <button class="btn" type="button" id="reader-add">＋ Add to presentation</button>
            <button class="btn primary" type="button" id="reader-send">▶ Send to Output</button>
          </div>
        </div>`;
      pickedVerses.clear();
      const sync = () => {
        qsa(".vnum-chip", host).forEach((b) =>
          b.classList.toggle("active", pickedVerses.has(Number(b.dataset.v)))
        );
        qsa(".verse-row", host).forEach((r) =>
          r.classList.toggle("active", pickedVerses.has(Number(r.dataset.v)))
        );
      };
      qsa(".vnum-chip, .verse-row", host).forEach((node) =>
        node.addEventListener("click", () => {
          const n = Number(node.dataset.v);
          if (pickedVerses.has(n)) pickedVerses.delete(n);
          else pickedVerses.add(n);
          sync();
        })
      );
      const sendSelection = () => {
        /* one slide per original verse range, not one slide per verse */
        const slides = (found.groups || [])
          .map((group) => {
            const chosen = (group.verses || []).filter(
              (v) => !pickedVerses.size || pickedVerses.has(Number(v.verse))
            );
            return chosen.length
              ? {
                  title: found.reference,
                  reference: `${group.reference || found.reference}(${found.version.code})`,
                  text: "",
                  verses: chosen.map((v) => ({ verse: v.verse, text: v.text })),
                }
              : null;
          })
          .filter(Boolean);
        try {
          window.localStorage.setItem(
            "tph-scripture-selection",
            JSON.stringify({ reference: found.reference, version: found.version.code, slides })
          );
        } catch (e) { /* optional */ }
        window.location.href = "/present?kind=selection";
      };
      qs("#reader-clear", host).addEventListener("click", () => {
        pendingPassage = null;
        pickedVerses.clear();
        host.innerHTML = "";
        qs("#present-passage").hidden = true;
      });
      qs("#reader-add", host).addEventListener("click", sendSelection);
      qs("#reader-send", host).addEventListener("click", sendSelection);
      qs("#present-passage").hidden = true;
    } catch (error) {
      pendingPassage = null;
      qs("#present-passage").hidden = true;
      qs("#lookup-preview").innerHTML = "";
      fail(error);
    }
  });

  qs("#present-passage").addEventListener("click", () => {
    if (!pendingPassage) return;
    /* The Present page reads these and switches to the Scripture tab with the
       passage filled in — staged in Preview, for Go Live by hand. */
    const params = new URLSearchParams({
      kind: "scripture",
      ref: pendingPassage.reference,
      per: String(pendingPassage.verses_per_slide),
    });
    if (pendingPassage.version) params.set("version", pendingPassage.version);
    window.location.href = `/present?${params}`;
  });
});
