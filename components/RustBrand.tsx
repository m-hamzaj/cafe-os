// RUST Coffee Shop brand pieces: the arch mark, the wordmark and the larger
// decorative illustrations. All SVG, coloured from the theme variables so the
// same pieces work on the beige owner screens and the dark counter.

/** The arch mark: a cup under a terracotta sun, inside a dusky red arch. */
export function RustMark({ size = 40, animated = false }: { size?: number; animated?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden className="shrink-0">
      <path d="M4 46V22C4 11 13 2 24 2s20 9 20 20v24Z" fill="var(--brand)" />
      <circle cx="24" cy="22" r="9" fill="var(--accent)" opacity="0.9" />
      <g className={animated ? "rust-steam" : undefined} stroke="var(--bg)" strokeWidth="1.6" fill="none" strokeLinecap="round">
        <path d="M19 20c-1.5-2 1.5-3 0-5" />
        <path d="M24 19c-1.5-2 1.5-3 0-5" />
        <path d="M29 20c-1.5-2 1.5-3 0-5" />
      </g>
      <path d="M13 27h20v4a10 10 0 0 1-10 10 10 10 0 0 1-10-10Z" fill="var(--bg)" />
      <path d="M33 29h2.5a3.5 3.5 0 0 1 0 7H31" fill="none" stroke="var(--bg)" strokeWidth="2" />
      <path d="M9 44h30" stroke="var(--bg)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** Mark plus "RUST / coffee shop" lockup, used in the top bars. */
export function RustWordmark({ size = 36 }: { size?: number }) {
  return (
    <span className="flex items-center gap-2.5">
      <RustMark size={size} />
      <span className="flex flex-col leading-none">
        <span className="font-display text-xl font-bold tracking-[0.18em] text-ink">RUST</span>
        <span className="font-display text-xs italic text-accent">coffee shop</span>
      </span>
    </span>
  );
}

/**
 * The big artwork for the login screen: a terracotta sun setting into a dusky
 * red arch, a steaming cup and scattered beans, in a flat cut-paper style.
 */
export function RustPoster({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 400 520" className={className} aria-hidden preserveAspectRatio="xMidYMid slice">
      <rect width="400" height="520" fill="var(--brand)" />
      {/* layered hills of clay and rose */}
      <path d="M0 360C80 320 140 340 200 330s140-40 200-20v210H0Z" fill="var(--rose)" opacity="0.55" />
      {/* the arch window */}
      <path d="M90 470V230c0-61 49-110 110-110s110 49 110 110v240Z" fill="#f1e6d6" />
      {/* sun */}
      <circle cx="200" cy="250" r="72" fill="var(--accent)" />
      <g stroke="var(--brand)" strokeWidth="3" opacity="0.35">
        <path d="M128 268h144M134 290h132M146 312h108" />
      </g>
      {/* rolling ground inside the arch */}
      <path d="M90 360c40-24 80-24 110-10s70 14 110-6v126H90Z" fill="var(--clay)" />
      <path d="M90 400c50-20 90-12 120 0s60 10 100-8v78H90Z" fill="var(--accent)" opacity="0.75" />
      {/* cup */}
      <g transform="translate(150 330)">
        <g className="rust-steam" stroke="#fbf6ee" strokeWidth="4" fill="none" strokeLinecap="round">
          <path d="M28 -6c-6-8 6-12 0-22" />
          <path d="M50 -10c-6-8 6-12 0-22" />
          <path d="M72 -6c-6-8 6-12 0-22" />
        </g>
        <path d="M6 8h88v18c0 26-20 46-44 46S6 52 6 26Z" fill="#fbf6ee" />
        <path d="M94 16h8a14 14 0 0 1 0 28h-12" fill="none" stroke="#fbf6ee" strokeWidth="7" />
        <path d="M6 18h88" stroke="var(--brand)" strokeWidth="3" opacity="0.4" />
        <ellipse cx="50" cy="80" rx="62" ry="8" fill="#2e1b17" opacity="0.25" />
      </g>
      {/* beans */}
      {[
        [48, 90, -20],
        [350, 140, 30],
        [330, 420, -40],
        [60, 440, 15],
        [370, 60, 60],
      ].map(([x, y, r], i) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${r})`}>
          <ellipse rx="14" ry="20" fill="var(--clay)" />
          <path d="M0 -17c-6 10 6 22 0 34" stroke="var(--brand)" strokeWidth="2.5" fill="none" />
        </g>
      ))}
      {/* sparkles */}
      <g fill="#f1e6d6">
        <circle cx="120" cy="60" r="3" />
        <circle cx="300" cy="90" r="2" />
        <circle cx="40" cy="260" r="2.5" />
        <circle cx="365" cy="300" r="2" />
      </g>
    </svg>
  );
}

/** A small sprig of beans used as a section flourish. */
export function BeanSprig({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 24" className={className} aria-hidden>
      <path d="M2 12h116" stroke="var(--clay)" strokeWidth="1.5" strokeDasharray="2 5" strokeLinecap="round" />
      {[40, 60, 80].map((x, i) => (
        <g key={x} transform={`translate(${x} 12) rotate(${i === 1 ? 0 : i === 0 ? -30 : 30})`}>
          <ellipse rx="6" ry="9" fill={i === 1 ? "var(--accent)" : "var(--brand)"} />
          <path d="M0 -7c-3 4 3 10 0 14" stroke="var(--bg)" strokeWidth="1.4" fill="none" />
        </g>
      ))}
    </svg>
  );
}
