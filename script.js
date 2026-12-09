/* ==========================================================================
   RENAISSANCE REVIVAL — script.js
   --------------------------------------------------------------------------
   The whole film is driven by vertical scrolling.

   How it works
   • Chapters live in "stages": tall <section class="stage-section"> elements that
     contain a position:sticky 100vh .stage. While the stage is pinned, scroll
     distance is measured in "units" (1 unit = 1% of a viewport height × --k).
   • Every element with data-alpha / data-curve / data-scrub / data-zoom /
     data-drift is a timeline item. It is updated from the current unit `u`.
        data-alpha="a,b,c,d"   fade in a→b, hold b→c, fade out c→d
        data-curve="u:v,u:v"   piece-wise linear opacity
        data-scrub="s,e"       video.currentTime follows u from s to e
        data-zoom="z0,z1,u0,u1" / data-drift="x0,x1,u0,u1"  slow camera / parallax
        data-reveal="inset|curtain"  clip-path image reveals
   • Videos are never played. They use native browser loading, stay paused, and
     video.currentTime is eased towards the scroll position while scrolling. Videos far
     from the viewer are unloaded. On small screens, Save-Data, or reduced-motion,
     poster frames are used instead.

   Modules (see bottom):
     initSmoothScroll · initLoader · initVideoScrubbing · initChapterAnimations
     initHorizontalGallery · initImageParallax · initProgressIndicator
     initNavigation · initConceptDiagram · initReveals
   ========================================================================== */
