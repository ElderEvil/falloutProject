import { apiRequest } from '@/core/utils/api'
import type { AxiosResponse } from 'axios'
import type { InfoResponse } from '../types/system'

export const systemService = {
  // The HTML entry point lives on the frontend origin, independently of the API host.
  async hasNewBuild(): Promise<boolean> {
    const response = await fetch('/', { cache: 'no-store' })
    if (!response.ok) return false
    const latest = new DOMParser().parseFromString(await response.text(), 'text/html')
    const entry = latest.querySelector<HTMLScriptElement>('script[type="module"][src^="/assets/"]')
    return !!entry && !Array.from(document.scripts).some((script) => script.src === entry.src)
  },
  async getInfo(): Promise<AxiosResponse<InfoResponse>> {
    return await apiRequest<InfoResponse>('get', '/api/v1/system/info')
  },
}
