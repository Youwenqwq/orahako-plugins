import { describe, expect, it, vi } from "vitest"
import type { CasSlice } from "@orahako/academic-sdk"
import type { CookieJar, HttpRequest, HttpResponse } from "@orahako/sdk"
import type { AspSessionTransport } from "../../shared/asp-session"
import {
  XgxtBusinessError,
  XgxtClient,
  XgxtProtocolError,
  XGXT_SERVICE_URL,
} from "./client"

function response(
  url: string,
  body: unknown,
  status = 200,
  headers: Record<string, string> = { "content-type": "application/json" }
): HttpResponse {
  return {
    status,
    url,
    headers,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    arrayBuffer: async () => new ArrayBuffer(0),
  }
}

interface Harness {
  readonly client: XgxtClient
  readonly requests: HttpRequest[]
  readonly acquireServiceTicket: CasSlice["acquireServiceTicket"]
  readonly removeCookie: (domain: string, path: string, name: string) => Promise<void>
}

function createHarness(
  apiResponse: (url: string, request: HttpRequest) => HttpResponse | Promise<HttpResponse>
): Harness {
  const requests: HttpRequest[] = []
  const removeCookie = vi.fn(async () => {})
  const jar = {
    getAllCookies: async () => [
      { name: "MOD_AMP_AUTH", domain: ".xgxt.ysu.edu.cn", path: "/" },
      { name: "UNRELATED", domain: ".example.edu.cn", path: "/" },
    ],
    removeCookie,
  } as unknown as CookieJar
  const acquireServiceTicket = vi.fn(async (serviceUrl: string) => ({
    ticket: "ST-test",
    redirectUrl: `${serviceUrl}?ticket=ST-test`,
  }))
  const transport: AspSessionTransport = {
    createCookieJar: () => jar,
    fetchWithJar: async (_jar, request) => {
      requests.push(request)
      const url = request.url
      if (url.startsWith("http://xgxt.ysu.edu.cn/") && url.includes("ticket=ST-test")) {
        return response(url, "", 301, { location: url.replace(/^http:/, "https:") })
      }
      if (url.startsWith("https://xgxt.ysu.edu.cn/") && url.includes("*default/index.do")) {
        return response(url, "<html>authenticated</html>", 200, { "content-type": "text/html" })
      }
      if (url.includes("getAppConfig.do")) {
        return response(url, { HEADER: { dropMenu: [{ id: "student-role", active: true }] } })
      }
      if (url.includes("setXgCommonAppRole.do")) {
        return response(url, { returnCode: "#E000000000000" })
      }
      if (url.includes("changeAppRole/zhcptybbapp/student-role.do")) {
        return response(url, { success: true })
      }
      return apiResponse(url, request)
    },
  }
  return {
    client: new XgxtClient(transport, () => ({ acquireServiceTicket })),
    requests,
    acquireServiceTicket,
    removeCookie,
  }
}

