RENAISSANCE REVIVAL — cinematic scroll documentary
==================================================
HOW TO RUN
1. Extract this zip.
2. Open the extracted folder in VS Code.
3. Right-click index.html -> "Open with Live Server".  (Chrome / Edge / Firefox recommended)

No internet, backend or build step is needed: GSAP, ScrollTrigger, Lenis and both
fonts are bundled inside assets/vendor and assets/fonts.

FILES
index.html  structure & chapter timeline (data-* attributes = scroll timing)
style.css   visual design, responsive rules, reduced-motion rules
script.js   video scrubbing, chapter engine, galleries, drag viewer, HUD, menu

ASSETS
assets/videos   your 5 videos, re-encoded (1600px, silent, keyframe every 2 frames) so scrubbing is smooth
assets/images   your 8 Villa Torlonia photos (+ refs/ = your 10 comparative interiors, frames/ = stills cut from your videos)
assets/posters  first frame of each video

EDITING TIPS
- Timing: in index.html every data-alpha="a,b,c,d" is fade-in a->b, hold b->c, fade-out c->d, in scroll units.
- Make a chapter longer: raise its style="--len:..." on the <section>.
- Credits / disclaimers: bottom of index.html (<footer class="credits">).


EXTENDED EDITION
----------------
The experience now continues beyond the original 10-part sequence with historical chapters on:
- Villa Torlonia timeline (1797, 1802–1806, 1832, 1842, 1977–1978)
- Renaissance vs Renaissance Revival
- Architectural vocabulary / “DNA”
- Why historic languages returned in the 19th century
- Real-world comparative examples
- Villa Torlonia as an eclectic case study
- The transition from revival traditions toward modern architecture
- Sources & further reading

The project remains local-first: no backend, database, login or build step.


CINEMATIC VIDEO UPDATE — SEPTEMBER 2026
---------------------------------------
Chapters 10–17 now use additional supplied 1080p motion footage as scroll-scrubbed
background layers. The existing Lenis + GSAP/ScrollTrigger stage engine is preserved.
The added videos are:
- cinematic-exterior.mp4
- cinematic-palace.mp4
- cinematic-interior.mp4
- cinematic-art.mp4
- cinematic-detail.mp4

The videos are loaded lazily and scrubbed by scroll position, with eased seeking,
parallax/zoom and chapter-specific fades. Existing chapter text and presentation
content remain in place.


FIX PASS — SEPTEMBER 2026 (v3)
--------------------------------
v2 introduced two regressions, both now fixed:
1. A full-page film-grain texture layer (position:fixed, z-index above the
   HUD/captions, mix-blend-mode:overlay, animated every ~1s) was sitting over
   ALL text site-wide. mix-blend-mode forces the browser to re-blend every
   layer beneath it continuously, which read as blur on text and caused the
   lag. It has been removed entirely — no replacement grain effect.
2. Chapters 10, 11, 12, 13 and 16 were each decoding THREE background layers
   (two full videos + one image). That's a lot of simultaneous blob-fetch +
   video decode. Each of those chapters is now trimmed to ONE video crossfading
   into ONE still image (still a living, non-static background — just half
   the concurrent video decode). Chapters 14, 15 and 17 were already at two
   layers and are unchanged.

Total background <video> elements across chapters 10–17: 10 (was 15 in v2,
8 in v1). Text is not overlaid by anything anywhere in the document.
FIX PASS 2 — SEPTEMBER 2026 (v4): heading legibility
--------------------------------------------------------
Root cause found: .cap.center (the centered-heading style used by chapters
10, 12, 13, 14 and 16) places its text in the exact dead-centre of the
screen — and the darkening gradient behind it (.stage::before) had been
written to be LIGHTEST exactly there (only ~8-18% dark at the 42%-down /
55%-across point), on the old assumption that text usually sat off-centre.
Against the new photographic still layers (more fine detail than the video's
own darker grade), that low-contrast spot read as fuzzy/blurry text.

Fixed by:
- Adding a radial darkening centred on that same spot (peaks ~62% dark at
  screen centre, fades outward), and raising the linear gradient's minimum
  values so there is no longer a low-contrast dip anywhere behind text.
- Replacing the single wide 28px caption text-shadow (which itself looked
  soft against brighter backgrounds) with a tighter two-part shadow: a sharp
  1-2px near-shadow that defines letterforms crisply, plus a smaller ambient
  shadow for depth.

This is a contrast fix only — no layout, timing, content or media changed.

