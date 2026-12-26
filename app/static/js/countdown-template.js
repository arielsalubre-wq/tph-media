/* The countdown studio markup behind "Add a countdown" / the Timer source
   button. It used to sit inline in present.html; it lives here so both
   pages that open that dialog — the control screen and the Library's source
   bar — read exactly the same copy (present.js addCountdownDialog looks for
   #countdown-template).

   The markup holds no backticks, dollar-brace sequences or backslashes, so
   a plain template literal carries it safely — keep it that way. */
(function () {
  if (document.getElementById("countdown-template")) return;
  const template = document.createElement("template");
  template.id = "countdown-template";
  template.innerHTML = `
    <div class="cd-studio">
      <!-- LEFT: settings -->
      <div class="cd-settings">
        <div class="cd-tabs" role="tablist">
          <button type="button" class="cd-tab active" data-cd-tab="timer">
            <svg class="cd-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12M6 21h12M7 3c0 4 5 5 5 9s-5 5-5 9M17 3c0 4-5 5-5 9s5 5 5 9"/></svg>
            Timer
          </button>
          <button type="button" class="cd-tab" data-cd-tab="text">
            <svg class="cd-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/></svg>
            Text
          </button>
          <button type="button" class="cd-tab" data-cd-tab="design">
            <svg class="cd-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 21 9-9"/><path d="M14.5 3.5 16 6l2.5 1.5L16 9l-1.5 2.5L13 9l-2.5-1.5L13 6z"/><path d="M14 14.5 15 17l2.5 1L15 19l-1 2.5L13 19l-2.5-1L13 17z"/></svg>
            Design
            <span class="cd-pro">Pro</span>
          </button>
          <button type="button" class="cd-tab" data-cd-tab="bg">
            <svg class="cd-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="7.5" cy="11" r="1" fill="currentColor" stroke="none"/><circle cx="10" cy="7.5" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="7.5" r="1" fill="currentColor" stroke="none"/><circle cx="17" cy="11" r="1" fill="currentColor" stroke="none"/></svg>
            Background
          </button>
        </div>

        <!-- ---------------- TIMER ---------------- -->
        <section class="cd-pane cd-pane-timer" data-cd-pane="timer">
          <div class="cd-label">TIMER MODE</div>
          <div class="cd-seg cd-mode-seg" id="cd-mode-seg">
            <button type="button" class="active" data-cd-mode="down">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12M6 21h12M7 3c0 4 5 5 5 9s-5 5-5 9M17 3c0 4-5 5-5 9s5 5 5 9"/></svg>
              Duration
            </button>
            <button type="button" data-cd-mode="target">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/></svg>
              Target Time
            </button>
            <button type="button" data-cd-mode="now">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
              Current Time
            </button>
          </div>
          <p class="cd-info">
            <svg class="cd-info-ic" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>
            <span id="cd-mode-hint">Counts down a set length of time.</span>
          </p>

          <div class="cd-target-block" id="cd-target-row" hidden>
            <div class="cd-label cd-gap">COUNT DOWN TO</div>
            <label class="cd-time-field">
              <input id="cd-target-time" class="cd-input" type="time" value="13:00" aria-label="Target time">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
            </label>
          </div>

          <div class="cd-duration-block">
            <div class="cd-label cd-gap">DURATION</div>
            <div class="cd-duration">
              <input id="cd-min" class="cd-num" type="number" min="0" max="999" value="5" aria-label="Minutes">
              <span class="cd-unit">min</span>
              <span class="cd-colon">:</span>
              <input id="cd-sec" class="cd-num" type="number" min="0" max="59" value="0" aria-label="Seconds">
              <span class="cd-unit">sec</span>
            </div>
            <div class="cd-presets">
              <button type="button" data-cd-preset="60">1m</button>
              <button type="button" data-cd-preset="180">3m</button>
              <button type="button" class="active" data-cd-preset="300">5m</button>
              <button type="button" data-cd-preset="600">10m</button>
              <button type="button" data-cd-preset="900">15m</button>
              <button type="button" data-cd-preset="1800">30m</button>
            </div>
          </div>

          <div class="cd-overtime" id="cd-overtime-row">
            <div class="cd-overtime-txt">
              <div class="cd-overtime-title">Continue past 0:00 (overtime)</div>
              <div class="cd-overtime-sub">When the timer reaches zero, keep counting up in red so the speaker can see how far they've gone over.</div>
            </div>
            <label class="cd-toggle">
              <input type="checkbox" id="cd-overtime">
              <span></span>
            </label>
          </div>

          <div class="cd-overtime cd-overtime-alt" id="cd-hide-zero-row">
            <div class="cd-overtime-txt">
              <div class="cd-overtime-title">Hide when it reaches 0:00</div>
              <div class="cd-overtime-sub">Take the countdown off the screens the moment it hits zero instead of leaving 0:00 on display.</div>
            </div>
            <label class="cd-toggle">
              <input type="checkbox" id="cd-hide-zero">
              <span></span>
            </label>
          </div>

          <div class="cd-divider"></div>

          <div class="cd-label">SHOW ON</div>
          <div class="cd-seg" id="cd-show-seg">
            <button type="button" class="active" data-cd-show="both">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="12" height="9" rx="1.5"/><path d="M5 16h6"/><rect x="11" y="8" width="11" height="8" rx="1.5"/><path d="M14 20h5"/></svg>
              Both
            </button>
            <button type="button" data-cd-show="main">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
              Main Output
            </button>
            <button type="button" data-cd-show="stage">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="11" rx="1.5"/><path d="M2 19h20l-2-4H4z"/></svg>
              Stage Display
            </button>
          </div>
          <div class="cd-info" id="cd-show-info">
            <svg class="cd-info-ic" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>
            <span>Countdown shown on all connected displays</span>
          </div>

          <!-- The two window switches the SHOW ON segment drives stay in the
               DOM so the studio's state and every older reader keep working. -->
          <label class="cd-hidden"><input type="checkbox" id="cd-show" checked></label>
          <label class="cd-hidden"><input type="checkbox" id="cd-stage"></label>
        </section>

        <!-- ---------------- TEXT ---------------- -->
        <section class="cd-pane cd-pane-text" data-cd-pane="text" hidden>
          <div class="cd-label">TITLE</div>
          <input id="cd-label" class="cd-input" maxlength="60" value="The service is about to start" autocomplete="off">
          <div class="cd-label cd-gap">SUBTEXT <span class="cd-optional">OPTIONAL</span></div>
          <input id="cd-subtext" class="cd-input" maxlength="80" placeholder="Please take your seats" autocomplete="off">
          <div class="cd-divider"></div>
          <div class="cd-label">FONT SIZES</div>
          <div class="cd-fontsizes">
            <div class="cd-fs">
              <div class="cd-slider-head"><label>Title</label><span id="cd-title-size-v">67px</span></div>
              <input id="cd-title-size" class="cd-range" type="range" min="12" max="180" value="67">
            </div>
            <div class="cd-fs">
              <div class="cd-slider-head"><label>Time</label><span id="cd-size-v">307px</span></div>
              <input id="cd-size-slider" class="cd-range" type="range" min="80" max="600" step="1" value="307">
            </div>
            <div class="cd-fs">
              <div class="cd-slider-head"><label>Subtext</label><span id="cd-sub-size-v">42px</span></div>
              <input id="cd-sub-size" class="cd-range" type="range" min="12" max="180" value="42">
            </div>
          </div>
        </section>

        <!-- ---------------- DESIGN ---------------- -->
        <section class="cd-pane cd-pane-design" data-cd-pane="design" hidden>
          <div class="cd-label">TEMPLATE</div>
          <div class="cd-row">
            <select id="cd-template" class="cd-input"><option value="">Select a template</option></select>
            <button type="button" class="cd-sq danger" id="cd-template-delete" title="Delete template">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>
            </button>
          </div>
          <div class="cd-row cd-gap-sm">
            <input id="cd-template-name" class="cd-input" maxlength="48" placeholder="Template name" autocomplete="off">
            <button type="button" class="cd-save" id="cd-template-save">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 14h8v7H8z"/></svg>
              Save as new
            </button>
          </div>
          <div class="cd-note" id="cd-template-hint">No saved countdown templates yet.</div>

          <div class="cd-divider"></div>

          <div class="cd-label">EDITING</div>
          <div class="cd-seg cd-editing-seg">
            <button type="button" data-cd-edit="title">Title</button>
            <button type="button" class="active" data-cd-edit="time">Time</button>
            <button type="button" data-cd-edit="subtitle">Subtext</button>
          </div>
          <p class="cd-info">
            <svg class="cd-info-ic" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>
            <span>Or click the title, time or subtext on the preview.</span>
          </p>

          <div class="cd-edit-card">
            <div class="cd-edit-title">Title</div>

            <div class="cd-field-label">Font Family</div>
            <select id="cd-design-font" class="cd-input">
              <option value="">Default font</option>
            </select>

            <div class="cd-fs">
              <div class="cd-slider-head"><label>Text size</label><span id="cd-design-size-v">307px</span></div>
              <input id="cd-design-size" class="cd-range" type="range" min="80" max="600" value="307">
            </div>

            <div class="cd-triple">
              <div class="cd-fs">
                <div class="cd-slider-head"><label>Text spacing</label><span id="cd-spacing-v">0.32em</span></div>
                <input id="cd-spacing" class="cd-range" type="range" min="-100" max="200" value="32">
              </div>
              <div class="cd-fs">
                <div class="cd-slider-head"><label>Top spacing</label><span id="cd-top-spacing-v">-0.20em</span></div>
                <input id="cd-top-spacing" class="cd-range" type="range" min="-100" max="200" value="-20">
              </div>
              <div class="cd-fs">
                <div class="cd-slider-head"><label>Bottom spacing</label><span id="cd-bottom-spacing-v">-0.05em</span></div>
                <input id="cd-bottom-spacing" class="cd-range" type="range" min="-100" max="200" value="-5">
              </div>
            </div>

            <div class="cd-field-label">Text Color</div>
            <div class="cd-swatches" id="cd-swatches">
              <span class="cd-current" id="cd-text-color-dot"></span>
              <span class="cd-hex" id="cd-text-color-hex">#ffffff</span>
              <button type="button" class="cd-swatch" data-color="#ffffff" style="--sw:#ffffff" title="#ffffff"></button>
              <button type="button" class="cd-swatch" data-color="#000000" style="--sw:#000000" title="#000000"></button>
              <button type="button" class="cd-swatch" data-color="#9ca3af" style="--sw:#9ca3af" title="#9ca3af"></button>
              <button type="button" class="cd-swatch" data-color="#f5f5f5" style="--sw:#f5f5f5" title="#f5f5f5"></button>
              <button type="button" class="cd-swatch" data-color="#facc15" style="--sw:#facc15" title="#facc15"></button>
              <button type="button" class="cd-swatch" data-color="#fb923c" style="--sw:#fb923c" title="#fb923c"></button>
              <button type="button" class="cd-swatch" data-color="#ef4444" style="--sw:#ef4444" title="#ef4444"></button>
              <button type="button" class="cd-swatch" data-color="#4ade80" style="--sw:#4ade80" title="#4ade80"></button>
              <button type="button" class="cd-swatch" data-color="#22d3ee" style="--sw:#22d3ee" title="#22d3ee"></button>
              <button type="button" class="cd-swatch" data-color="#3b82f6" style="--sw:#3b82f6" title="#3b82f6"></button>
              <button type="button" class="cd-swatch" data-color="#a855f7" style="--sw:#a855f7" title="#a855f7"></button>
              <label class="cd-swatch cd-add-swatch" title="Custom color">
                <input id="cd-color" type="color" value="#ffffff">
              </label>
            </div>

            <div class="cd-glow-row">
              <span class="cd-glow-title">Text Glow</span>
              <label class="cd-toggle">
                <input type="checkbox" id="cd-glow-on">
                <span></span>
              </label>
            </div>

            <div class="cd-glow-opts" id="cd-glow-opts" hidden>
              <div class="cd-field-label">Strength</div>
              <div class="cd-seg cd-seg-sm">
                <button type="button" data-cd-glow="soft">Soft</button>
                <button type="button" data-cd-glow="medium">Medium</button>
                <button type="button" class="active" data-cd-glow="strong">Strong</button>
              </div>
              <div class="cd-field-label">Glow Color</div>
              <div class="cd-swatches" id="cd-glow-swatches">
                <span class="cd-current" id="cd-glow-color-dot"></span>
                <span class="cd-hex" id="cd-glow-color-hex">#ffffff</span>
                <button type="button" class="cd-swatch" data-glow="#ffffff" style="--sw:#ffffff" title="#ffffff"></button>
                <button type="button" class="cd-swatch" data-glow="#22d3ee" style="--sw:#22d3ee" title="#22d3ee"></button>
                <button type="button" class="cd-swatch" data-glow="#4ade80" style="--sw:#4ade80" title="#4ade80"></button>
                <button type="button" class="cd-swatch" data-glow="#3b82f6" style="--sw:#3b82f6" title="#3b82f6"></button>
                <button type="button" class="cd-swatch" data-glow="#a855f7" style="--sw:#a855f7" title="#a855f7"></button>
                <button type="button" class="cd-swatch" data-glow="#facc15" style="--sw:#facc15" title="#facc15"></button>
                <button type="button" class="cd-swatch" data-glow="#fb7185" style="--sw:#fb7185" title="#fb7185"></button>
                <label class="cd-swatch cd-add-swatch" title="Custom glow color">
                  <input id="cd-glow-color" type="color" value="#ffffff">
                </label>
              </div>
            </div>

            <div class="cd-pos-row">
              <div class="cd-pos">
                <b>Position</b>
                <label class="cd-pos-field">X <input id="cd-pos-x" type="number" min="-45" max="45" step="0.5" value="0" aria-label="Horizontal position percent"></label>
                <label class="cd-pos-field">Y <input id="cd-pos-y" type="number" min="-45" max="45" step="0.5" value="0" aria-label="Vertical position percent"></label>
              </div>
              <button type="button" class="cd-reset" id="cd-reset-position">
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>
                Reset position
              </button>
            </div>

            <div class="cd-pos-row">
              <b>Text alignment</b>
              <div class="cd-align">
                <button type="button" data-cd-align="left" title="Left" aria-label="Align left">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h10M4 18h13"/></svg>
                </button>
                <button type="button" class="active" data-cd-align="center" title="Center" aria-label="Align center">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M5.5 18h13"/></svg>
                </button>
                <button type="button" data-cd-align="right" title="Right" aria-label="Align right">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M10 12h10M7 18h13"/></svg>
                </button>
              </div>
            </div>
          </div>

          <div class="cd-hint">
            <span class="cd-hint-dot">i</span>
            <span>Drag text on the preview to move it. Arrow keys nudge by 1% (Shift: 5%). Stage Display mirrors it; other stage views stay centred.</span>
          </div>
          <div class="cd-hint">
            <span class="cd-hint-dot">i</span>
            <span>Drag a corner to resize (Ctrl +/-). Double-click the title or subtext (or press Enter) to edit: Enter adds a line, Ctrl+Enter or clicking away keeps it, Escape drops it.</span>
          </div>

          <div class="cd-divider"></div>

          <!-- The clock style is this build's own extra: Classic draws the
               plain time, Ring draws the time left around it like a dial. -->
          <div class="cd-label">CLOCK STYLE</div>
          <div class="cd-seg cd-style-seg" id="cd-style-seg">
            <button type="button" class="active" data-cd-style="classic">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
              Classic
            </button>
            <button type="button" data-cd-style="ring">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke-dasharray="3 3"/><path d="M12 3a9 9 0 0 1 9 9"/></svg>
              Ring progress
            </button>
          </div>
          <p class="cd-hint">
            <span class="cd-hint-dot">i</span>
            <span>Ring draws the time left around the clock.</span>
          </p>
        </section>

        <!-- ---------------- BACKGROUND ---------------- -->
        <section class="cd-pane cd-pane-bg" data-cd-pane="bg" hidden>
          <div class="cd-label">SOURCE</div>
          <div class="cd-source" id="cd-bg-source">
            <button type="button" data-cd-bg-src="color">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="7.5" cy="11" r="1" fill="currentColor" stroke="none"/><circle cx="10" cy="7.5" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="7.5" r="1" fill="currentColor" stroke="none"/><circle cx="17" cy="11" r="1" fill="currentColor" stroke="none"/></svg>
              Color
            </button>
            <button type="button" class="active" data-cd-bg-src="gradient">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none"/></svg>
              Gradient
            </button>
            <button type="button" data-cd-bg-src="library">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5-8 9"/></svg>
              Library
            </button>
            <button type="button" data-cd-bg-src="media">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
              Local Media
            </button>
          </div>

          <div class="cd-bg-row" id="cd-bg-colors" hidden>
            <button type="button" class="cd-bg-swatch active" data-cd-bg="#0a0a0c" style="background:#0a0a0c" title="#0a0a0c"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="#ffffff" style="background:#ffffff" title="#ffffff"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="#111827" style="background:#111827" title="#111827"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="#0b2e24" style="background:#0b2e24" title="#0b2e24"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="#1c1728" style="background:#1c1728" title="#1c1728"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="#f8f5ef" style="background:#f8f5ef" title="#f8f5ef"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="#0f172a" style="background:#0f172a" title="#0f172a"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="#1f2937" style="background:#1f2937" title="#1f2937"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="#f3e8ff" style="background:#f3e8ff" title="#f3e8ff"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="#fee2e2" style="background:#fee2e2" title="#fee2e2"></button>
          </div>

          <div class="cd-bg-row cd-bg-gradients" id="cd-bg-gradients">
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#7c2d12 0%,#0f172a 100%)" style="background:linear-gradient(135deg,#7c2d12 0%,#0f172a 100%)" title="Ember Night"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#ea580c 0%,#1e1b4b 100%)" style="background:linear-gradient(135deg,#ea580c 0%,#1e1b4b 100%)" title="Sunset"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#1d4ed8 0%,#0b1120 100%)" style="background:linear-gradient(135deg,#1d4ed8 0%,#0b1120 100%)" title="Deep Blue"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#0e7490 0%,#111827 100%)" style="background:linear-gradient(135deg,#0e7490 0%,#111827 100%)" title="Ocean"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#be123c 0%,#1f2937 100%)" style="background:linear-gradient(135deg,#be123c 0%,#1f2937 100%)" title="Rose"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#166534 0%,#052e16 100%)" style="background:linear-gradient(135deg,#166534 0%,#052e16 100%)" title="Forest"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#4c1d95 0%,#0b1120 100%)" style="background:linear-gradient(135deg,#4c1d95 0%,#0b1120 100%)" title="Violet"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#92400e 0%,#111827 100%)" style="background:linear-gradient(135deg,#92400e 0%,#111827 100%)" title="Amber"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#0f766e 0%,#042f2e 100%)" style="background:linear-gradient(135deg,#0f766e 0%,#042f2e 100%)" title="Teal"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#6d28d9 0%,#111827 100%)" style="background:linear-gradient(135deg,#6d28d9 0%,#111827 100%)" title="Purple"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#9f1239 0%,#111827 100%)" style="background:linear-gradient(135deg,#9f1239 0%,#111827 100%)" title="Crimson"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#1e40af 0%,#020617 100%)" style="background:linear-gradient(135deg,#1e40af 0%,#020617 100%)" title="Midnight"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#52525b 0%,#18181b 100%)" style="background:linear-gradient(135deg,#52525b 0%,#18181b 100%)" title="Graphite"></button>
            <button type="button" class="cd-bg-swatch" data-cd-bg="linear-gradient(135deg,#7f1d1d 0%,#0a0a0c 100%)" style="background:linear-gradient(135deg,#7f1d1d 0%,#0a0a0c 100%)" title="Blood Moon"></button>
          </div>

          <div class="cd-bg-media" id="cd-bg-media" hidden>
            <button type="button" class="cd-media-btn" id="cd-bg-file-btn">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 20h16"/></svg>
              Choose a file
            </button>
            <span class="cd-media-name" id="cd-bg-file-name">No file chosen</span>
            <input id="cd-bg-file" type="file" accept="image/*,video/*" hidden>
          </div>

          <div class="cd-info" id="cd-bg-info">
            <svg class="cd-info-ic" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>
            <span>Gradient background for the countdown.</span>
          </div>

        </section>

        <!-- Inputs the studio's own code keeps in step with the controls
             above, but which the screenshot layout does not show. -->
        <div class="cd-stash" hidden>
          <select id="cd-font"><option value="">Default font</option></select>
          <select id="cd-font-time"><option value="">Default font</option></select>
          <input id="cd-size-slider-2" type="hidden" value="307">
          <input id="cd-sub-size-2" type="hidden" value="42">
          <b id="cd-size-v-2"></b>
          <b id="cd-sub-size-v-2"></b>
        </div>
      </div>

      <!-- RIGHT: live preview -->
      <div class="cd-preview-col">
        <div class="cd-preview-title">COUNTDOWN PREVIEW</div>
        <div class="cd-preview" id="cd-preview">
          <div class="cd-preview-label" id="cd-preview-label" contenteditable="true" spellcheck="false">The service is about to start</div>
          <div class="cd-preview-time" id="cd-readout" contenteditable="true" spellcheck="false">5:00</div>
          <div class="cd-preview-sub" id="cd-preview-sub" contenteditable="true" spellcheck="false" data-empty="Please take your seats"></div>
        </div>
        <input type="hidden" id="cd-weight" value="800">
        <div class="cd-foot">
          <button class="cd-go" id="cd-go">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>
            Go Live
          </button>
          <button class="cd-icon" id="cd-reset" title="Reset the clock" aria-label="Reset the clock">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>
          </button>
        </div>
      </div>
          <!-- Media library picker: the same card grid the Backgrounds tab
               uses, in a compact modal so a countdown can borrow any image. -->
          <div class="cd-lib-overlay" id="cd-lib-overlay" hidden>
            <div class="cd-lib-modal" role="dialog" aria-modal="true" aria-label="Select Media">
              <header class="cd-lib-head">
                <h2>Select Media</h2>
                <button type="button" class="cd-lib-close" id="cd-lib-close" aria-label="Close">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
                </button>
              </header>
              <div class="cd-lib-toolbar">
                <div class="cd-lib-filters" id="cd-lib-filters">
                  <button type="button" class="active" data-lib-filter="all">All <b>0</b></button>
                  <button type="button" data-lib-filter="image">
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5-8 9"/></svg>
                    Image <b>0</b>
                  </button>
                  <button type="button" data-lib-filter="video">
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="14" height="14" rx="2"/><path d="m16 10 6-3v10l-6-3z"/></svg>
                    Video <b>0</b>
                  </button>
                  <button type="button" data-lib-filter="loop">
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>
                    Loop <b>0</b>
                  </button>
                </div>
                <label class="cd-lib-sort">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M6 12h12M9 18h6"/></svg>
                  <select id="cd-lib-sort">
                    <option value="newest">Newest</option>
                    <option value="oldest">Oldest</option>
                    <option value="name">Name</option>
                  </select>
                </label>
              </div>
              <div class="cd-lib-grid" id="cd-lib-grid"></div>
              <footer class="cd-lib-foot">
                <button type="button" class="btn ghost" id="cd-lib-cancel">Cancel</button>
                <button type="button" class="btn primary" id="cd-lib-use" disabled>Use Selected Media</button>
              </footer>
            </div>
          </div>
    </div>
  `;
  document.body.appendChild(template);
})();
