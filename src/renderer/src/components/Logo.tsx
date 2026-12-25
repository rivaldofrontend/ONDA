interface LogoMarkProps {
  size?: number
  className?: string
}

/** Marca do Onda: bloco arredondado com gradiente menta→azul e ondas em negativo. */
export function LogoMark({ size = 28, className }: LogoMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="onda-logo-gradient" x1="2" y1="1" x2="30" y2="31" gradientUnits="userSpaceOnUse">
          <stop stopColor="#b4f9e1" />
          <stop offset="0.5" stopColor="#74ebc4" />
          <stop offset="1" stopColor="#4bb9ef" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="9.5" fill="url(#onda-logo-gradient)" />
      <path
        d="M6.4 18.9c2 0 2.6-6.2 4.8-6.2s2.6 6.2 4.7 6.2 2.7-6.2 4.8-6.2 2.6 6.2 4.9 6.2"
        stroke="#052a20"
        strokeWidth="2.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9.6 23.4c1.6 0 2.2-2.5 3.8-2.5s2.2 2.5 3.8 2.5 2.2-2.5 3.8-2.5 2.1 2.5 3.5 2.5"
        stroke="#052a20"
        strokeOpacity="0.5"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
