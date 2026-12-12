import { describe, expect, it, vi } from "vitest"
import { SimpleCookieJar, type HttpRequest, type HttpResponse } from "@orahako/sdk"
import {
  buildCheckinUrl,
  buildLoginUrl,
  fetchCheckinStatus,
  formatCoordinate,
  jitterCoordinates,
  normalizeCsrfCookies,
  parseCoordinatePair,
  parseCsrfMiddlewareToken,
  parseGridData,
  SAFETY_BASE_URL,
  SAFETY_CHECKIN_PATH,
  SafetyCheckinError,
  submitSafetyCheckin,
  type SafetyCheckinHttp,
} from "./client"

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

const SAMPLE_GRID_HTML = `<!doctype html>
<html>
<body>
<script id="grid-data" type="application/json">
[
  {
    "id": 3,
    "name": "东区四五舍间102学生社团室",
    "done": false,
    "has_issue": false,
    "issue_detail": "",
    "user_name": "102协会办公室网格员",
    "submitted_at": "",
    "photos": []
  }
]
</script>
</body>
</html>`

const SAMPLE_LOGIN_HTML = `<!doctype html>
<form method="post">
  <input type="hidden" name="csrfmiddlewaretoken" value="login_csrf_token_abc">
  <input name="username"><input name="password">
</form>`

describe("ysu-safety-checkin client helpers", () => {
  it("builds checkin and login URLs with optional grid_id", () => {
    expect(buildCheckinUrl()).toBe("https://wx.ysu.edu.cn/admin/safety/checkin/")
    expect(buildCheckinUrl("3")).toBe("https://wx.ysu.edu.cn/admin/safety/checkin/?grid_id=3")
    expect(buildLoginUrl("3")).toBe(
      "https://wx.ysu.edu.cn/admin/login/?next=%2Fadmin%2Fsafety%2Fcheckin%2F%3Fgrid_id%3D3"
    )
    expect(buildLoginUrl("")).toBe(
      "https://wx.ysu.edu.cn/admin/login/?next=%2Fadmin%2Fsafety%2Fcheckin%2F"
    )
  })

  it("formats coordinates to 6 decimals and rejects out-of-range values", () => {
    expect(formatCoordinate("39.91", "lat")).toBe("39.910000")
    expect(formatCoordinate("119.5123456", "lon")).toBe("119.512346")
    expect(formatCoordinate("91", "lat")).toBeNull()
    expect(formatCoordinate("181", "lon")).toBeNull()
    expect(formatCoordinate("abc", "lat")).toBeNull()
  })

  it("applies a small natural meter-level jitter around fixed coordinates", () => {
    const seq = [0.25, 0.125, 0.81, 0.625]
    let i = 0
    const rng = () => seq[i++ % seq.length]!

    const a = jitterCoordinates("39.910000", "119.510000", { rng })
    const b = jitterCoordinates("39.910000", "119.510000", { rng })

    expect(a.latitude).toMatch(/^\d+\.\d{6}$/)
    expect(a.longitude).toMatch(/^\d+\.\d{6}$/)
    expect(a).not.toEqual({ latitude: "39.910000", longitude: "119.510000" })
    expect(a).not.toEqual(b)

    // Roughly within 6 meters (~0.00006 deg lat, ~0.00008 deg lon at 40°N)
    expect(Math.abs(Number(a.latitude) - 39.91)).toBeLessThan(0.00008)
    expect(Math.abs(Number(a.longitude) - 119.51)).toBeLessThan(0.0001)
  })

  it("parses pasted coordinate pairs in both lat,lon and lon,lat order", () => {
    expect(parseCoordinatePair("39.91, 119.51")).toEqual({
      latitude: "39.910000",
      longitude: "119.510000",
    })
    expect(parseCoordinatePair("119.510000，39.910000")).toEqual({
      latitude: "39.910000",
      longitude: "119.510000",
    })
    expect(parseCoordinatePair("not-coords")).toBeNull()
  })

  it("extracts csrfmiddlewaretoken regardless of attribute order", () => {
    expect(parseCsrfMiddlewareToken(SAMPLE_LOGIN_HTML)).toBe("login_csrf_token_abc")
    expect(
      parseCsrfMiddlewareToken('<input value="rev_token" name="csrfmiddlewaretoken" type="hidden">')
    ).toBe("rev_token")
  })

  it("parses grid-data JSON into typed SafetyGridItem list", () => {
    const grids = parseGridData(SAMPLE_GRID_HTML)
    expect(grids).toEqual([
      {
        id: 3,
        name: "东区四五舍间102学生社团室",
        done: false,
        hasIssue: false,
        issueDetail: "",
        userName: "102协会办公室网格员",
        submittedAt: "",
        photos: [],
      },
    ])
  })

  it("prefers persistent csrftoken with expires over session-only duplicate", async () => {
    const jar = new SimpleCookieJar()
    await jar.setCookie("csrftoken=session_only; Path=/", `${SAFETY_BASE_URL}/`)
    await jar.setCookie(
      "csrftoken=persistent_latest; Path=/; Max-Age=31449600; Domain=wx.ysu.edu.cn",
      `${SAFETY_BASE_URL}/`
    )

    const best = await normalizeCsrfCookies(jar)
    expect(best).toBe("persistent_latest")
    const remaining = (await jar.getAllCookies()).filter((c) => c.name === "csrftoken")
    expect(remaining).toHaveLength(1)
    expect(remaining[0]?.value).toBe("persistent_latest")
  })
})