describe("ysu-xgxt EMAP protocol", () => {
  it("preserves the HTTP CAS service, follows its HTTPS 301, binds EMAP role, and parses every query", async () => {
    const harness = createHarness((url) => {
      if (url.includes("getCpxnxq.do")) {
        return response(url, {
          code: "0",
          data: {
            XNXX: [
              {
                CPXN: "2025-2026",
                CPXQ: "1",
                CPXN_DISPLAY: "2025-2026学年",
                CPXQ_DISPLAY: "第一学期",
                WID: "term-wid",
              },
            ],
          },
        })
      }
      if (url.includes("getEvaluationResultsByXn.do")) {
        return response(url, {
          code: 0,
          data: {
            ZCJ: "88.5",
            BJPM: 3,
            BJRS: 30,
            ZYNJPM: 12,
            ZYNJRS: 180,
            CPXN: "2025-2026",
            CPXQ: "1",
            CPXN_DISPLAY: "2025-2026学年",
            CPXQ_DISPLAY: "第一学期",
            showZypm: true,
            ZBLIST: [
              { ZBMC: "学业表现", FS: "70", RK: 2, ZDZ: "75", ZBLB: "core", ZBSM: "课程成绩" },
            ],
          },
        })
      }
      if (url.includes("tjsqhqxqzbxx.do")) {
        return response(url, {
          code: "0",
          datas: {
            tjsqhqxqzbxx: {
              rows: [
                {
                  ZBMC: "学业表现",
                  FS: "70",
                  ZDZ: "75",
                  FZFW: "0-75",
                  BL: "75%",
                  ZBLB_DISPLAY: "核心指标",
                  ZBSM: "课程成绩",
                },
              ],
            },
          },
        })
      }
      if (url.includes("getRedar.do")) {
        return response(url, {
          code: "0",
          data: [{ ZBMC: "智育", GR: "70", AVG: "65", MAX: "75" }],
        })
      }
      if (url.includes("getYearCjStatic.do")) {
        return response(url, {
          code: "0",
          data: [{ XNZ: "2025-2026", XQZ: "1", XNXSZ: "2025-2026学年", XQXSZ: "第一学期", FS: "88.5" }],
        })
      }
      if (url.includes("getFiveYears.do")) {
        return response(url, {
          code: "0",
          data: [{ XNZ: "2025-2026", XNXSZ: "2025-2026学年" }],
        })
      }
      if (url.includes("getMrXn.do")) return response(url, { code: "0", data: { DQXN: "2025-2026" } })
      if (url.includes("xycjbg.do")) {
        return response(url, {
          code: "0",
          datas: {
            xycjbg: {
              totalSize: 1,
              pageNumber: 1,
              pageSize: 100,
              rows: [
                { KCMC: "算法设计与分析", ZCJ: "95", XF: "4", KCXZDM: "必修", XN: "2025-2026", XQ: "1" },
              ],
            },
          },
        })
      }
      throw new Error(`Unexpected API request: ${url}`)
    })

    const [terms, duplicateTerms] = await Promise.all([
      harness.client.queryEvaluationTerms(),
      harness.client.queryEvaluationTerms(),
    ])
    expect(terms).toBe(duplicateTerms)
    expect(terms[0]).toMatchObject({ year: "2025-2026", term: "1", wid: "term-wid" })

    await expect(harness.client.queryEvaluationResult("2025-2026", "1")).resolves.toMatchObject({
      totalScore: "88.5",
      classRank: 3,
      classSize: 30,
      gradeRank: 12,
      gradeSize: 180,
      showMajorRank: true,
      indicators: [{ name: "学业表现", score: "70", rank: 2, maxScore: "75" }],
    })
    await expect(harness.client.queryEvaluationIndicators("2025-2026", "1")).resolves.toEqual([
      expect.objectContaining({
        name: "学业表现",
        rangeText: "0-75",
        proportion: "75%",
        categoryDisplay: "核心指标",
      }),
    ])
    await expect(harness.client.queryEvaluationRadar("2025-2026", "1")).resolves.toEqual([
      expect.objectContaining({ name: "智育", personal: "70", average: "65", maxScore: "75" }),
    ])
    await expect(harness.client.queryYearScoreStatics()).resolves.toEqual([
      expect.objectContaining({ year: "2025-2026", term: "1", score: "88.5" }),
    ])
    await expect(harness.client.queryAcademicReportYears()).resolves.toMatchObject({
      years: [{ year: "2025-2026", yearDisplay: "2025-2026学年" }],
      defaultYear: "2025-2026",
    })
    await expect(harness.client.queryAcademicReport()).resolves.toMatchObject({
      entries: [{ courseName: "算法设计与分析", score: "95", credit: "4", courseNature: "必修" }],
      totalSize: 1,
      pageNumber: 1,
      pageSize: 100,
    })

    expect(harness.acquireServiceTicket).toHaveBeenCalledTimes(1)
    expect(harness.acquireServiceTicket).toHaveBeenCalledWith(XGXT_SERVICE_URL)
    expect(XGXT_SERVICE_URL).toBe(
      "http://xgxt.ysu.edu.cn/xsfw/sys/zhcptybbapp/*default/index.do"
    )
    expect(harness.requests[0]?.url).toBe(`${XGXT_SERVICE_URL}?ticket=ST-test`)
    expect(harness.requests[0]?.redirect).toBe("manual")
    expect(harness.requests[1]?.url).toBe(`${XGXT_SERVICE_URL.replace(/^http:/, "https:")}?ticket=ST-test`)
    expect(harness.requests.filter((request) => request.url.includes("getCpxnxq.do"))).toHaveLength(1)

    const roleRequest = harness.requests.find((request) => request.url.includes("setXgCommonAppRole.do"))
    expect(String(roleRequest?.body)).toContain(encodeURIComponent('{"ROLEID":"student-role"}'))
    const indicatorRequest = harness.requests.find((request) => request.url.includes("tjsqhqxqzbxx.do"))
    expect(String(indicatorRequest?.body)).toContain("pageSize=100")
  })

  it("deletes only XGXT cookies and repeats CAS plus EMAP role initialization before retrying", async () => {
    let apiCalls = 0
    const harness = createHarness((url) => {
      apiCalls += 1
      if (apiCalls === 1) {
        return response(url, '<meta http-equiv="refresh" content="0;url=https://cer.ysu.edu.cn/authserver/login">', 200, {
          "content-type": "text/html",
        })
      }
      return response(url, { code: "0", data: [] })
    })

    await expect(harness.client.queryYearScoreStatics()).resolves.toEqual([])
    expect(apiCalls).toBe(2)
    expect(harness.acquireServiceTicket).toHaveBeenCalledTimes(2)
    expect(harness.removeCookie).toHaveBeenCalledTimes(1)
    expect(harness.removeCookie).toHaveBeenCalledWith(".xgxt.ysu.edu.cn", "/", "MOD_AMP_AUTH")
    expect(
      harness.requests.filter((request) => request.url.includes("getAppConfig.do"))
    ).toHaveLength(2)
    expect(
      harness.requests.filter((request) => request.url.includes("setXgCommonAppRole.do"))
    ).toHaveLength(2)
  })

  it("keeps EMAP business failures typed and does not mistake them for session expiry", async () => {
    const url =
      "https://xgxt.ysu.edu.cn/xsfw/sys/zhcptybbapp/modules/evaluationApplyController/getYearCjStatic.do"
    const harness = createHarness(() => response(url, { code: "E100", msg: "测评未开放" }))

    const failure = await harness.client.queryYearScoreStatics().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(XgxtBusinessError)
    expect(failure).toMatchObject({ code: "E100", msg: "测评未开放", url })
    expect(harness.acquireServiceTicket).toHaveBeenCalledTimes(1)
    expect(harness.removeCookie).not.toHaveBeenCalled()
  })

  it("maps transport and non-JSON responses to protocol errors", async () => {
    const nonJson = createHarness((url) => response(url, "not-json"))
    await expect(nonJson.client.queryYearScoreStatics()).rejects.toBeInstanceOf(XgxtProtocolError)

    const failedTransport = createHarness(() => {
      throw new Error("network offline")
    })
    await expect(failedTransport.client.queryYearScoreStatics()).rejects.toMatchObject({
      name: "XgxtProtocolError",
      message: expect.stringContaining("network offline"),
    })
  })
})
