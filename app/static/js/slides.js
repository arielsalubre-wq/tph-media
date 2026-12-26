/* Slides library: the JPEGs a "design" PowerPoint import renders.

   They are Background rows with source="pptx", kept out of the normal
   background pickers because each picture already contains its own words.
   GET /api/backgrounds?source=pptx returns exactly these rows. */

let slidesCache = [];
const markedSlides = new Set();

async function loadSlides() {
  try {
    const data = await TPH.get("/api/backgrounds?source=pptx");
    slidesCache = sortedBackgrounds(data.backgrounds || []);
    const live = new Set(slidesCache.map((item) => item.id));
    for (const id of [...markedSlides]) if (!live.has(id)) markedSlides.delete(id);
    renderSlides();
  } catch (error) {
    fail(error);
  }
}

function slideCardHTML(item) {
  return `
    <div class="list-card" data-id="${item.id}">
      <label class="check small" title="Mark for deletion">
        <input type="checkbox" data-act="mark" ${markedSlides.has(item.id) ? "checked" : ""}
               aria-label="Mark ${esc(item.name)} for deletion">
      </label>
      <img class="thumb" src="${esc(item.url)}" alt="" loading="lazy" decoding="async">
      <div class="grow">
        <h3>${esc(item.name)}</h3>
        <div class="sub"><span class="badge">slide</span> ${esc(item.media_type)} · rendered from PowerPoint</div>
      </div>
    </div>`;
}

function syncSlideToolbar() {
  const bar = qs("#slide-toolbar");
  if (!bar) return;
  bar.hidden = markedSlides.size === 0;
  const count = qs("#slide-mark-count");
  if (count) {
    const n = markedSlides.size;
    count.textContent = `${n} slide${n === 1 ? "" : "s"} marked for deletion.`;
  }
}

function renderSlides() {
  const host = qs("#slide-list");
  if (!host) return;
  syncSlideToolbar();
  if (!slidesCache.length) {
    host.innerHTML =
      '<div class="empty"><b>No slides yet.</b><br>Import a PowerPoint in <i>Design</i> mode from the Service tab.</div>';
    return;
  }
  host.innerHTML = slidesCache.map(slideCardHTML).join("");
}

document.addEventListener("DOMContentLoaded", () => {
  /* Like the Backgrounds grid, nothing is fetched until the tab is opened.
     The rendered PowerPoint slides now sit under the Media tab. */
  document.addEventListener("tph:tab", (evt) => {
    if (evt.detail === "backgrounds") loadSlides();
  });
  const panel = qs("#tab-backgrounds");
  if (panel && panel.classList.contains("active")) loadSlides();

  const sort = qs("#slide-sort");
  if (sort) {
    sort.value = bgSort;
    sort.addEventListener("change", (evt) => {
      bgSort = evt.target.value;
      try { window.localStorage.setItem("tph-bg-sort", bgSort); }
      catch (error) { /* optional */ }
      slidesCache = sortedBackgrounds(slidesCache);
      renderSlides();
    });
  }

  qs("#slide-list").addEventListener("change", (evt) => {
    if (evt.target.dataset.act !== "mark") return;
    const card = evt.target.closest(".list-card");
    if (!card) return;
    const id = Number(card.dataset.id);
    if (evt.target.checked) markedSlides.add(id);
    else markedSlides.delete(id);
    syncSlideToolbar();
  });

  on("#slide-mark-all", "click", () => {
    slidesCache.forEach((item) => markedSlides.add(item.id));
    renderSlides();
  });
  on("#slide-mark-none", "click", () => {
    markedSlides.clear();
    renderSlides();
  });
  on("#slide-delete-marked", "click", async () => {
    const ids = [...markedSlides];
    if (!ids.length) return;
    if (!(await confirmBox(`Delete ${ids.length} slide${ids.length === 1 ? "" : "s"}?`))) return;
    const button = qs("#slide-delete-marked");
    button.disabled = true;
    button.textContent = "Deleting…";
    try {
      /* One request for the whole marked set: an already-deleted row is
         reported as missing instead of stopping the batch. */
      const result = await TPH.post("/api/backgrounds/bulk-delete", { ids });
      toast(`Deleted ${result.deleted} slide(s)${result.missing ? ` · ${result.missing} already gone` : ""}.`);
      markedSlides.clear();
      await loadSlides();
    } catch (error) {
      fail(error);
    } finally {
      button.disabled = false;
      button.textContent = "Delete marked";
    }
  });
});
