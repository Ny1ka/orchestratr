/** The Orchestratr lockup: mark and outlined wordmark. Both versions load; the theme shows one (the wordmark is never retyped). */
export function Logo({ height = 28 }: { height?: number }) {
  const width = Math.round((height * 276) / 48);
  return (
    <span className="orx-logo" style={{ height }}>
      <img src="/brand/orchestratr-lockup-on-dark.svg" alt="Orchestratr" width={width} height={height} className="orx-logo--on-dark" />
      <img src="/brand/orchestratr-lockup-on-light.svg" alt="Orchestratr" width={width} height={height} className="orx-logo--on-light" />
    </span>
  );
}
