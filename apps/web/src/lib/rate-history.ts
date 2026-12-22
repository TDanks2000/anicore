export interface RateSample {
  at: number;
  rate: number;
}

const WINDOW_MS = 30 * 60_000;
const MIN_SPACING_MS = 10_000;

/** Speed readings collected while the dashboard is open; the API keeps no history. */
export function appendRateSample(samples: RateSample[], next: RateSample): RateSample[] {
  const last = samples.at(-1);
  if (last && next.at - last.at < MIN_SPACING_MS) return samples;
  return [...samples.filter((sample) => next.at - sample.at <= WINDOW_MS), next];
}

/** SVG polyline points, scaled from zero so a slowdown reads as a drop. */
export function ratePoints(samples: RateSample[], width: number, height: number): string {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last || samples.length < 2) return "";
  const span = last.at - first.at;
  const peak = Math.max(...samples.map((sample) => sample.rate)) || 1;
  return samples
    .map((sample) => {
      const x = ((sample.at - first.at) / span) * width;
      const y = height - 1 - (sample.rate / peak) * (height - 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}
