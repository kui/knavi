- Fix hints on the hidden part of an element that `clip-path` cuts, of itself or
  of an ancestor: the hint is now at the corner of the box around the visible
  part. Cropping by ancestors now uses what the browser computes
  (`IntersectionObserver`).
