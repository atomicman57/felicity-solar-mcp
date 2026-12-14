interface GridPoint {
  observedAt?: string | undefined;
  date?: string | undefined;
  time?: string | undefined;
  gridOn: boolean | null;
}
interface PreviousPoint extends GridPoint {
  observedAt: string;
  onSince?: string | null;
  lastSeenOnAt?: string | null;
}
// These are observation times, not promises of exact electrical switching times.
export function gridTiming(
  samples: GridPoint[],
  current: GridPoint | null,
  previous: PreviousPoint | null = null,
) {
  const time = (s: GridPoint) => s.observedAt ?? `${s.date}T${s.time}:00+01:00`;
  const points = samples
    .filter((s) => typeof s.gridOn === "boolean")
    .map((s) => ({ ...s, observedAt: time(s) }));
  if (current?.observedAt && typeof current.gridOn === "boolean")
    points.push({ ...current, observedAt: current.observedAt });
  points.sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
  let onSince: string | null = null,
    lastSeenOnAt: string | null = null,
    last: (GridPoint & { observedAt: string }) | null = null;
  for (const point of points) {
    if (point.gridOn) {
      if (!last?.gridOn || Date.parse(point.observedAt) - Date.parse(last.observedAt) > 360000)
        onSince = point.observedAt;
      lastSeenOnAt = point.observedAt;
    } else onSince = null;
    last = point;
  }
  if (previous && last) {
    if (
      previous.lastSeenOnAt &&
      Date.parse(previous.lastSeenOnAt) <= Date.parse(last.observedAt) &&
      (!lastSeenOnAt || Date.parse(previous.lastSeenOnAt) > Date.parse(lastSeenOnAt))
    )
      lastSeenOnAt = previous.lastSeenOnAt;
    const gap = Date.parse(last.observedAt) - Date.parse(previous.observedAt);
    const interveningOff = points.some(
      (p) => !p.gridOn && Date.parse(p.observedAt) > Date.parse(previous.observedAt),
    );
    if (
      last.gridOn &&
      previous.gridOn &&
      gap >= 0 &&
      gap <= 360000 &&
      !interveningOff &&
      previous.onSince &&
      (!onSince || Date.parse(previous.onSince) < Date.parse(onSince))
    )
      onSince = previous.onSince;
  }
  return {
    gridOn: last?.gridOn ?? null,
    observedAt: last?.observedAt ?? null,
    onSince,
    lastSeenOnAt,
  };
}
