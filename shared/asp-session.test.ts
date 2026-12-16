import { describe, expect, it, vi } from "vitest"
import type { CasSlice } from "@orahako/academic-sdk"
import type { CookieJar, HttpResponse } from "@orahako/sdk"
import { AspCasSession, type AspSessionTransport } from "./asp-session"

class Expired extends Error {}

function response(url: string, status = 200, body = "ok"): HttpResponse {
  return {
    status,
    url,
    headers: {},
    text: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(body).buffer,
  } as HttpResponse
}

function setup() {
  let jarId = 0
  const jars: CookieJar[] = []
  const fetchWithJar = vi.fn(async (_jar: CookieJar, request: { url: string }) => response(request.url))
  const transport: AspSessionTransport = {
    createCookieJar: () => {
      const jar = { id: ++jarId } as unknown as CookieJar
      jars.push(jar)
      return jar
    },
    fetchWithJar: fetchWithJar as AspSessionTransport["fetchWithJar"],
  }
  const acquireServiceTicket = vi.fn(async (serviceUrl: string) => ({
    ticket: "ST-1",
    redirectUrl: `${serviceUrl}?ticket=ST-1`,
  }))
  const cas = { acquireServiceTicket } as unknown as CasSlice
  const finalize = vi.fn(async () => {})
  const beforeReauth = vi.fn(async () => {})
  const session = new AspCasSession(transport, {
    serviceUrl: "https://ldxt.ysu.edu.cn/About/UnifiedAuthenticationLogin",
    allowlist: { origins: ["https://ldxt.ysu.edu.cn"] },
    getCas: () => cas,
    finalize,
    beforeReauth,
    isSessionExpired: (error) => error instanceof Expired,
  })
  return { session, jars, fetchWithJar, acquireServiceTicket, finalize, beforeReauth }
}

describe("AspCasSession", () => {
  it("single-flights CAS handoff and finalization", async () => {
    const { session, acquireServiceTicket, finalize } = setup()
    const gate = Promise.withResolvers<void>()
    finalize.mockImplementationOnce(() => gate.promise)

    const first = session.ensureAuthorized()
    const second = session.ensureAuthorized()
    expect(acquireServiceTicket).toHaveBeenCalledTimes(1)
    gate.resolve()
    await Promise.all([first, second])
    await session.ensureAuthorized()

    expect(acquireServiceTicket).toHaveBeenCalledTimes(1)
    expect(finalize).toHaveBeenCalledTimes(1)
    expect(finalize).toHaveBeenCalledWith(session.getJar())
  })

  it("retries an expired operation after a fresh ticket handoff", async () => {
    const { session, acquireServiceTicket, beforeReauth } = setup()
    const operation = vi.fn()
      .mockRejectedValueOnce(new Expired("login"))
      .mockResolvedValueOnce("records")

    await expect(session.runWithReauth(operation)).resolves.toBe("records")
    expect(acquireServiceTicket).toHaveBeenCalledTimes(2)
    expect(beforeReauth).toHaveBeenCalledOnce()
    expect(operation).toHaveBeenCalledTimes(2)
  })

  it("does not rethrow non-authentication failures", async () => {
    const { session, acquireServiceTicket } = setup()
    const failure = new Error("HTTP 500")
    await expect(session.runWithReauth(async () => { throw failure })).rejects.toBe(failure)
    expect(acquireServiceTicket).toHaveBeenCalledTimes(1)
  })

  it("reset replaces the jar and invalidates the previous authorization", async () => {
    const { session, jars, acquireServiceTicket } = setup()
    await session.ensureAuthorized()
    const previous = session.getJar()
    session.reset()

    expect(session.getJar()).not.toBe(previous)
    expect(jars).toHaveLength(2)
    await session.ensureAuthorized()
    expect(acquireServiceTicket).toHaveBeenCalledTimes(2)
  })
})
