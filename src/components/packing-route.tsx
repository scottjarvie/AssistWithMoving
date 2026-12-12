/** Folded plan, swing clearances and a taped carton on its way to the kitchen. */
export function PackingRoute({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 384 228"
      fill="none"
      stroke="var(--foreground)"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g transform="rotate(-6 242 114)">
        <path
          fill="var(--card)"
          stroke="var(--border)"
          d="M97 19h259v177H97z"
        />
        <path
          stroke="var(--border)"
          strokeDasharray="3 4"
          d="M178 19v177M273 19v177"
        />
        <path
          stroke="var(--primary)"
          strokeWidth="4"
          d="M119 169V44h212v125h-61m-32 0H119m83-125v39m0 26v60m0-68h47m30 0h52"
        />
        <g stroke="var(--primary)" strokeWidth="1.4">
          <path d="M238 169v-32q32 0 32 32m-21-68V71q30 0 30 30m-77 8h-26q0-26 26-26" />
          <path d="M131 33h187m-187-4v8m187-8v8m24 15v108m-4 0h8m-8-108h8" />
          <path d="M212 51h31v6h-31zM323 112h-31v48h31zM297 118h21v10h-21zM297 132h21v10h-21z" />
        </g>
      </g>
      <path
        fill="var(--secondary)"
        stroke="none"
        d="m9 170 101 51 93-41-104-46z"
      />
      <path fill="var(--card)" d="m23 90 77-36 83 36v82l-77 37-83-39z" />
      <path
        fill="var(--accent)"
        fillOpacity=".38"
        d="m23 90 77-36 83 36-77 37z"
      />
      <path
        fill="var(--accent)"
        fillOpacity=".18"
        d="m23 90 83 37v82l-83-39z"
      />
      <path
        fill="var(--accent)"
        d="m54 75 18-8 82 37v24l-5-1-4 5-4-1-5 6v-25z"
      />
      <path d="m23 90 83 37 77-37m-77 37v82M61 72l84 37" />
      <g transform="matrix(1 .46 0 1 36 113)">
        <rect width="56" height="38" rx="2" fill="var(--background)" />
        <path d="M7 9h40M7 15h23M7 24v7m4-7v7m3-7v7m6-7v7m8-7v7m3-7v7m5-7v7m4-7v7" />
      </g>
      <path d="M119 181v-19l-5 8m5-8 5 4m10 8v-19l-5 8m5-8 5 3m-25 30 26-12" />
      <g stroke="var(--status-warn)" strokeWidth="3">
        <path
          strokeDasharray="5 7"
          d="M166 149c62 13 96-5 82-26-12-20-43 8-16 12 42 6 46-53 72-66"
        />
        <path d="m290 66 16 2-4 15" />
      </g>
      <path stroke="var(--primary)" d="M46 38v16m-8-8h16m265 143v16m-8-8h16" />
    </svg>
  );
}
