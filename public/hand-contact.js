// Intersect only the time that both hands are moving toward their drops.
export function handPosition(move, time) {
  const t = Math.max(0, Math.min(1, (time - move.start) / move.duration));
  const progress = move.linear ? t : t * t * (3 - 2 * t);
  return {
    x: move.from.x + (move.to.x - move.from.x) * progress,
    y: move.from.y + (move.to.y - move.from.y) * progress,
  };
}

export function handContact(a, b, past, now) {
  const start = Math.max(a.start, b.start, past);
  const end = Math.min(a.start + a.duration, b.start + b.duration, now);
  if (end < start) return null;

  const separation = (time) => {
    const pa = handPosition(a, time);
    const pb = handPosition(b, time);
    return { x: pa.x - pb.x, y: pa.y - pb.y };
  };
  const radiusSquared = (a.radius + b.radius) ** 2;
  // Break a slow frame into short segments so a fast crossing can still register.
  const steps = Math.max(1, Math.ceil((end - start) / 16));
  for (let step = 0; step < steps; step++) {
    const left = start + (end - start) * step / steps;
    const right = start + (end - start) * (step + 1) / steps;
    const from = separation(left);
    const to = separation(right);
    const offset = from.x ** 2 + from.y ** 2 - radiusSquared;
    if (offset <= 0) return left;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const speed = dx ** 2 + dy ** 2;
    const approach = from.x * dx + from.y * dy;
    const discriminant = approach ** 2 - speed * offset;
    if (speed > 0 && approach < 0 && discriminant >= 0) {
      const fraction = (-approach - Math.sqrt(discriminant)) / speed;
      if (fraction <= 1) return left + fraction * (right - left);
    }
  }
  return null;
}
