import { describe, expect, it, vi } from "vitest"
import type { HttpRequest, HttpResponse, PluginStorageService } from "@orahako/sdk"
import { SAFETY_BASE_URL, SAFETY_CHECKIN_PATH, type SafetyCheckinHttp } from "./client"
import {
  createSafetyCheckinController,
  isConfigComplete,
  safetyCheckinStore,
  type StartupCheckOutcome,
} from "./store"

function createMemoryStorage(): PluginStorageService {
  const local = new Map<string, string>()
  const secure = new Map<string, string>()
  return {
    local: {
      getItem: async (key: string) => local.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        local.set(key, value)
      },
      removeItem: async (key: string) => {
        local.delete(key)
      },
    },
    secure: {
      getItem: async (key: string) => secure.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        secure.set(key, value)
      },
      removeItem: async (key: string) => {
        secure.delete(key)
      },
    },
  } as unknown as PluginStorageService
}

function makeResponse(
  body: string,
  options?: {
    readonly status?: number
    readonly url?: string
    readonly headers?: Readonly<Record<string, string | string[]>>
  }
): HttpResponse {
  return {
    status: options?.status ?? 200,
    url: options?.url ?? `${SAFETY_BASE_URL}${SAFETY_CHECKIN_PATH}`,
    headers: options?.headers ?? {},
    text: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(body).buffer,
  }
}

const LOGIN_HTML = `<form><input name="csrfmiddlewaretoken" value="tok_123"></form>`
const PENDING_GRID_HTML = `<script id="grid-data" type="application/json">[{"id":3,"name":"东区四五舍间102学生社团室","done":false,"has_issue":false,"issue_detail":"","user_name":"网格员","submitted_at":"","photos":[]}]</script>`
const DONE_GRID_HTML = `<script id="grid-data" type="application/json">[{"id":3,"name":"东区四五舍间102学生社团室","done":true,"has_issue":false,"issue_detail":"","user_name":"网格员","submitted_at":"2026-12-12 17:30:00","photos":["/upload/safety_checkin/2026/12/a.jpg"]}]</script>`

describe("ysu-safety-checkin store & controller", () => {
  it("validates configuration completeness", () => {
    expect(
      isConfigComplete({
        username: "102",
        password: "pw",
        gridId: "",
        latitude: "39.910000",
        longitude: "119.510000",
        cookieJarJson: "",
      })
    ).toBe(true)

    expect(
      isConfigComplete({
        username: "102",
        password: "pw",
        gridId: "3",
        latitude: "",
        longitude: "119.510000",
        cookieJarJson: "",
      })
    ).toBe(false)
  })

  it("saves verified config, submits check-in, refreshes status, and clears cleanly", async () => {
    const storage = createMemoryStorage()
    const store = safetyCheckinStore.create(storage)
    let checkedIn = false

    const http: SafetyCheckinHttp = {
      send: vi.fn(async (req: HttpRequest) => {
        if (req.method === "GET" && req.url.includes("/admin/login/")) {
          return makeResponse(LOGIN_HTML, { url: req.url })
        }
        if (req.method === "POST" && req.url.includes("/admin/login/")) {
          return makeResponse("", {
            status: 302,
            url: req.url,
            headers: {
              location: "/admin/safety/checkin/?grid_id=3",
              "set-cookie": [
                "sessionid=s1; Path=/; Max-Age=2592000",
                "csrftoken=c1; Path=/; Max-Age=31449600",
              ],
            },
          })
        }
        if (req.method === "POST" && req.url === `${SAFETY_BASE_URL}${SAFETY_CHECKIN_PATH}`) {
          checkedIn = true
          return makeResponse(JSON.stringify({ status: "ok", msg: "已提交" }), { url: req.url })
        }
        return makeResponse(checkedIn ? DONE_GRID_HTML : PENDING_GRID_HTML, { url: req.url })
      }),
      activity: {} as SafetyCheckinHttp["activity"],
    }

    const controller = createSafetyCheckinController({ store, http })

    const grids = await controller.saveAndVerify({
      username: "102",
      password: "secret",
      gridId: "3",
      latitude: "39.91",
      longitude: "119.51",
    })
    expect(grids).toHaveLength(1)
    expect(store.source.getSnapshot().latitude).toBe("39.910000")
    expect(store.source.getSnapshot().longitude).toBe("119.510000")
    expect(controller.state.getSnapshot().grids[0]?.done).toBe(false)

    const photo = new File(["img"], "site.jpg", { type: "image/jpeg" })
    const res = await controller.submit({
      gridId: 3,
      hasIssue: false,
      issueDetail: "",
      photos: [photo],
    })
    expect(res.status).toBe("ok")
    expect(controller.state.getSnapshot().grids[0]?.done).toBe(true)
    expect(controller.state.getSnapshot().grids[0]?.photos).toEqual([
      "/upload/safety_checkin/2026/12/a.jpg",
    ])

    controller.clearConfig()
    expect(store.source.getSnapshot().username).toBe("")
    expect(store.source.getSnapshot().cookieJarJson).toBe("")
    expect(controller.state.getSnapshot().grids).toEqual([])

    controller.dispose()
    store.dispose()
  })

  it("reports startup check outcomes for pending, done, and unknown states", async () => {
    const runStartup = async (
      mode: "pending" | "done" | "error"
    ): Promise<StartupCheckOutcome | null> => {
      const store = safetyCheckinStore.create()
      store.actions.saveConfig({
        username: "102",
        password: "secret",
        gridId: "3",
        latitude: "39.910000",
        longitude: "119.510000",
      })
      const http: SafetyCheckinHttp = {
        send: vi.fn(async (req: HttpRequest) => {
          if (mode === "error") {
            throw new Error("offline")
          }
          if (req.method === "GET" && req.url.includes("/admin/login/")) {
            return makeResponse(LOGIN_HTML, { url: req.url })
          }
          if (req.method === "POST" && req.url.includes("/admin/login/")) {
            return makeResponse("", {
              status: 302,
              url: req.url,
              headers: {
                location: "/admin/safety/checkin/?grid_id=3",
                "set-cookie": [
                  "sessionid=s1; Path=/; Max-Age=2592000",
                  "csrftoken=c1; Path=/; Max-Age=31449600",
                ],
              },
            })
          }
          return makeResponse(mode === "done" ? DONE_GRID_HTML : PENDING_GRID_HTML, {
            url: req.url,
          })
        }),
        activity: {} as SafetyCheckinHttp["activity"],
      }

      let outcome: StartupCheckOutcome | null = null
      const controller = createSafetyCheckinController({
        store,
        http,
        onStartupCheck: (value) => {
          outcome = value
        },
      })

      await vi.waitFor(() => {
        expect(outcome).not.toBeNull()
      })

      controller.dispose()
      store.dispose()
      return outcome
    }

    expect(await runStartup("done")).toEqual({ kind: "done" })
    expect(await runStartup("pending")).toEqual({
      kind: "pending",
      pendingCount: 1,
      firstPendingName: "东区四五舍间102学生社团室",
    })
    expect(await runStartup("error")).toEqual({ kind: "unknown" })
  })
})
