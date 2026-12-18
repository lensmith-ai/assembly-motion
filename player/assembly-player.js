/* assembly-motion player: stack the layers of a manifest (render-layers.mjs) and play the assembly once in view.
   Vanilla JS, no build step, no dependencies. Load assembly-player.css with it. A classic script: it defines
   globalThis.AssemblyMotion (and works as an ES module import too, through the same global).

     const m = await (await fetch('layers/manifest.json')).json();
     const a = AssemblyMotion.mount(document.querySelector('#band'), m, { base: 'layers/' });
     a.play();   // replay on demand (a button, a test)

   Options (all optional):
     base          url prefix for each layer's file (default: the manifest's own src)
     choreography  { id: { at: s, from: px } }; default: manifest.choreography, else AssemblyMotion.plan()
     frameParts    ids that land as the plinth, with no ring; default: manifest.frameParts
     ringDelay     s after a part's start that its ring flashes (default 0.3 = the latch moment)
     threshold     share of the picture in view before it plays (default 0.3)
     replay        true: play again each time it re-enters the view (default false: once)
     label         an accessible name; default: the picture is decorative (aria-hidden)
     decodeTimeout ms after which, if the layers are not all decoded yet, the finished picture shows meanwhile
                   (default 4000; 0: stay hidden, for a page that shows its own still). The assembly still plays as
                   soon as every layer is decoded, however late (a slow load must play a moment later,
                   never not at all). If a layer fails, the finished picture shows and no assembly or ring runs.
     late          accepted for older callers and ignored
   A move may be { at, from, kind: 'lift', open }: the layer shows at its closed place (from px BELOW its seat)
   from `at`, and at `open` s rises to its seat (a lid that lifts off; no ring). Default kind: the drop.
   Rules this keeps: it plays once in view; reduced motion shows the finished picture
   (the CSS turns every animation off); only transform and opacity animate. Without IntersectionObserver it
   plays at once. If this script never runs, the stacked layers simply show the finished picture. */
