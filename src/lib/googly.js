/** Inline style for one live pupil drawn over the eye-less mascot art. */
export function pupilStyle(e) {
  return [
    `left:${((e.eyeX - e.pupilW / 2) * 100).toFixed(3)}%`,
    `top:${((e.eyeY - e.pupilH / 2) * 100).toFixed(3)}%`,
    `width:${(e.pupilW * 100).toFixed(3)}%`,
    `height:${(e.pupilH * 100).toFixed(3)}%`,
    // rest position (the original art's gaze), in pupil diameters from centre
    `--rx:${((e.restX - e.eyeX) / e.pupilW).toFixed(3)}`,
    `--ry:${((e.restY - e.eyeY) / e.pupilH).toFixed(3)}`,
  ].join(';');
}