CURRENT PER-CHAPTER BACKGROUND LAYOUT (v3)
--------------------------------------------
Every chapter 10-17 is now exactly TWO background layers — one video
crossfading into one still image (or, for 14/15/17, one video into a second
video/image) — overlapping ~80-100 scroll units so there is no hard cut:

  Chapter 10  cinematic-exterior.mp4 -> reference-01.jpg
  Chapter 11  cinematic-palace.mp4   -> reference-02.jpg
  Chapter 12  04-architectural-details.mp4 -> reference-04.jpg
  Chapter 13  cinematic-interior.mp4 -> ref-03.jpg
  Chapter 14  cinematic-detail.mp4   -> 03-grand-interior.mp4
  Chapter 15  cinematic-art.mp4      -> cinematic-interior.mp4
  Chapter 16  cinematic-detail.mp4   -> material-wood.jpg
  Chapter 17  cinematic-exterior.mp4 -> exterior-casino-nobile.jpg (a still
              "portrait" of the villa the finale settles on, instead of motion
              continuing right up to the black-out)

All layers are pure additions to each chapter's background stack (z-index 0);
no foreground text, card or historical content was touched, reworded or
reordered. New reusable class: .bg-crossfade — a full-bleed still-image layer
with the same grade/positioning as .cinematic-video, using the same
data-alpha/zoom/drift timeline items as everything else. Previously-unused
archive stills (reference-01/02/04.jpg, exterior-casino-nobile.jpg) were used
rather than any external imagery.

Also: a lighter Lenis lerp (0.078) + touch sync, so the scroll feels a little
heavier / more "documentary" on both desktop and mobile without changing any
animation durations — sync stays tied to actual scroll progress throughout.


PERFORMANCE + UX ENHANCEMENT — SEPTEMBER 2026 (v5)
---------------------------------------------------
This pass keeps the original content and visual direction, but removes the biggest
frontend bottlenecks and adds a small layer of purposeful interaction.

PERFORMANCE FIXES
- Removed the full-file fetch -> Blob video loader. Videos now use native browser
  MP4 loading and seeking, avoiding large JavaScript Blob allocations.
- Tightened video preloading from a very wide scroll window to a smaller near-stage
  window, reducing simultaneous network/decode pressure.
- The opening loader no longer waits for a complete video download. Fonts + the
  first poster are enough to enter the experience; the opening video warms in the
  background after first paint.
- On small screens (<=760px), reduced-motion, or Save-Data, scroll videos stay on
  their poster frames instead of downloading motion footage.
- Removed unused AAC audio tracks from the five 1080p cinematic MP4s. They are
  visual-only assets, so audio was unnecessary.
- The final ghost video now also uses data-src so it does not eagerly request media.

UX / INTERACTION
- Added a Focus mode in the HUD. It hides decorative background motion/plates so
  the documentary text and cards are easier to read. Press F as a shortcut.
- Expanded the chapter menu into a scrollable journey map with chapter numbers,
  labels and full chapter names; this is safer on small screens with 17 chapters.
- Added an interactive Architectural DNA lens. Click or keyboard-focus Symmetry,
  Rustication, Arches, Columns, Cornices or Ornament to open a focused explanation,
  with a direct jump to the detail-reading chapter.
- Added keyboard-accessible focus states and Escape-to-close behavior for the DNA lens.

CONTENT PRESERVATION
- Existing historical copy, chapter order, imagery, timelines and source material
  are preserved. The new interactions reuse the existing chapter content rather
  than replacing it.

NOTES
- Run with VS Code Live Server as before.
- The project remains frontend-only: no backend, database, API key or build step.


PERFORMANCE + STABILITY PASS — v6 (no visual / content changes)
----------------------------------------------------------------
Content, sections, chapter order, typography, colours, images, videos and animation
timings are untouched. Only how and when things load and update was changed.

LOADING
- Video posters of the scrubbed videos are now requested only when that video's moment
  is approaching (data-poster), not all at page load. The opening poster is preloaded.
- Stills inside pinned chapters use the existing data-src windowed loader instead of
  native lazy loading (which fetched every image in a pinned chapter at once).
- Deferred media starts only after the loader has finished.
- Videos are loaded only after the visitor lingers near them, and are unloaded again
  (source removed, decoder released) once clearly out of range.

SCROLL / FRAME COST
- Section, gallery and page geometry is cached; no getBoundingClientRect()/scrollHeight
  reads inside the per-frame loop (they forced a layout after every frame's style writes).
- The single GSAP ticker does no work while the page is still and nothing is easing.
- Resize/load/font relayouts are coalesced; touch URL-bar resizes no longer refresh.
- ScrollTrigger no longer auto-refreshes on the same events as our own relayout.

ACCESSIBILITY
- Chapter menu makes the page behind it inert while open; menu centring can no longer
  clip its first items on short screens.
- Selectable archive plates / room cards / detail plates expose role=button + aria-pressed.

MOBILE
- backdrop-filter is replaced by a slightly more opaque fill at <=820px (delete the marked
  block at the end of style.css to restore it).