(function (root) {
  'use strict';

  /* a default build order when the manifest carries none: the plinth (frameParts) lands first, quickly,
     then every other part in paint order, 0.2 s apart. Hand-tune the order for the story you want to tell. */
  function plan(manifest, frameParts) {
    const frame = new Set(frameParts || manifest.frameParts || []);
    const out = {};
    let i = 0;
    for (const id of manifest.order) if (frame.has(id)) out[id] = { at: Math.round(i++ * 0.1 * 100) / 100, from: 6 };
    const start = frame.size ? 0.35 + (frame.size - 1) * 0.1 : 0;
    let j = 0;
    for (const id of manifest.order) if (!frame.has(id)) out[id] = { at: Math.round((start + j++ * 0.2) * 100) / 100, from: 8 };
    return out;
  }

  function mount(container, manifest, opts) {
    opts = opts || {};
    const doc = container.ownerDocument;
    const frameParts = new Set(opts.frameParts || manifest.frameParts || []);
    const moves = opts.choreography || manifest.choreography || plan(manifest, [...frameParts]);
    const ringDelay = opts.ringDelay == null ? 0.3 : opts.ringDelay;
    const F = manifest.frame;

    const machine = doc.createElement('span');
    machine.className = 'am-machine';
    machine.style.width = `${F.width}px`;
    machine.style.height = `${F.height}px`;
    if (opts.label) {
      machine.setAttribute('role', 'img');
      machine.setAttribute('aria-label', opts.label);
    } else machine.setAttribute('aria-hidden', 'true');

    const imgs = [];
    for (const l of manifest.layers) {
      const mv = moves[l.id] || { at: 0, from: 6 };
      const img = doc.createElement('img');
      imgs.push(img);
      img.className = 'am-layer';
      img.dataset.part = l.id;
      img.src = opts.base != null ? opts.base + l.file : l.src;
      img.alt = '';
      img.width = l.box[2];
      img.height = l.box[3];
      img.decoding = 'async';
      img.draggable = false;
      Object.assign(img.style, { left: `${l.box[0]}px`, top: `${l.box[1]}px`, width: `${l.box[2]}px`, height: `${l.box[3]}px` });
      img.style.setProperty('--at', `${mv.at}s`);
      img.style.setProperty('--from', `${-mv.from}px`);
      if (mv.kind === 'lift') {
        img.classList.add('am-lift');
        img.style.setProperty('--closed', `${mv.from}px`);
        img.style.setProperty('--open', `${mv.open}s`);
      }
      machine.appendChild(img);
    }
    // the rings come after every layer, so they sit above the whole stack
    for (const l of manifest.layers) {
      if (frameParts.has(l.id) || !l.seat) continue;
      const ring = doc.createElement('i');
      ring.className = 'am-seat';
      ring.dataset.seat = l.id;
      ring.style.left = `${l.seat[0]}%`;
      ring.style.top = `${l.seat[1]}%`;
      ring.style.setProperty('--at', `${((moves[l.id] || {}).at || 0) + ringDelay}s`);
      machine.appendChild(ring);
    }
    container.appendChild(machine);

    const play = () => {
      machine.removeAttribute('data-am-play');
      void machine.offsetWidth; // restart the CSS animations
      machine.setAttribute('data-am-play', 'on');
    };
    const view = doc.defaultView;
    const reduced = view.matchMedia && view.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The assembly starts only once every layer image is decoded. A ring is pure CSS: started early it would flash on
    // an empty seat while a slow layer is still on its way. A timeout is
    // never treated as a decode. A slow load is not a reason to skip the motion either: giving up after the
    // wait would leave the picture static for good on a slow network.
    // ready resolves true when every layer has decoded, however late; false only when a layer failed.
    const limit = opts.decodeTimeout == null ? 4000 : opts.decodeTimeout;
    const decoded = (i) => (i.decode ? i.decode().then(() => i.naturalWidth > 0, () => i.complete && i.naturalWidth > 0)
      : new Promise((r) => { if (i.complete) r(i.naturalWidth > 0); else { i.addEventListener('load', () => r(true)); i.addEventListener('error', () => r(false)); } }));
    const ready = Promise.all(imgs.map(decoded)).then((oks) => oks.every(Boolean));
    let settled = false;
    ready.then(() => { settled = true; });
    // meanwhile, after decodeTimeout, the finished picture shows (its layers appear as they arrive); 0 keeps it hidden
    if (limit > 0 && Number.isFinite(limit)) view.setTimeout(() => { if (!settled && machine.getAttribute('data-am-play') === 'wait') machine.removeAttribute('data-am-play'); }, limit);
    const playWhenReady = () => ready.then((ok) => {
      if (!ok) machine.removeAttribute('data-am-play'); // a layer failed: the finished picture, no assembly, no ring
      else if (machine.getAttribute('data-am-play') !== 'on') play();
    });
    let io = null;
    if (reduced) {
      // nothing to do: no data-am-play, the stack rests assembled
    } else if (!('IntersectionObserver' in view)) {
      machine.setAttribute('data-am-play', 'wait');
      playWhenReady();
    } else {
      machine.setAttribute('data-am-play', 'wait'); // hidden until it first comes into view
      io = new view.IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (e.isIntersecting && e.intersectionRatio >= (opts.threshold == null ? 0.3 : opts.threshold)) {
              playWhenReady();
              if (!opts.replay) io.disconnect();
            } else if (opts.replay && !e.isIntersecting) {
              machine.setAttribute('data-am-play', 'wait');
            }
          }
        },
        { threshold: [0, opts.threshold == null ? 0.3 : opts.threshold] },
      );
      io.observe(machine);
    }
    const lastEnd = Math.max(
      Math.max(...manifest.layers.map((l) => (moves[l.id] || { at: 0 }).at)) + Math.max(0.5, ringDelay + 0.42),
      ...manifest.layers.map((l) => ((moves[l.id] || {}).kind === 'lift' ? moves[l.id].open + 0.6 : 0)),
    );
    return {
      element: machine,
      ready,
      play,
      duration: Math.round(lastEnd * 1000) / 1000, // seconds, with the default CSS timings
      destroy() {
        if (io) io.disconnect();
        machine.remove();
      },
    };
  }

  root.AssemblyMotion = { mount, plan, version: 1 };
})(typeof globalThis !== 'undefined' ? globalThis : window);
