import { Code2, Plug, Sparkles } from 'lucide-react'

/** Decorative isometric app launcher. Local geometry keeps intranet pages self-contained. */
export function MarketBanner() {
  return (
    <svg aria-hidden="true" viewBox="0 0 520 192" className="pointer-events-none absolute inset-y-0 right-0 hidden h-full w-[45%] md:block">
      <defs>
        <linearGradient id="tile" x2="1" y2="1">
          <stop stopColor="#54e2c5" /><stop offset=".62" stopColor="#0aa798" /><stop offset="1" stopColor="#007f7c" />
        </linearGradient>
        <linearGradient id="edge">
          <stop stopColor="#68dcc7"/><stop offset=".5" stopColor="#079789"/><stop offset="1" stopColor="#036961"/>
        </linearGradient>
        <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="8" cy="8" r="1" fill="#0AA798" opacity=".2"/>
        </pattern>
        <path id="plate" d="M-80 -8 Q-93 0 -80 8 L-14 45 Q0 53 14 45 L80 8 Q93 0 80 -8 L14 -45 Q0 -53 -14 -45Z"/>
        <g id="chip">
          <use href="#plate" fill="#99ded3" transform="translate(0 8)"/>
          <use href="#plate" fill="white" stroke="#c7eee7" strokeWidth="2"/>
        </g>
      </defs>
      <rect x="56" width="464" height="192" fill="url(#dots)"/>
      <g stroke="#78cfc6" fill="none" strokeDasharray="4 4">
        <path d="M25 182 142 114 282 33 422 114 533 50M28 22 147 90 289 173 521 39"/>
        <path d="M140 0 432 169 538 108M126 202 441 20"/>
      </g>
      <g transform="translate(280 75)">
        <use href="#plate" fill="#a2e9db" opacity=".38" transform="translate(0 50) scale(1.13)"/>
        <use href="#plate" stroke="#86dacc" fill="#d1f7ee" transform="translate(0 39) scale(1.06)"/>
        <use href="#plate" fill="#70cfc0" transform="translate(0 28)"/>
        <use href="#plate" fill="white" transform="translate(0 22)"/>
        <use href="#plate" fill="url(#edge)" transform="translate(0 11)"/>
        <use href="#plate" fill="url(#tile)" stroke="#87eadb"/>
        <g transform="scale(1 .58) rotate(45)" fill="white">
          {[-37, 4].flatMap(x => [-37, 4].map(y => <rect key={x + ',' + y} x={x} y={y} width="33" height="33" rx="7"/>))}
        </g>
      </g>
      {[[142, 115], [420, 67], [174, 32]].map(([x,y], i) => {
        const Icon = [Code2, Plug, Sparkles][i]
        return <g key={x} transform={`translate(${x} ${y}) scale(${i === 2 ? .36 : .48})`}>
          <use href="#chip" />
          <Icon x="-31" y="-31" width={62} height={62} stroke="#08867A" transform="scale(1 .72) rotate(-24)"/>
        </g>
      })}
      <path stroke="#0aa798" strokeWidth="2" d="M84 75h10m-5 -5v10M379 140h12m-6 -6v12M350 23h8m-4 -4v8"/>
    </svg>
  )
}
