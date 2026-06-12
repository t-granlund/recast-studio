// transitions.js — ffmpeg filter-graph snippets for clip transitions.
//
// Each exported function takes the *duration in seconds* of clip A (the
// outgoing clip) and returns an object describing:
//   { filterName, duration, offset }
// which compose.js uses to build the xfade filter_complex expression.
//
// The xfade filter requires both clips to be present as separate inputs;
// compose.js is responsible for wiring the graph.  These helpers just
// encapsulate the per-transition constants.

/**
 * 1-second crossfade (fade to transparent → fade in next).
 * @param {number} aDuration  Duration of the outgoing clip in seconds.
 * @returns {{ filterName: string, duration: number, offset: number }}
 */
export function crossfade(aDuration) {
  const duration = 1.0;
  return {
    filterName: 'fade',
    duration,
    offset: Math.max(0, aDuration - duration),
  };
}

/**
 * 0.8-second dip-to-black transition.
 * @param {number} aDuration  Duration of the outgoing clip in seconds.
 * @returns {{ filterName: string, duration: number, offset: number }}
 */
export function dipToBlack(aDuration) {
  const duration = 0.8;
  return {
    filterName: 'fadeblack',
    duration,
    offset: Math.max(0, aDuration - duration),
  };
}

/**
 * 0.6-second slide-left transition.
 * @param {number} aDuration  Duration of the outgoing clip in seconds.
 * @returns {{ filterName: string, duration: number, offset: number }}
 */
export function slide(aDuration) {
  const duration = 0.6;
  return {
    filterName: 'slideleft',
    duration,
    offset: Math.max(0, aDuration - duration),
  };
}

/**
 * Resolve a manifest transition string to the appropriate transition function.
 * Returns null for an unrecognised or absent transition (hard cut).
 *
 * @param {string|undefined} name  Transition name from manifest clip entry.
 * @returns {Function|null}
 */
export function resolveTransition(name) {
  switch (name) {
    case 'crossfade':   return crossfade;
    case 'dip-to-black': return dipToBlack;
    case 'slide':       return slide;
    default:            return null;
  }
}

/**
 * Build an xfade video filter expression for two input labels.
 *
 * @param {string} labelA      filter_complex label for outgoing video stream, e.g. "[v0]"
 * @param {string} labelB      filter_complex label for incoming video stream, e.g. "[v1]"
 * @param {string} labelOut    filter_complex label for the merged output, e.g. "[xf0]"
 * @param {string} filterName  xfade transition name, e.g. "fade", "fadeblack", "slideleft"
 * @param {number} duration    Transition duration in seconds.
 * @param {number} offset      Offset (seconds from start of clip A) at which xfade begins.
 * @returns {string}           A complete filter_complex segment string.
 */
export function buildXfadeFilter(labelA, labelB, labelOut, filterName, duration, offset) {
  return `${labelA}${labelB}xfade=transition=${filterName}:duration=${duration}:offset=${offset.toFixed(3)}${labelOut}`;
}

/**
 * Build an acrossfade audio filter expression for two audio input labels.
 * Keeps the cross-fade duration in sync with the video transition.
 *
 * @param {string} labelA      filter_complex label for outgoing audio stream.
 * @param {string} labelB      filter_complex label for incoming audio stream.
 * @param {string} labelOut    filter_complex label for the merged audio output.
 * @param {number} duration    Cross-fade duration in seconds.
 * @returns {string}
 */
export function buildAcrossfadeFilter(labelA, labelB, labelOut, duration) {
  return `${labelA}${labelB}acrossfade=d=${duration}:c1=tri:c2=tri${labelOut}`;
}
