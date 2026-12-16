import { handoffCasServiceTicket, type CasSlice, type CasTargetAllowlist, type SessionService } from "@orahako/academic-sdk"
import type { CookieJar, HttpRequest, HttpResponse } from "@orahako/sdk"

export interface AspSessionTransport extends Pick<SessionService, "createCookieJar" | "fetchWithJar"> {}

export interface AspCasSessionOptions {
  readonly serviceUrl: string
  readonly allowlist: CasTargetAllowlist
  readonly getCas: () => CasSlice
  readonly finalize: (jar: CookieJar) => Promise<void>
  readonly isSessionExpired: (error: unknown) => boolean
  readonly beforeReauth?: (jar: CookieJar) => Promise<void>
  readonly timeoutMs?: number
}

/**
 * Independent CookieJar and CAS ticket handoff for server-rendered YSU systems.
 * Authentication and reauthentication are single-flighted; reset invalidates
 * any authentication attempt that belongs to the previous account.
 */
export class AspCasSession {
  private jar: CookieJar
  private authorized = false
  private inflightAuth: Promise<void> | null = null
  private generation = 0
  private timeoutMs: number

  constructor(
    private readonly transport: AspSessionTransport,
    private readonly options: AspCasSessionOptions
  ) {
    this.jar = transport.createCookieJar()
    this.timeoutMs = options.timeoutMs ?? 30_000
  }

  getJar(): CookieJar {
    return this.jar
  }

  setTimeoutMs(timeoutMs: number): void {
    this.timeoutMs = timeoutMs
  }

  reset(): void {
    this.generation += 1
    this.jar = this.transport.createCookieJar()
    this.authorized = false
    this.inflightAuth = null
  }

  async fetch(request: HttpRequest): Promise<HttpResponse> {
    return this.transport.fetchWithJar(this.jar, {
      timeoutMs: this.timeoutMs,
      ...request,
    })
  }

  async ensureAuthorized(): Promise<void> {
    if (this.authorized) return
    if (this.inflightAuth) return this.inflightAuth

    const generation = this.generation
    const jar = this.jar
    const task = (async () => {
      await handoffCasServiceTicket(this.options.getCas(), this.transport, jar, {
        serviceUrl: this.options.serviceUrl,
        allowlist: this.options.allowlist,
        timeoutMs: this.timeoutMs,
      })
      await this.options.finalize(jar)
      if (generation === this.generation && jar === this.jar) this.authorized = true
    })()

    this.inflightAuth = task
    try {
      await task
    } finally {
      if (this.inflightAuth === task) this.inflightAuth = null
    }
  }

  async runWithReauth<T>(operation: () => Promise<T>): Promise<T> {
    await this.ensureAuthorized()
    try {
      return await operation()
    } catch (error) {
      if (!this.options.isSessionExpired(error)) throw error
      this.authorized = false
      await this.options.beforeReauth?.(this.jar)
      await this.ensureAuthorized()
      return operation()
    }
  }
}
