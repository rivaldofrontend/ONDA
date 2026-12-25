import type { OndaApi } from '../shared/api'

declare global {
  interface Window {
    onda: OndaApi
  }
}

export {}