(() => {
  "use strict";

  /* ------------------------------------------------------------------ helpers */
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => Array.from(c.querySelectorAll(s));
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);
  const pad2 = (n) => String(n).padStart(2, "0");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nums = (s) => (s ? s.split(",").map(Number) : null);

  /* The frame loop skips work while nothing is moving. wake() asks for one more frame
     (video finished loading, pointer moved, layout changed ...). */
  let dirty = true;
  const wake = () => { dirty = true; };
  /* Deferred media (posters, stills, videos) only starts after the loader has finished,
     so it never competes with the first meaningful paint. */
  let mediaOpen = false;

  const root = document.documentElement;
  const RM = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (RM) root.classList.add("rm");

  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  window.scrollTo(0, 0);

  /* Viewport measurements. Uses a 100vh probe so mobile browser bars don't jitter the maths. */
  const view = { vh: window.innerHeight, vw: window.innerWidth, k: 1, unit: window.innerHeight, y: 0, max: 0 };
  function measure() {
    const probe = $("#vh-probe");
    view.vh = (probe && probe.offsetHeight) || window.innerHeight;
    view.vw = window.innerWidth;
    view.k = parseFloat(getComputedStyle(root).getPropertyValue("--k")) || 1;
    view.unit = (view.vh * view.k) / 100; // 1 unit = 1% of a viewport height (× k)
  }
  measure();

  const hasGSAP = typeof window.gsap !== "undefined";
  if (hasGSAP && window.ScrollTrigger) {
    gsap.registerPlugin(ScrollTrigger);
    // We already run one debounced relayout() on resize/load/fonts. Letting ScrollTrigger also
    // auto-refresh on those events doubled the work; ignoreMobileResize stops URL-bar show/hide refreshes.
    ScrollTrigger.config({ autoRefreshEvents: "visibilitychange", ignoreMobileResize: true });
  }

  /* Timeline maths -------------------------------------------------------- */
  // Trapezoid: 0 → 1 (a→b), hold (b→c), 1 → 0 (c→d), eased.
  function trap(u, [a, b, c, d]) {
    const up = b > a ? clamp((u - a) / (b - a)) : u >= a ? 1 : 0;
    const dn = d > c ? clamp((d - u) / (d - c)) : u <= d ? 1 : 0;
    return smooth(Math.min(up, dn));
  }
  function curve(u, pts) {
    if (u <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) {
      if (u <= pts[i][0]) {
        const [u0, v0] = pts[i - 1], [u1, v1] = pts[i];
        return lerp(v0, v1, (u - u0) / (u1 - u0));
      }
    }
    return pts[pts.length - 1][1];
  }

  /* ================================================================== VIDEO */
  /**
   * initVideoScrubbing()
   * Native MP4 loading: the browser buffers and seeks the file itself (no Blob copies in JS).
   * Videos stay paused and video.currentTime is eased towards the scroll-driven target.
   * unload() drops the source of videos that are far from the viewer so decoders and
   * buffers are released during a long scroll. Posters take over when nothing is loaded.
   * On small screens, Save-Data or reduced-motion, videos are never requested (poster only).
   */
  function initVideoScrubbing() {
    const canUseVideo = () => !RM && window.innerWidth > 760 &&
      !(navigator.connection && navigator.connection.saveData === true);

    function whenReady(v) {
      return new Promise((res) => {
        if (v.readyState >= 2) return res();
        const done = () => {
          clearTimeout(t);
          v.removeEventListener("loadeddata", done);
          v.removeEventListener("error", done);
          res();
        };
        const t = setTimeout(done, 7000);
        v.addEventListener("loadeddata", done);
        v.addEventListener("error", done);
      });
    }

    function load(v) {
      if (!canUseVideo()) {
        v._disabled = true;
        v.preload = "none";
        return Promise.resolve();
      }
      v._disabled = false;
      if (v._p) return v._p;
      const tok = (v._tok = (v._tok || 0) + 1);
      v._p = (async () => {
        const src = v.dataset.src;
        if (!src) return;
        v.preload = "auto";
        if (!v.getAttribute("src")) {
          v.src = src;
          v.load();
        }
        await whenReady(v);
        if (v._tok !== tok) return; // unloaded while we were waiting
        v.pause();
        v._ready = true;
        wake(); // seek to the right frame even if the visitor has stopped scrolling
      })().catch(() => {
        if (v._tok === tok) v._ready = false;
      });
      return v._p;
    }

    /** Release the network request, decoder and buffers of a video that is no longer needed. */
    function unload(v) {
      if (!v._p && !v.getAttribute("src")) return;
      v._tok = (v._tok || 0) + 1;
      v._p = null;
      v._ready = false;
      v.pause();
      v.removeAttribute("src");
      v.preload = "none";
      v.load(); // with no src this aborts the request and frees the media resources
    }

    function step(it, dt) {
      const v = it.video;
      if (!canUseVideo() || v._disabled || !v._ready || !it.active || v.readyState < 1) return false;
      const dur = isFinite(v.duration) && v.duration > 0 ? v.duration : 10;
      const target = clamp(it.progress) * Math.max(0.1, dur - 0.06);
      if (it.cur === undefined) it.cur = target;
      const diff = target - it.cur;
      if (RM || Math.abs(diff) < 0.004) it.cur = target;
      else it.cur += diff * (1 - Math.exp(-dt * 9));
      if (!v.seeking && Math.abs(it.cur - v.currentTime) > 0.02) v.currentTime = it.cur;
      return Math.abs(target - it.cur) > 0.004;
    }

    return { load, unload, step, whenReady };
  }

  /* ============================================================ STAGE ENGINE */
  /**
   * initChapterAnimations()
   * Builds timeline items for every pinned stage and updates them each frame:
   * text fades, image reveals, slow zooms/drifts, video layer cross-fades.
   */
  function initChapterAnimations(Scrub) {
    const stages = $$(".stage-section").map((sec) => {
      const items = $$("[data-alpha],[data-curve],[data-scrub],[data-zoom],[data-drift]", sec).map((el) => {
        const d = el.dataset;
        const it = {
          el,
          alpha: nums(d.alpha),
          curve: d.curve ? d.curve.split(",").map((p) => p.split(":").map(Number)) : null,
          scrub: nums(d.scrub),
          zoom: nums(d.zoom),
          drift: nums(d.drift),
          reveal: d.reveal || null,
          rise: +d.rise || 0,
          idx: d.i !== undefined ? +d.i : -1,
          video: el.tagName === "VIDEO" ? el : null,
          imgs: $$("img[data-src]", el),
          a: 0,
          key: "",
        };
        el._it = it;
        return it;
      });
      const index = $("[data-index]", sec);
      return { sec, items, index, indexLis: index ? $$("li", index) : [], activeIdx: -2, near: false, top: 0, h: 0 };
    });

    /* Section geometry is measured once per layout change instead of calling
       getBoundingClientRect() for every stage on every frame (which forced a layout
       right after the previous frame's style writes). */
    function measure() {
      const y = window.scrollY;
      for (const st of stages) {
        st.top = st.sec.getBoundingClientRect().top + y;
        st.h = st.sec.offsetHeight;
      }
    }

    function releaseStage(st) {
      for (const it of st.items) if (it.video) { Scrub.unload(it.video); it.wantSince = 0; it.cur = undefined; }
    }

    const loadImg = (img) => {
      if (!img.src) img.src = img.dataset.src;
    };

    function updateItem(it, u, stageNear, now) {
      const el = it.el;
      const hasA = !!(it.alpha || it.curve);
      let a = 1;
      if (it.alpha) a = trap(u, it.alpha);
      else if (it.curve) a = curve(u, it.curve);
      it.a = a;

      // Lazy-load stills only when their moment is approaching.
      if (it.alpha && it.imgs.length && stageNear && mediaOpen && !it.imgs[0].src) {
        const win = [it.alpha[0] - 260, it.alpha[3] + 120];
        if (u >= win[0] && u <= win[1]) it.imgs.forEach(loadImg);
      }

      // Video scrubbing target + preloading of "the next important video".
      if (it.video) {
        const [s0, s1] = it.scrub;
        it.progress = (u - s0) / (s1 - s0);
        it.active = a > 0.004 || (u >= s0 - 70 && u <= s1 + 70);
        if (mediaOpen) {
          const v = it.video;
          // Poster requests are deferred until the video's moment is approaching.
          if (v.dataset.poster && !v.poster && stageNear && u >= s0 - 380 && u <= s1 + 200) v.poster = v.dataset.poster;
          const want = stageNear && u >= s0 - 260 && u <= s1 + 260;
          if (want) {
            // Fast jumps (menu / scrollbar) sweep past many videos: only start a download
            // when the visitor actually lingers near it (or it is already on screen).
            if (!it.wantSince) it.wantSince = now;
            if (it.active || now - it.wantSince > 160) Scrub.load(v);
          } else {
            it.wantSince = 0;
            // Hysteresis: release only once clearly out of range and invisible.
            if (!(stageNear && u >= s0 - 600 && u <= s1 + 600) && !it.active) Scrub.unload(v);
          }
        }
      }

      // Build style strings.
      let opacity = hasA ? a : null;
      let transform = null;
      let clip = null;

      if (it.rise && hasA && !RM) {
        const mid = (it.alpha[1] + it.alpha[2]) / 2;
        const y = (1 - a) * it.rise * (u < mid ? 1 : -0.7);
        transform = `translate3d(0,${y.toFixed(1)}px,0)`;
      }
      if ((it.zoom || it.drift) && !RM) {
        let s = 1, x = 0;
        if (it.zoom) { const [z0, z1, u0, u1] = it.zoom; s = lerp(z0, z1, clamp((u - u0) / (u1 - u0))); }
        if (it.drift) { const [x0, x1, u0, u1] = it.drift; x = lerp(x0, x1, clamp((u - u0) / (u1 - u0))); }
        transform = `translate3d(${x.toFixed(2)}%,0,0) scale(${s.toFixed(4)})`;
      }
      if (it.reveal && !RM) {
        const r = 1 - a;
        clip = it.reveal === "curtain" ? `inset(0 0 0 ${(r * 100).toFixed(2)}%)` : `inset(${(r * 9).toFixed(2)}% ${(r * 9).toFixed(2)}% ${(r * 9).toFixed(2)}% ${(r * 9).toFixed(2)}%)`;
      }

      const key = (opacity === null ? "" : opacity.toFixed(3)) + "|" + transform + "|" + clip;
      if (key === it.key) return;
      it.key = key;
      if (opacity !== null) {
        el.style.opacity = opacity.toFixed(3);
        el.style.visibility = opacity < 0.004 ? "hidden" : "visible";
      }
      if (transform !== null) el.style.transform = transform;
      if (clip !== null) el.style.clipPath = clip;
    }

    /** Returns true when any video is still easing (keeps the frame loop busy). */
    function frame(dt, now) {
      let busy = false;
      for (const st of stages) {
        const top = st.top - view.y, bottom = top + st.h;
        const visible = bottom > -view.vh * 0.5 && top < view.vh * 1.5;
        const near = bottom > -view.vh * 1.6 && top < view.vh * 2.4;
        if (near !== st.near) { st.near = near; if (!near) releaseStage(st); }
        if (!visible && st.rendered) continue;
        const u = -top / view.unit;
        st.u = u;
        for (const it of st.items) {
          updateItem(it, u, st.near, now);
          if (it.video && Scrub.step(it, dt)) busy = true;
        }
        // Index (rooms / materials): highlight the item with the highest alpha.
        if (st.index) {
          let best = -1, bestA = 0.4;
          for (const it of st.items) if (it.idx >= 0 && it.a > bestA) { best = it.idx; bestA = it.a; }
          if (best !== st.activeIdx) {
            st.activeIdx = best;
            st.indexLis.forEach((li) => li.classList.toggle("on", +li.dataset.for === best));
          }
        }
        st.rendered = true;
      }
      return busy;
    }

    return { stages, frame, measure };
  }

  /* ======================================================= HORIZONTAL SLIDES */
  /**
   * initHorizontalGallery()
   * The visitor keeps scrolling vertically; the track moves sideways.
   * Section height is set from the track width so 1px of scroll ≈ 1px of travel (× data-speed).
   */
  function initHorizontalGallery() {
    const galleries = $$("[data-hg]").map((sec) => {
      const g = {
        sec,
        track: $(".hg-track", sec),
        bar: $(".hg-progress i", sec),
        speed: parseFloat(sec.dataset.speed) || 1,
        cur: 0, tar: 0, dist: 0, lastX: null, top: 0, h: 0,
        panels: $$(".hg-panel", sec).map((el) => ({ el, img: $("img", el), left: 0, w: 0, lastP: null })),
      };
      g.layout = () => {
        if (RM) { sec.style.height = ""; return; }
        g.dist = Math.max(0, g.track.scrollWidth - view.vw);
        sec.style.height = g.dist * g.speed + view.vh + "px";
        g.panels.forEach((p) => { p.left = p.el.offsetLeft; p.w = p.el.offsetWidth; });
      };
      g.measure = () => { g.top = sec.getBoundingClientRect().top + window.scrollY; g.h = sec.offsetHeight; };
      g.layout();
      if (hasGSAP && window.ScrollTrigger && !RM) {
        ScrollTrigger.create({
          trigger: sec, start: "top top", end: "bottom bottom",
          onRefreshInit: g.layout,
          onUpdate: (self) => { g.tar = self.progress; },
          onRefresh: (self) => { g.tar = self.progress; },
        });
      }
      return g;
    });

    /** Called every frame: eased horizontal travel + subtle inner parallax on each image. */
    function frame(dt) {
      if (RM) return false;
      let busy = false;
      for (const g of galleries) {
        const top = g.top - view.y;
        if (top + g.h < -view.vh || top > view.vh * 2) continue;
        g.cur = Math.abs(g.tar - g.cur) < 0.0004 ? g.tar : lerp(g.cur, g.tar, 1 - Math.exp(-dt * 10));
        if (g.cur !== g.tar) busy = true;
        const x = -g.cur * g.dist;
        if (x !== g.lastX) {
          g.lastX = x;
          g.track.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`;
          if (g.bar) g.bar.style.transform = `scaleX(${g.cur.toFixed(4)})`;
          for (const p of g.panels) {
            const centre = p.left + p.w / 2 + x;
            const rel = clamp((centre - view.vw / 2) / view.vw, -1.2, 1.2);
            const px = (rel * -4).toFixed(2); // slide the photo 4% against the frame
            if (px !== p.lastP) { p.lastP = px; p.img.style.transform = `translate3d(${px}%,0,0)`; }
          }
        }
      }
      return busy;
    }
    const measure = () => galleries.forEach((g) => g.measure());
    return { galleries, frame, measure, relayout: () => { galleries.forEach((g) => g.layout()); measure(); } };
  }

  /* ========================================================== IMAGE PARALLAX */
  /**
   * initImageParallax()
   * Rooms: a "360-style" viewer built from a single photograph. Dragging (or moving the
   * cursor) shifts the image inside its frame and adds a very slight perspective turn.
   * It is NOT a true panorama, so the effect is kept small and never distorts the architecture.
   */
  function initImageParallax(Engine) {
    const stage = $(".rooms .stage");
    if (!stage) return { frame: () => false };
    const rooms = $$(".room-layer", stage).map((el) => ({ el, it: el._it, drag: $(".drag", el), x: 0, tx: 0, last: null }));
    const hint = $(".drag-hint", stage);
    const S = { drag: false, startX: 0, base: 0, hover: 0, hovered: 0 };
    const active = () => rooms.reduce((b, r) => (r.it.a > (b ? b.it.a : 0.5) ? r : b), null);
    const maxShift = (r) => r.drag.parentElement.clientWidth * 0.085;
    const dismissHint = () => hint && hint.classList.add("done");

    stage.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      wake();
      const r = active();
      if (!r) return;
      S.drag = true; S.startX = e.clientX; S.base = r.tx;
      stage.classList.add("dragging");
      try { stage.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
    });
    stage.addEventListener("pointermove", (e) => {
      wake();
      if (e.pointerType === "mouse" || e.pointerType === "pen") S.hover = (e.clientX / view.vw - 0.5) * 2;
      if (!S.drag) return;
      const r = active();
      if (!r) return;
      const m = maxShift(r);
      r.tx = clamp(S.base + (e.clientX - S.startX) * 0.7, -m, m);
      if (Math.abs(e.clientX - S.startX) > 12) dismissHint();
    }, { passive: true });
    const end = () => { S.drag = false; stage.classList.remove("dragging"); };
    stage.addEventListener("pointerup", end);
    stage.addEventListener("pointercancel", end);
    stage.addEventListener("pointerleave", () => { S.hover = 0; });
    // Keyboard equivalent for accessibility (stage is not focusable; arrows shift the viewpoint while rooms are on screen).
    window.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const rect = stage.getBoundingClientRect();
      if (rect.top > 1 || rect.bottom < view.vh - 1) return; // only while the rooms stage is pinned
      const r = active();
      if (!r) return;
      r.tx = clamp(r.tx + (e.key === "ArrowLeft" ? 60 : -60), -maxShift(r), maxShift(r));
      dismissHint();
      wake();
    });

    function frame(dt) {
      if (RM) return false;
      let busy = false;
      S.hovered = lerp(S.hovered, S.hover, 1 - Math.exp(-dt * 4));
      const act = active();
      for (const r of rooms) {
        let target = 0;
        if (r === act) {
          const m = maxShift(r);
          target = clamp(r.tx + S.hovered * m * 0.35, -m, m);
        } else if (r.it.a < 0.05) r.tx = 0;
        r.x = Math.abs(target - r.x) < 0.05 ? target : lerp(r.x, target, 1 - Math.exp(-dt * 6));
        if (r.x !== target) busy = true;
        const k = r.x.toFixed(1);
        if (k !== r.last) {
          r.last = k;
          const m = maxShift(r) || 1;
          const rot = (r.x / m) * -1.1; // ≤ ~1° of perspective turn
          r.drag.style.transform = `perspective(1400px) translate3d(${k}px,0,0) rotateY(${rot.toFixed(3)}deg)`;
        }
      }
      return busy || Math.abs(S.hovered - S.hover) > 0.002;
    }
    return { frame };
  }

  /* ========================================================= PROGRESS + HUD */
  const chapters = [];
  function collectChapters() {
    chapters.length = 0;
    $$("[data-chapter]").forEach((el) => {
      chapters.push({
        n: +el.dataset.chapter,
        name: el.dataset.name,
        menu: el.dataset.menu || el.dataset.name,
        el,
        u: el.dataset.u !== undefined ? +el.dataset.u : null,
        go: el.dataset.go !== undefined ? +el.dataset.go : null,
        sec: el.closest(".stage-section"),
        y: 0, goY: 0,
      });
    });
    chapters.sort((a, b) => a.n - b.n);
  }
  function layoutChapters() {
    const sy = window.scrollY;
    chapters.forEach((c) => {
      const top = (c.sec || c.el).getBoundingClientRect().top + sy;
      if (c.sec) {
        c.y = top + c.u * view.unit;
        c.goY = top + (c.go != null ? c.go : c.u) * view.unit;
      } else {
        c.y = c.goY = top;
      }
    });
  }

  /** initProgressIndicator() — "02 / 10 APPROACH" + thin scroll rail. */
  function initProgressIndicator() {
    const pn = $(".prog .pn"), pname = $(".prog .pname"), fill = $(".rail i");
    const S = { cur: null, lastRail: -1, swapTimer: 0 };
    let menuBtns = null;
    function frame(y) {
      const probe = y + view.vh * 0.35;
      let cur = chapters[0];
      for (const c of chapters) if (c.y <= probe) cur = c;
      if (cur && cur !== S.cur) {
        S.cur = cur;
        pn.textContent = pad2(cur.n);
        pname.classList.add("swap");
        clearTimeout(S.swapTimer);
        S.swapTimer = setTimeout(() => { pname.textContent = cur.menu; pname.classList.remove("swap"); }, RM ? 0 : 220);
        if (!menuBtns || !menuBtns.length) menuBtns = $$(".menu-list button");
        menuBtns.forEach((b) => b.classList.toggle("current", +b.dataset.n === cur.n));
        window.dispatchEvent(new CustomEvent("chapterchange", { detail: cur }));
      }
      const max = view.max; // cached in relayout(); reading scrollHeight every frame forced a layout
      const p = max > 0 ? clamp(y / max) : 0;
      if (Math.abs(p - S.lastRail) > 0.0005) { S.lastRail = p; fill.style.transform = `scaleY(${p.toFixed(4)})`; }
    }
    return { frame, get current() { return S.cur; } };
  }

  /* =============================================================== NAVIGATION */
  let lenis = null;
  function scrollToY(y, duration = 2.4) {
    if (lenis && !RM) lenis.scrollTo(y, { duration, easing: (t) => 1 - Math.pow(1 - t, 4) });
    else window.scrollTo({ top: y, behavior: RM ? "auto" : "smooth" });
  }

  /** initNavigation() — tiny floating menu; chapters scroll smoothly into place. */
  function initNavigation() {
    const btn = $(".menu-btn"), menu = $("#menu"), list = $(".menu-list"), close = $(".menu-close");
    list.innerHTML = chapters.map((c) => `<li><button type="button" data-n="${c.n}" aria-label="Chapter ${c.n}: ${c.name}"><span>${pad2(c.n)}</span><b>${c.menu}</b><small>${c.name}</small></button></li>`).join("");
    let open = false, lastFocus = null;

    function setOpen(v) {
      if (v === open) return;
      open = v;
      btn.setAttribute("aria-expanded", String(v));
      const mainEl = $("#main");
      if (v && mainEl) mainEl.inert = true; // keyboard / screen-reader focus stays inside the open menu
      if (v) {
        lastFocus = document.activeElement;
        menu.hidden = false;
        if (lenis) lenis.stop();
        if (hasGSAP && !RM) {
          gsap.fromTo(menu, { opacity: 0 }, { opacity: 1, duration: 0.5, ease: "power2.out" });
          gsap.fromTo(list.children, { y: 26, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8, stagger: 0.045, ease: "power3.out", delay: 0.1 });
        }
        (list.querySelector(".current") || list.querySelector("button")).focus();
      } else {
        const finish = () => { if (mainEl) mainEl.inert = false; menu.hidden = true; if (lenis) lenis.start(); if (lastFocus) lastFocus.focus(); };
        if (hasGSAP && !RM) gsap.to(menu, { opacity: 0, duration: 0.35, onComplete: finish }); else finish();
      }
    }
    btn.addEventListener("click", () => setOpen(!open));
    close.addEventListener("click", () => setOpen(false));
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && open) setOpen(false);
      // simple focus trap while the menu is open
      if (e.key === "Tab" && open) {
        const f = $$("button", menu);
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    list.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-n]");
      if (!b) return;
      const c = chapters.find((x) => x.n === +b.dataset.n);
      layoutChapters();
      lastFocus = null;
      setOpen(false);
      setTimeout(() => scrollToY(c.goY, 2.6), RM ? 0 : 200);
    });
    $(".to-top").addEventListener("click", () => scrollToY(0, 4));
  }

  /* =========================================================== READING FOCUS */
  function initReadingFocus() {
    const btn = $(".focus-btn");
    if (!btn) return;
    let active = false;
    const set = (next) => {
      active = next;
      document.body.classList.toggle("focus-mode", active);
      btn.setAttribute("aria-pressed", String(active));
      btn.textContent = active ? "Focus on" : "Focus";
      // When focus mode is enabled, pause already-loaded decorative footage.
      $("body").querySelectorAll("video[data-src]").forEach((v) => {
        if (active) v.pause();
      });
    };
    btn.addEventListener("click", () => set(!active));
    window.addEventListener("keydown", (e) => {
      if (e.target.matches("input,textarea,select,[contenteditable=\"true\"]")) return;
      if (e.key.toLowerCase() === "f" && !e.ctrlKey && !e.metaKey && !e.altKey) set(!active);
    });
  }

  /* ===================================================== ARCHITECTURAL DNA */
  function initDNAFocus() {
    const section = $("#dna");
    const panel = $(".dna-focus", section);
    if (!section || !panel) return;
    const cards = $$(".dna-orbit article", section);
    const title = $("h3", panel), body = $("p", panel), close = $(".dna-focus-close", panel), jump = $(".dna-focus-jump", panel);

    const open = (card) => {
      title.textContent = $("h3", card)?.textContent || "Architectural feature";
      body.textContent = $("p", card)?.textContent || "";
      panel.hidden = false;
      cards.forEach((c) => c.classList.toggle("is-focus", c === card));
      close.focus();
    };
    const hide = () => {
      panel.hidden = true;
      cards.forEach((c) => c.classList.remove("is-focus"));
    };
    cards.forEach((card) => {
      const trigger = (e) => {
        if (e.target.closest("button") && e.target.closest("button") !== $(".dna-focus-link", card)) return;
        open(card);
      };
      card.addEventListener("click", trigger);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(card); }
      });
      $(".dna-focus-link", card)?.addEventListener("click", (e) => { e.stopPropagation(); open(card); });
    });
    close.addEventListener("click", hide);
    jump.addEventListener("click", () => {
      hide();
      const c = chapters.find((x) => x.n === 16);
      if (c) { layoutChapters(); scrollToY(c.goY, RM ? 0 : 2.0); }
    });
    window.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) hide(); });
  }

  /* ===================================================== CONCEPT DIAGRAM (09) */
  function initConceptDiagram() {
    const why = $("#why");
    if (!why) return;
    const diagram = $(".diagram", why), image = $("image[data-href]", why);
    const setImg = () => { if (image && !image.getAttribute("href")) image.setAttribute("href", image.dataset.href); };
    new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setImg(); }, { rootMargin: "1600px 0px" }).observe(why);

    const io = new IntersectionObserver((es) => {
      es.forEach((e) => {
        if (!e.isIntersecting) return;
        const c = e.target;
        $$(".concept", why).forEach((x) => x.classList.toggle("on", x === c));
        diagram.dataset.active = c.dataset.c;
      });
    }, { rootMargin: "-42% 0px -42% 0px" });
    $$(".concept", why).forEach((c) => io.observe(c));
    const head = new IntersectionObserver((es) => {
      es.forEach((e) => { if (e.isIntersecting) { diagram.dataset.active = "0"; $$(".concept", why).forEach((x) => x.classList.remove("on")); } });
    }, { rootMargin: "-40% 0px -40% 0px" });
    head.observe($(".why-head", why));
  }

  /* ================================================================ REVEALS */
  function initReveals() {
    if (!hasGSAP || !window.ScrollTrigger || RM) return;
    ScrollTrigger.batch(".reveal", {
      start: "top 88%", once: true,
      onEnter: (els) => gsap.to(els, { opacity: 1, y: 0, duration: 1.2, stagger: 0.12, ease: "power3.out", overwrite: true }),
    });
  }

  /* ================================================================= INTRO */
  function prepareIntro() {
    $$("[data-split]").forEach((h) => {
      const label = h.getAttribute("aria-label") || h.textContent;
      h.setAttribute("aria-label", label);
      $$(":scope > span", h).forEach((span) => {
        const text = span.textContent;
        span.textContent = "";
        span.setAttribute("aria-hidden", "true");
        const w = document.createElement("span");
        w.className = "w";
        [...text].forEach((ch) => {
          const c = document.createElement("span");
          c.className = "ch";
          c.textContent = ch;
          w.appendChild(c);
        });
        span.appendChild(w);
      });
    });
    if (hasGSAP && !RM) {
      gsap.set(".title .ch", { yPercent: 115 });
      gsap.set([".cap-intro .kicker", ".cap-intro .lede", ".cap-intro .cue"], { opacity: 0 });
    }
  }
  function playIntro() {
    if (!hasGSAP || RM) return;
    const tl = gsap.timeline({ defaults: { ease: "power4.out" } });
    tl.to(".cap-intro .kicker", { opacity: 1, duration: 1.4, ease: "power2.out" }, 0.1)
      .to(".title .ch", { yPercent: 0, duration: 1.6, stagger: { each: 0.05, from: "start" } }, 0.2)
      .to(".cap-intro .lede", { opacity: 1, duration: 1.6, ease: "power2.out" }, 1.4)
      .to(".cap-intro .cue", { opacity: 1, duration: 1.4, ease: "power2.out" }, 2.1);
  }

  /* ================================================================ LOADER */
  /**
   * initLoader() — waits for fonts, the first poster and the first (approach) video,
   * with an honest progress bar. Never blocks longer than ~9 s.
   */
  async function initLoader(Scrub) {
    const bar = $(".ld-bar i"), pct = $(".ld-pct"), loader = $("#loader");
    const parts = { fonts: 0, poster: 0, video: 0 };
    const first = $("video[data-src]");
    let shown = 0, alive = true;
    const t0 = performance.now();

    const paint = () => {
      if (!alive) return;
      const real = parts.fonts * 0.08 + parts.poster * 0.07 + parts.video * 0.85;
      shown += (real - shown) * 0.12;
      bar.style.transform = `scaleX(${shown.toFixed(4)})`;
      pct.textContent = Math.round(shown * 100) + "%";
      requestAnimationFrame(paint);
    };
    paint();

    const posterReady = new Promise((res) => {
      const im = new Image();
      im.onload = im.onerror = () => { parts.poster = 1; res(); };
      im.src = first.getAttribute("poster") || "assets/posters/01-approach.jpg";
    });
    // The first poster + fonts are enough to enter the experience. The first
    // video is requested after the loader disappears, so a large MP4 never
    // becomes the critical path for first paint.
    const tasks = [
      (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => { parts.fonts = 1; }),
      posterReady,
    ];
    await Promise.race([Promise.all(tasks), sleep(3500)]);
    parts.fonts = parts.poster = parts.video = 1;
    while (shown < 0.985 || performance.now() - t0 < 550) await sleep(30);
    alive = false;
    bar.style.transform = "scaleX(1)"; pct.textContent = "100%";
    await sleep(250);

    return new Promise((res) => {
      const done = () => { loader.remove(); res(); };
      if (hasGSAP && !RM) gsap.to(loader, { opacity: 0, duration: 1.0, ease: "power2.inOut", onComplete: done });
      else done();
    }).then(() => {
      // Warm only the opening shot after first paint. Poster remains visible
      // until the native video is ready.
      if (first) setTimeout(() => Scrub.load(first), 80);
    });
  }

  /* ============================================================= SMOOTH SCROLL */
  function initSmoothScroll() {
    if (RM || typeof window.Lenis === "undefined" || !hasGSAP) return;
    lenis = new Lenis({
      lerp: 0.078, wheelMultiplier: 0.9, smoothWheel: true,
      syncTouch: true, syncTouchLerp: 0.075, touchInertiaMultiplier: 18,
    });
    if (window.ScrollTrigger) lenis.on("scroll", ScrollTrigger.update);
    gsap.ticker.add((t) => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
    lenis.stop(); // locked until the loader finishes
  }

  /* ================================================= LATER CHAPTER INTERACTIONS */
  function initLaterChapterInteractions() {
    // Archive plates: click to pull one photograph forward.
    const archiveFigs = $$("#archive-return .archive-wall figure");
    archiveFigs.forEach((fig) => {
      fig.setAttribute("tabindex", "0");
      fig.setAttribute("role", "button");
      fig.setAttribute("aria-pressed", "false");
      const select = () => {
        archiveFigs.forEach((x) => { x.classList.remove("selected"); x.setAttribute("aria-pressed", "false"); });
        fig.classList.add("selected");
        fig.setAttribute("aria-pressed", "true");
      };
      fig.addEventListener("click", select);
      fig.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(); }
      });
    });

    // Interior cards become a small room index: the selected room rises forward.
    const returnCards = $$("#return-inside .return-cards article");
    returnCards.forEach((card) => {
      card.setAttribute("tabindex", "0");
      card.setAttribute("role", "button");
      card.setAttribute("aria-pressed", "false");
      const select = () => {
        returnCards.forEach((x) => { x.classList.remove("selected"); x.setAttribute("aria-pressed", "false"); });
        card.classList.add("selected");
        card.setAttribute("aria-pressed", "true");
      };
      card.addEventListener("click", select);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(); }
      });
    });

    // Detail plates: selecting one swaps the large background image so the
    // section behaves like an editorial contact sheet instead of four static cards.
    const detail = $("#detail-reading");
    const detailMain = $("#detail-reading .detail-main img");
    const detailFigs = $$("#detail-reading .detail-strip figure");
    detailFigs.forEach((fig) => {
      fig.setAttribute("tabindex", "0");
      fig.setAttribute("role", "button");
      fig.setAttribute("aria-pressed", "false");
      const select = () => {
        const img = $("img", fig);
        const url = img && (img.currentSrc || img.src);
        if (!url || !detailMain) return; // strip image not fetched yet: keep the current picture
        detailMain.src = url;
        detailFigs.forEach((x) => { x.classList.remove("selected"); x.setAttribute("aria-pressed", "false"); });
        fig.classList.add("selected");
        fig.setAttribute("aria-pressed", "true");
        if (detail) detail.classList.add("detail-selected");
      };
      fig.addEventListener("click", select);
      fig.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(); }
      });
    });
  }

  /* ================================================================== BOOT */
  function boot() {
    collectChapters();
    prepareIntro();
    initSmoothScroll();

    const Scrub = initVideoScrubbing();
    const Engine = initChapterAnimations(Scrub);
    const HG = initHorizontalGallery();
    const Parallax = initImageParallax(Engine);
    const Progress = initProgressIndicator();
    initNavigation();
    initReadingFocus();
    initDNAFocus();
    initLaterChapterInteractions();
    initConceptDiagram();
    initReveals();

    /* Layout geometry (section tops, gallery tops, chapter anchors, page height) is measured
       here, never inside the per-frame loop. */
    const measureGeometry = () => {
      Engine.measure();
      HG.measure();
      view.max = root.scrollHeight - view.vh;
      layoutChapters();
    };
    const relayout = () => {
      measure();
      HG.relayout();
      if (window.ScrollTrigger) ScrollTrigger.refresh();
      measureGeometry();
      wake();
    };
    let rl = 0;
    const scheduleRelayout = () => { if (!rl) rl = requestAnimationFrame(() => { rl = 0; relayout(); }); };

    let lastW = window.innerWidth, rz = 0;
    const coarse = window.matchMedia("(pointer: coarse)");
    window.addEventListener("resize", () => {
      // Touch browsers fire resize when the URL bar shows/hides; the maths uses a 100vh probe
      // so a height-only change needs no relayout (and used to cause a jump + full refresh).
      if (coarse.matches && window.innerWidth === lastW) return;
      lastW = window.innerWidth;
      clearTimeout(rz);
      rz = setTimeout(scheduleRelayout, 150);
    }, { passive: true });
    window.addEventListener("load", scheduleRelayout);
    if (document.fonts) document.fonts.ready.then(scheduleRelayout);
    relayout();

    // Late layout shifts (fonts, images, gallery heights) only need a re-measure, not a full relayout.
    if (window.ResizeObserver) {
      let mq = 0;
      new ResizeObserver(() => {
        if (mq) return;
        mq = requestAnimationFrame(() => { mq = 0; measureGeometry(); wake(); });
      }).observe($("#main"));
    }

    /* One ticker drives everything: video easing, layers, galleries, HUD.
       It does no work while the page is not scrolling and nothing is easing. */
    let last = performance.now(), lastY = -1, busy = true;
    function tick() {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const y = window.scrollY;
      if (y === lastY && !dirty && !busy) return;
      lastY = y;
      dirty = false;
      view.y = y;
      busy = Engine.frame(dt, now);
      if (HG.frame(dt)) busy = true;
      if (Parallax.frame(dt)) busy = true;
      Progress.frame(y);
    }
    if (hasGSAP) gsap.ticker.add(tick);
    else (function loop() { tick(); requestAnimationFrame(loop); })();

    // Re-measure once the layout has settled a few times (images/fonts).
    [400, 1500, 3500].forEach((ms) => setTimeout(() => { measureGeometry(); wake(); }, ms));

    initLoader(Scrub).then(() => {
      root.classList.remove("loading");
      window.scrollTo(0, 0);
      mediaOpen = true; // deferred posters / stills / videos may start now
      relayout();
      if (lenis) lenis.start();
      playIntro();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
