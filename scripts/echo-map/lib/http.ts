import { randomBytes } from 'node:crypto'

const DEFAULT_TIMEOUT_MS = 30_000

export function mapHeaders(stateId: number): HeadersInit {
  return {
    devcode: randomBytes(16).toString('hex'),
    source: 'h5',
    state_id: String(stateId),
  }
}

export async function fetchJson<T>(url: string, init: RequestInit = {}, attempts = 3): Promise<T> {
  let lastError: unknown

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS)

    try {
      const response = await fetch(url, { ...init, signal: controller.signal })
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}: ${url}`)
      }

      return (await response.json()) as T
    } catch (error) {
      lastError = error
      if (attempt < attempts) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 350 * attempt))
      }
    } finally {
      clearTimeout(timeout)
    }
  }

  throw lastError
}

export async function fetchBytes(url: string, attempts = 3): Promise<Uint8Array> {
  let lastError: unknown

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS)

    try {
      const response = await fetch(url, { signal: controller.signal })
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}: ${url}`)
      }

      return new Uint8Array(await response.arrayBuffer())
    } catch (error) {
      lastError = error
      if (attempt < attempts) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 350 * attempt))
      }
    } finally {
      clearTimeout(timeout)
    }
  }

  throw lastError
}

export async function fetchOptionalJson<T>(url: string, fallback: T): Promise<T> {
  try {
    return await fetchJson<T>(url)
  } catch (error) {
    console.warn(`Skipping optional resource: ${url}`, error)
    return fallback
  }
}

export async function postFormJson<T>(
  url: string,
  headers: HeadersInit,
  body: Record<string, string>,
): Promise<T> {
  return fetchJson<T>(url, {
    method: 'POST',
    headers: {
      ...headers,
      'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
    },
    body: new URLSearchParams(body),
  })
}
