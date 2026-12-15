import { Braces, BarChart3, Puzzle, Sparkles } from 'lucide-react'

/** A local vector illustration shared by discovery and sign-in, with no external assets. */
export function MarketBanner() {
  const satellites = [
    { x: 109, y: 97, size: 64, angle: -12, icon: Braces, color: '#3980ed' },
    { x: 433, y: 65, size: 55, angle: 12, icon: Puzzle, color: '#8563eb' },
    { x: 465, y: 192, size: 56, angle: 9, icon: BarChart3, color: '#e78326' },
    { x: 162, y: 206, size: 43, angle: -7, icon: Sparkles, color: '#08a994' },
  ]
  return (
    <svg aria-hidden="true" viewBox="0 0 560 260" className="pointer-events-none absolute inset-y-0 right-0 hidden h-full w-[46%] md:block">
      <defs>
        <linearGradient id="hub-glass" x1="0" x2=".8" y1="0" y2="1">
          <stop stopColor="#fff" /><stop offset=".56" stopColor="#d5fff8"/><stop offset="1" stopColor="#8ae6d7"/>
        </linearGradient>
        <linearGradient id="hub-band">
          <stop stopColor="#009889"/><stop offset=".08" stopColor="#5ce4cd"/>
          <stop offset=".47" stopColor="#08beae"/><stop offset=".51" stopColor="#0e9b94"/>
          <stop offset=".91" stopColor="#007572"/><stop offset="1" stopColor="#00bbb2"/>
        </linearGradient>
        <linearGradient id="hub-top" x2=".65" y2="1">
          <stop stopColor="#69f5ce"/><stop offset=".55" stopColor="#0fc5aa"/><stop offset="1" stopColor="#00988f"/>
        </linearGradient>
        <linearGradient id="hub-shine" x2=".25" y2="1">
          <stop stopColor="white" stopOpacity=".42"/><stop offset="1" stopColor="white" stopOpacity="0"/>
        </linearGradient>
        <pattern id="hub-grid" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="8" cy="8" r="1" fill="#189d9c" opacity=".25"/>
        </pattern>
        <radialGradient id="hub-fade">
          <stop stopColor="white"/><stop offset="1" stopColor="white" stopOpacity="0"/>
        </radialGradient>
        <mask id="hub-mask"><rect width="560" height="260" fill="url(#hub-fade)"/></mask>
        <filter id="hub-shadow" x="-70%" y="-70%" width="240%" height="260%">
          <feDropShadow dx="0" dy="12" stdDeviation="10" floodColor="#005759" floodOpacity=".19"/>
        </filter>
        <path id="hub-plate" d="M-96 -12Q-117 0 -96 12L-21 54Q0 65 21 54L96 12Q117 0 96 -12L21 -54Q0 -65 -21 -54Z"/>
        <path id="hub-side" d="M-106.5 0V13Q-106.5 20 -96 26L-21 68Q0 79 21 68L96 26Q106.5 20 106.5 13V0Z"/>
      </defs>
      <rect width="560" height="260" fill="url(#hub-grid)" mask="url(#hub-mask)"/>
      <g transform="rotate(-10 284 135)" fill="none" stroke="white">
        <ellipse cx="284" cy="135" rx="240" ry="85" strokeWidth="1.5" opacity=".85"/>
        <ellipse cx="284" cy="135" rx="210" ry="70" stroke="#0aa798" strokeDasharray="4 6" opacity=".55"/>
        <circle cx="44" cy="135" r="5" fill="#46ccbe" strokeWidth="2"/>
        <circle cx="508" cy="104" r="4" fill="#8d9aef" strokeWidth="2"/>
        <circle cx="252" cy="219" r="4" fill="#06b5a4" strokeWidth="2"/>
      </g>
      <g transform="translate(285 94)" filter="url(#hub-shadow)">
        {[58, 30, 0].map(offset => (
          <g key={offset} transform={`translate(0 ${offset})`}>
            <use href="#hub-side" fill="url(#hub-band)" opacity={offset ? .46 : 1}/>
            <use href="#hub-plate" fill={offset ? 'url(#hub-glass)' : 'url(#hub-top)'} stroke="white" strokeWidth="1.5"/>
            {offset > 0 && <use href="#hub-plate" transform="scale(.87)" fill="none" stroke="#5dcfca"/>}
          </g>
        ))}
        <g transform="scale(1 .56) rotate(45)" fill="white">
          {[-47, 5].flatMap(x => [-47, 5].map(y => <rect key={x + ',' + y} x={x} y={y} width="42" height="42" rx="10"/>))}
        </g>
      </g>
      {satellites.map(({ x, y, angle, size, icon: Icon, color }) => (
        <g key={color} transform={`translate(${x} ${y}) rotate(${angle}) scale(${size / 64})`} filter="url(#hub-shadow)">
          <rect x="-32" y="-29" width="64" height="64" rx="17" fill={color}/>
          <rect x="-32" y="-32" width="64" height="64" rx="17" fill={color} stroke="white" strokeOpacity=".68"/>
          <rect x="-32" y="-32" width="64" height="64" rx="17" fill="url(#hub-shine)"/>
          <Icon x="-18" y="-18" width="36" height="36" color="white" strokeWidth="2.1"/>
        </g>
      ))}
    </svg>
  )
}
