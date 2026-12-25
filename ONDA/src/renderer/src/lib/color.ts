/** Converte "#rrggbb" em rgba(); cores inválidas caem em um cinza neutro. */
export function hexToRgba(hex: string | undefined, alpha: number): string {
  const normalized = (hex ?? '').replace('#', '').trim()
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) return `rgba(160, 172, 192, ${alpha})`
  const r = parseInt(normalized.slice(0, 2), 16)
  const g = parseInt(normalized.slice(2, 4), 16)
  const b = parseInt(normalized.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
