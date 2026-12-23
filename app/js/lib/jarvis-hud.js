/* ═══════════════════════════════════════════════════════════════════
   NICE — JARVIS HUD markup (SSOT)
   The arc reactor + HUD ring stack is rendered by both the prompt panel
   (mounted globally on body) and the Schematic (inside the center column).
   This module is the single source of truth for that markup so any tweak
   to ring counts, segments, or canvas sizes lands in one place.
═══════════════════════════════════════════════════════════════════ */
const JarvisHUD = (() => {
  const ARC_SEGMENTS = 10;
  const HUD_RINGS = 6;

  // The metalwork the coils sit in: two rims, a clamp between each pair of
  // coils, and the winding round the core.
  function _housing() {
    let clamps = '';
    for (let i = 0; i < ARC_SEGMENTS; i++) {
      clamps += '<path class="jv-arc-clamp" d="M76 3.5h8l-1.6 7h-4.8z" transform="rotate(' + (i * 36 + 18) + ' 80 80)"/>';
    }
    return '<svg class="jv-arc-housing" viewBox="0 0 160 160">' +
      '<circle class="jv-arc-rim" cx="80" cy="80" r="79"/>' +
      '<circle class="jv-arc-rim2" cx="80" cy="80" r="74.5"/>' +
      '<g class="jv-arc-clamps">' + clamps + '</g>' +
      '<circle class="jv-arc-wind" cx="80" cy="80" r="35"/>' +
      '<circle class="jv-arc-lip" cx="80" cy="80" r="29"/>' +
    '</svg>';
  }

  function arcReactor() {
    const segs = '<div class="jv-arc-seg"></div>'.repeat(ARC_SEGMENTS);
    return '<div class="jv-arc-reactor" aria-hidden="true">' +
      _housing() +
      '<div class="jv-arc-ring">' + segs + '</div>' +
      '<div class="jv-arc-inner-ring"></div>' +
      '<div class="jv-arc-core"></div>' +
    '</div>';
  }

  function hud() {
    let rings = '';
    for (let i = 1; i <= HUD_RINGS; i++) rings += '<div class="jv-hud-r jv-hud-r' + i + '"></div>';
    return '<div class="jv-sch-hud" aria-hidden="true">' + rings +
      '<div class="jv-hud-ticks"></div>' +
      '<canvas class="jv-eq-canvas" width="800" height="800"></canvas>' +
    '</div>';
  }

  return { arcReactor, hud };
})();
