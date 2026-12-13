import type { GsccaApi } from '../../shared/api'

declare global {
  interface Window {
    gscca: GsccaApi
  }
}
export {}
