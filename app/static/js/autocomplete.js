/* Scripture reference autocomplete — suggest the next letters or words
   while the operator types a reference, on every reference field.

   Phases:
     "ro"      → book names starting with what's typed
     "John "   → chapter numbers for that book
     "John 1"  → chapters whose number starts with the digits typed
     "John 3:" → stop (past the useful range)

   Pick with the mouse, ↑/↓ + Enter, or Tab (top match). While the list is
   open the top match is also ghost-completed inline: the remainder sits
   selected in the input, so the next keystroke replaces it — typing "ro"
   shows "ro|mans" with Romans highlighted in the list.

   Picking never ends the edit: a book becomes "Romans " and the chapter list
   opens straight away; a chapter becomes "Romans 8:" ready for the verse.
   The text stays fully editable, and Enter on an already-complete chapter
   ("Romans 8") runs the search instead of re-accepting it. */

let acBooks = null;

async function acLoadBooks() {
  if (!acBooks) {
    try {
      const data = await TPH.get("/api/bible/books");
      acBooks = data.books || [];
    } catch (error) {
      acBooks = [];
    }
  }
  return acBooks;
}

function attachScriptureAutocomplete(input) {
  if (!input || input.dataset.acAttached) return; /* never attach twice */
  input.dataset.acAttached = "1";
  input.setAttribute("autocomplete", "off"); /* no browser history list on top of ours */
  acLoadBooks(); /* warm the cache before the first keystroke */

  /* fields inside dialogs disappear when the dialog closes: sweep the menus
     they left behind */
  document.querySelectorAll(".ac-menu").forEach((old) => {
    if (old._owner && !old._owner.isConnected) old.remove();
  });

  const menu = document.createElement("div");
  menu.className = "ac-menu";
  menu._owner = input;
  menu.hidden = true;
  document.body.appendChild(menu);

  let items = [];
  let active = -1;
  let raw = ""; /* what the user actually typed, pre-ghost */

  const close = () => {
    menu.hidden = true;
    items = [];
    active = -1;
  };

  const position = () => {
    const rect = input.getBoundingClientRect();
    menu.style.left = `${rect.left}px`;
    menu.style.top = `${rect.bottom + 4}px`;
    menu.style.minWidth = "120px"; /* compact: as wide as its longest suggestion */
  };

  const isBookName = (value) =>
    (acBooks || []).some((b) => b.name.toLowerCase() === String(value).trim().toLowerCase());

  /* Fill the picked suggestion and keep the field editable: a book gets a
     trailing space (and its chapter list opens), a chapter gets ":" so the
     verse can be typed. */
  const accept = (value) => {
    const isBook = (acBooks || []).some((b) => b.name === value);
    input.value = isBook ? `${value} ` : `${value}:`;
    raw = input.value;
    input.focus();
    try {
      input.setSelectionRange(raw.length, raw.length);
    } catch (error) {
      /* inputs that don't allow selection — caret already at the end */
    }
    items = suggest(raw); /* chapters after a book; nothing after "3:" */
    if (items.length) {
      active = 0;
      render();
    } else {
      close();
    }
  };

  const showGhost = (top) => {
    if (!top.toLowerCase().startsWith(raw.toLowerCase())) return;
    if (top.length <= raw.length) return;
    input.value = raw + top.slice(raw.length);
    try {
      input.setSelectionRange(raw.length, top.length);
    } catch (error) {
      /* inputs that don't allow selection — skip the ghost */
    }
  };

  const render = () => {
    menu.innerHTML = items
      .map(
        (item, index) =>
          `<div class="ac-item${index === active ? " active" : ""}" data-i="${index}">${esc(item)}</div>`
      )
      .join("");
    position();
    menu.hidden = false;
  };

  function suggest(typed) {
    if (!acBooks || !typed.trim()) return [];
    const lower = typed.replace(/\s+/g, " ").trimStart().toLowerCase();

    /* phase 2/3 — a complete book name followed by a space: suggest chapters.
       Longest name wins so "1 John" beats "John" for numbered books. */
    const book = acBooks
      .filter((b) => lower.startsWith(b.name.toLowerCase() + " "))
      .sort((a, b) => b.name.length - a.name.length)[0];

    if (book) {
      const rest = lower.slice(book.name.length + 1);
      /* "3:16" etc. — past the useful range */
      if (!/^\d*$/.test(rest)) return [];
      const chapters = [];
      for (let n = 1; n <= book.chapters; n += 1) chapters.push(String(n));
      return (rest ? chapters.filter((c) => c.startsWith(rest)) : chapters.slice(0, 10))
        .slice(0, 8)
        .map((c) => `${book.name} ${c}`);
    }

    /* phase 1 — still typing the book name ("1", "1 jo", "song", "ro") */
    return acBooks
      .filter((b) => b.name.toLowerCase().startsWith(lower))
      .map((b) => b.name)
      .slice(0, 8);
  }

  const onInput = (evt) => {
    /* deleting must never re-add the ghost, or Backspace appears to do nothing */
    const deleting = !!(evt && evt.inputType && evt.inputType.startsWith("delete"));
    /* what the user means = text before the caret (the ghost sits after it) */
    const caret = input.selectionStart;
    raw = input.value.slice(0, caret === null ? input.value.length : caret);
    items = suggest(raw);
    if (!items.length) {
      close();
      return;
    }
    active = 0;
    render();
    if (!deleting) showGhost(items[0]);
  };

  input.addEventListener("input", onInput);
  input.addEventListener("keydown", (evt) => {
    /* Backspace while a ghost is showing: drop the ghost AND the last typed
       letter in one press, so holding Backspace keeps deleting */
    if (
      evt.key === "Backspace" &&
      !menu.hidden &&
      input.selectionStart !== input.selectionEnd &&
      input.selectionEnd === input.value.length
    ) {
      evt.preventDefault();
      input.value = raw.slice(0, -1);
      onInput({ inputType: "deleteContentBackward" });
      return;
    }
    if (menu.hidden) return;
    if (evt.key === "ArrowDown" || evt.key === "ArrowUp") {
      evt.preventDefault();
      const delta = evt.key === "ArrowDown" ? 1 : -1;
      active = (active + delta + items.length) % items.length;
      render();
      if (active === 0) showGhost(items[0]);
      else input.value = raw; /* highlight elsewhere: drop the inline ghost */
    } else if (evt.key === "Enter" || evt.key === "Tab") {
      /* Enter on a chapter that is already typed in full means "search":
         let the form submit instead of re-accepting the suggestion. */
      const typed = input.value.trim().toLowerCase();
      const alreadyFull =
        evt.key === "Enter" &&
        !isBookName(typed) &&
        input.selectionStart === input.selectionEnd &&
        !!items[active] &&
        items[active].toLowerCase() === typed;
      if (alreadyFull) {
        close(); /* no preventDefault — the lookup runs */
      } else if (active >= 0 && items[active]) {
        evt.preventDefault();
        accept(items[active]);
      } else {
        close();
      }
    } else if (evt.key === "Escape") {
      evt.preventDefault();
      input.value = raw; /* drop the ghost */
      close();
    } else if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(evt.key)) {
      input.value = raw; /* caret movement cancels the ghost cleanly */
      close();
    }
  });

  input.addEventListener("blur", () => {
    /* the completed word stays in the value — normalize its case */
    if (items.length && input.value.toLowerCase() === items[0].toLowerCase()) {
      input.value = items[0];
    }
    close();
  });

  menu.addEventListener("mousedown", (evt) => {
    evt.preventDefault(); /* keep focus (and the ghost) in the input */
    const item = evt.target.closest(".ac-item");
    if (item) accept(items[Number(item.dataset.i)]);
  });
  menu.addEventListener("mouseover", (evt) => {
    const item = evt.target.closest(".ac-item");
    if (!item) return;
    active = Number(item.dataset.i);
    menu.querySelectorAll(".ac-item").forEach((node, index) => {
      node.classList.toggle("active", index === active);
    });
  });

  const reposition = () => {
    if (!input.isConnected) {
      /* the dialog holding this field is gone: clean up after it */
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
      menu.remove();
      return;
    }
    if (!menu.hidden) position();
  };
  window.addEventListener("scroll", reposition, true);
  window.addEventListener("resize", reposition);
}

document.addEventListener("DOMContentLoaded", () => {
  const lookupRef = document.querySelector('#lookup-form input[name="ref"]');
  if (lookupRef) attachScriptureAutocomplete(lookupRef);
  const liveRef = document.querySelector("#scripture-ref");
  if (liveRef) attachScriptureAutocomplete(liveRef);
});