function createMockHttp(
  send: (req: HttpRequest) => Promise<HttpResponse>
): SafetyCheckinHttp {
  return {
    send: vi.fn(send),
    activity: {} as SafetyCheckinHttp["activity"],
  }
}

describe("ysu-safety-checkin protocol flows", () => {
  it("logs in via Django form and persists session cookies", async () => {
    const requests: HttpRequest[] = []
    const http = createMockHttp(async (req: HttpRequest) => {
        requests.push(req)
        if (req.method === "GET" && req.url.includes("/admin/login/")) {
          return makeResponse(SAMPLE_LOGIN_HTML, {
            url: req.url,
            headers: {
              "set-cookie": [
                "csrftoken=initial_csrf; Path=/",
                "nS_wcI_5f=waf_token; Path=/",
              ],
            },
          })
        }
        if (req.method === "POST" && req.url.includes("/admin/login/")) {
          return makeResponse("", {
            status: 302,
            url: req.url,
            headers: {
              location: "/admin/safety/checkin/?grid_id=3",
              "set-cookie": [
                "sessionid=sess_30d; Path=/; Max-Age=2592000; HttpOnly",
                "csrftoken=authed_csrf; Path=/; Max-Age=31449600",
              ],
            },
          })
        }
        return makeResponse(SAMPLE_GRID_HTML, { url: req.url })
      })

    const result = await fetchCheckinStatus(http, "", {
      username: "102",
      password: "secret",
      gridId: "3",
    })

    expect(result.grids).toHaveLength(1)
    expect(result.grids[0]?.id).toBe(3)
    expect(result.cookieJarJson).toContain("sess_30d")
    expect(result.cookieJarJson).toContain("authed_csrf")

    const postReq = requests.find((r) => r.method === "POST")
    expect(postReq?.headers?.["User-Agent"]).not.toContain("MicroMessenger")
    expect(postReq?.headers?.Origin).toBe(SAFETY_BASE_URL)
    expect(postReq?.proxyTargetInHeader).toBe(true)
  })

  it("re-logins once and retries when submit receives 403 CSRF failure", async () => {
    const jar = new SimpleCookieJar()
    await jar.setCookie("csrftoken=stale_csrf; Path=/; Max-Age=31449600", `${SAFETY_BASE_URL}/`)
    await jar.setCookie("sessionid=expired_sess; Path=/; Max-Age=2592000", `${SAFETY_BASE_URL}/`)

    let submitAttempts = 0
    const http = createMockHttp(async (req: HttpRequest) => {
        if (req.method === "POST" && req.url === `${SAFETY_BASE_URL}${SAFETY_CHECKIN_PATH}`) {
          submitAttempts += 1
          if (submitAttempts === 1) {
            return makeResponse("CSRF verification failed", { status: 403, url: req.url })
          }
          expect(req.headers?.["X-CSRFToken"]).toBe("fresh_csrf")
          expect(req.body).toBeInstanceOf(FormData)
          const form = req.body as FormData
          expect(form.get("grid_id")).toBe("3")
          expect(form.get("latitude")).toBe("39.910000")
          expect(form.get("longitude")).toBe("119.510000")
          expect(form.get("has_issue")).toBe("0")
          expect(form.getAll("photos")).toHaveLength(1)
          return makeResponse(JSON.stringify({ status: "ok", msg: "打卡成功" }), {
            status: 200,
            url: req.url,
          })
        }
        if (req.method === "GET" && req.url.includes("/admin/login/")) {
          return makeResponse(SAMPLE_LOGIN_HTML, {
            url: req.url,
            headers: { "set-cookie": "csrftoken=pre_csrf; Path=/" },
          })
        }
        if (req.method === "POST" && req.url.includes("/admin/login/")) {
          return makeResponse("", {
            status: 302,
            url: req.url,
            headers: {
              location: "/admin/safety/checkin/?grid_id=3",
              "set-cookie": [
                "sessionid=fresh_sess; Path=/; Max-Age=2592000",
                "csrftoken=fresh_csrf; Path=/; Max-Age=31449600",
              ],
            },
          })
        }
        return makeResponse(SAMPLE_GRID_HTML, { url: req.url })
      })

    const file = new File(["fake-jpg"], "2026-12-12.jpg", { type: "image/jpeg" })
    const res = await submitSafetyCheckin(
      http,
      jar.toJSON(),
      { username: "102", password: "secret", gridId: "3" },
      {
        gridId: 3,
        latitude: "39.910000",
        longitude: "119.510000",
        hasIssue: false,
        issueDetail: "",
        photos: [file],
      }
    )

    expect(submitAttempts).toBe(2)
    expect(res.result).toEqual({ status: "ok", msg: "打卡成功" })
    expect(res.cookieJarJson).toContain("fresh_sess")
  })

  it("throws auth_failed when login stays on /admin/login/", async () => {
    const http = createMockHttp(async (req: HttpRequest) => {
      if (req.method === "GET") {
        return makeResponse(SAMPLE_LOGIN_HTML, { url: req.url })
      }
      return makeResponse(SAMPLE_LOGIN_HTML, { status: 200, url: req.url })
    })

    await expect(
      fetchCheckinStatus(http, "", { username: "102", password: "wrong", gridId: "3" })
    ).rejects.toMatchObject({
      kind: "auth_failed",
    })
  })
})
