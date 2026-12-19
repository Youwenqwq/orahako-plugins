import { describe, expect, it, vi } from "vitest"
import { SimpleCookieJar, type CookieJar, type HttpRequest, type HttpResponse } from "@orahako/sdk"
import type { CasSlice } from "@orahako/academic-sdk"
import type { AspSessionTransport } from "../../shared/asp-session"
import {
  CXCYPT_BASE_URL,
  CXCYPT_PT_BASE_URL,
  createCxcyptClient,
  CxcyptNotLoggedInError,
  CxcyptProtocolError,
} from "./client"

function response(
  body: string,
  options?: {
    readonly status?: number
    readonly url?: string
    readonly headers?: Readonly<Record<string, string | string[]>>
  }
): HttpResponse {
  return {
    status: options?.status ?? 200,
    url: options?.url ?? `${CXCYPT_BASE_URL}/System/Home/Index`,
    headers: options?.headers ?? {},
    text: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(body).buffer,
  }
}

function table(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  return `<table><thead><tr>${headers.map((header) => `<th>${header}</th>`).join("")}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`
}

interface Harness {
  readonly transport: AspSessionTransport
  readonly cas: CasSlice
  readonly requests: HttpRequest[]
  readonly jars: CookieJar[]
  readonly acquireServiceTicket: ReturnType<typeof vi.fn>
}

function createHarness(
  route: (request: HttpRequest, jar: CookieJar) => Promise<HttpResponse> | HttpResponse
): Harness {
  const requests: HttpRequest[] = []
  const jars: CookieJar[] = []
  const transport: AspSessionTransport = {
    createCookieJar: () => new SimpleCookieJar(),
    fetchWithJar: vi.fn(async (jar: CookieJar, request: HttpRequest) => {
      jars.push(jar)
      requests.push(request)
      return route(request, jar)
    }),
  }
  const acquireServiceTicket = vi.fn(async (serviceUrl: string) => ({
    ticket: "ST-test",
    redirectUrl: `${serviceUrl}?ticket=ST-test`,
  }))
  return {
    transport,
    cas: { acquireServiceTicket },
    requests,
    jars,
    acquireServiceTicket,
  }
}

function authenticationRoute(request: HttpRequest): HttpResponse | null {
  if (request.url.startsWith(`${CXCYPT_PT_BASE_URL}/UnifiedAuth/CASLogin`)) {
    return response("cas", { url: request.url })
  }
  if (request.url.includes("/System/Platform/AccessSubsystem/")) {
    return response("", {
      status: 302,
      url: request.url,
      headers: {
        location: `${CXCYPT_PT_BASE_URL}/authserver/access?ticket=access-1`,
      },
    })
  }
  if (request.url.includes("authserver/access")) {
    return response("", {
      status: 302,
      url: request.url,
      headers: { location: `${CXCYPT_BASE_URL}/System/Home/Index` },
    })
  }
  if (new URL(request.url).pathname === "/ysu_xf/System/Home/Index") {
    return response("home", { url: request.url })
  }
  return null
}

describe("ysu-cxcypt protocol", () => {
  it("preserves the CAS bridge/access chain and maps every table response", async () => {
    const harness = createHarness((request) => {
      const authenticated = authenticationRoute(request)
      if (authenticated) return authenticated
      const url = new URL(request.url)
      if (url.pathname === "/ysu_xf/XueFen/SummaryQuery/Index") {
        return response(
          table(
            ["账号", "用户名", "学院", "专业", "班级", "年级", "成绩", "总学分"],
            [["2026001", "张三", "信息学院", "软件工程", "软件 1 班", "2026", "优秀", "6.5"]]
          ),
          { url: request.url }
        )
      }
      if (url.pathname === "/ysu_xf/XueFen/Declare/Index") {
        return response(
          table(
            [
              "项目名称",
              "认定大类",
              "认定小类",
              "获奖等级或排名",
              "分值",
              "学分申请人",
              "所属批次",
              "状态",
              "操作",
            ],
            [["挑战杯", "双创实践", "作品", "校一等奖", "2", "张三", "2026 春季", "审核中", "查看"]]
          ),
          { url: request.url }
        )
      }
      if (url.pathname === "/ysu_xf/XueFen/Summary") {
        return response(
          table(
            [
              "项目名称",
              "取得成果年份",
              "认定大类",
              "认定小类",
              "获奖等级或排名",
              "参照分值",
              "实际分值",
              "成绩",
              "学分申请人",
              "所属班级",
              "所属学院",
              "所属批次",
              "状态",
            ],
            [
              [
                "数学建模",
                "2025",
                "学科竞赛",
                "国家级",
                "一等奖",
                "3",
                "3.5",
                "A",
                "张三",
                "软件 1 班",
                "信息学院",
                "2026 春季",
                "已认定",
              ],
            ]
          ),
          { url: request.url }
        )
      }
      if (url.pathname === "/ysu_xf/JingSai/Declare/Index") {
        return response(
          `${table(["竞赛编码", "竞赛名称", "认定大类", "认定小类", "是否启用", "状态"], [["C-1", "机器人大赛", "A 类", "国家级", "是", "正常"]])}<span>共2页2条记录，当前显示：第 1 页</span>`,
          { url: request.url }
        )
      }
      if (url.pathname === "/ysu_xf/HuoDongKu/Declare/Index") {
        return response(
          `${table(["活动名称", "举办单位", "活动类别", "详情"], [["创新讲坛", "校团委", "讲座", "查看"]])}<span>共1页1条记录，当前显示：第 1 页</span>`,
          { url: request.url }
        )
      }
      throw new Error(`unexpected URL: ${request.url}`)
    })
    const client = createCxcyptClient({
      session: harness.transport,
      getCas: () => harness.cas,
    })
    client.setTimeoutMs(12_345)

    await expect(client.querySummary()).resolves.toMatchObject({
      studentId: "2026001",
      totalCredits: 6.5,
      grade: "优秀",
    })
    await expect(
      client.queryDeclarations({ batchId: "b1", itemName: "挑战" })
    ).resolves.toMatchObject([{ itemName: "挑战杯", score: 2, status: "审核中" }])
    await expect(client.queryRecords({ year: "2025", pageSize: 50 })).resolves.toMatchObject([
      { itemName: "数学建模", actualScore: 3.5, referenceScore: 3 },
    ])
    await expect(
      client.queryCompetitions({
        itemCode: "C",
        itemName: "机器人",
        isEnable: "1",
        pageIndex: 1,
      })
    ).resolves.toMatchObject({
      items: [{ code: "C-1", isEnabled: true }],
      pageIndex: 1,
      totalPages: 2,
      totalRecords: 2,
    })
    await expect(
      client.queryLibraryActivities({ name: "创新", pageIndex: 1 })
    ).resolves.toMatchObject({
      items: [{ name: "创新讲坛", organizer: "校团委" }],
      totalRecords: 1,
    })

    expect(harness.acquireServiceTicket).toHaveBeenCalledTimes(1)
    expect(harness.acquireServiceTicket).toHaveBeenCalledWith(
      `${CXCYPT_PT_BASE_URL}/UnifiedAuth/CASLogin`
    )
    expect(harness.requests.every((request) => request.timeoutMs === 12_345)).toBe(true)
    expect(new Set(harness.jars).size).toBe(1)
    expect(harness.jars[0]).toBe(client.getJar())

    const declarationRequest = harness.requests.find((request) =>
      request.url.includes("/XueFen/Declare/Index?")
    )!
    expect(new URL(declarationRequest.url).searchParams.get("BatchID")).toBe("b1")
    const recordRequest = harness.requests.find((request) =>
      request.url.includes("/XueFen/Summary?")
    )!
    expect(new URL(recordRequest.url).searchParams.get("GetCGYear")).toBe("2025")
    expect(new URL(recordRequest.url).searchParams.get("PageSize")).toBe("50")
  })

  it("reauthenticates once when an authorized query redirects to login", async () => {
    let summaryAttempts = 0
    const harness = createHarness((request) => {
      const authenticated = authenticationRoute(request)
      if (authenticated) return authenticated
      if (new URL(request.url).pathname === "/ysu_xf/XueFen/SummaryQuery/Index") {
        summaryAttempts += 1
        if (summaryAttempts === 1) {
          return response("login", {
            url: `${CXCYPT_BASE_URL}/System/User/Login?ReturnUrl=%2F`,
          })
        }
        return response(table(["账号", "总学分"], [["2026001", "7"]]), {
          url: request.url,
        })
      }
      throw new Error(`unexpected URL: ${request.url}`)
    })
    const client = createCxcyptClient({
      session: harness.transport,
      getCas: () => harness.cas,
    })

    await expect(client.querySummary()).resolves.toMatchObject({
      totalCredits: 7,
    })
    expect(summaryAttempts).toBe(2)
    expect(harness.acquireServiceTicket).toHaveBeenCalledTimes(2)
  })

  it("maps bridge, transport, HTTP and malformed-table failures to typed errors", async () => {
    const bridgeFailure = createHarness((request) => {
      if (request.url.startsWith(`${CXCYPT_PT_BASE_URL}/UnifiedAuth/CASLogin`)) {
        return response("cas", { url: request.url })
      }
      return response("no ticket", { status: 200, url: request.url })
    })
    await expect(
      createCxcyptClient({
        session: bridgeFailure.transport,
        getCas: () => bridgeFailure.cas,
      }).querySummary()
    ).rejects.toBeInstanceOf(CxcyptNotLoggedInError)

    for (const failure of ["network", "http", "table"] as const) {
      const harness = createHarness((request) => {
        const authenticated = authenticationRoute(request)
        if (authenticated) return authenticated
        if (failure === "network") throw new Error("socket closed")
        if (failure === "http") return response("failure", { status: 503, url: request.url })
        return response("<html>no table</html>", { url: request.url })
      })
      const promise = createCxcyptClient({
        session: harness.transport,
        getCas: () => harness.cas,
      }).querySummary()
      await expect(promise).rejects.toBeInstanceOf(CxcyptProtocolError)
      if (failure === "network") await expect(promise).rejects.toThrow("socket closed")
      if (failure === "http") await expect(promise).rejects.toThrow("HTTP 503")
      if (failure === "table") await expect(promise).rejects.toThrow("no data table")
    }
  })

  it("single-flights and caches batches, resets jar/cache, and queries all batches four at a time", async () => {
    const batches = Array.from({ length: 6 }, (_, index) => ({
      id: `b${index}`,
      name: `批次 ${index}`,
    }))
    let declareRequests = 0
    let activeRecords = 0
    let maxActiveRecords = 0
    const recordGates = batches.map(() => Promise.withResolvers<void>())
    const fourRecordsStarted = Promise.withResolvers<void>()
    const harness = createHarness(async (request) => {
      const authenticated = authenticationRoute(request)
      if (authenticated) return authenticated
      const url = new URL(request.url)
      if (url.pathname === "/ysu_xf/XueFen/Declare/Index") {
        declareRequests += 1
        return response(
          `<select name="BatchID"><option value="">请选择</option>${batches
            .map((batch) => `<option value="${batch.id}"> ${batch.name} </option>`)
            .join("")}</select>`,
          { url: request.url }
        )
      }
      if (url.pathname === "/ysu_xf/XueFen/Summary") {
        const batchId = url.searchParams.get("BatchID")!
        activeRecords += 1
        maxActiveRecords = Math.max(maxActiveRecords, activeRecords)
        if (activeRecords === 4) fourRecordsStarted.resolve()
        await recordGates[Number(batchId.slice(1))]!.promise
        activeRecords -= 1
        return response(table(["项目名称", "所属批次"], [[`项目 ${batchId}`, `名称 ${batchId}`]]), {
          url: request.url,
        })
      }
      throw new Error(`unexpected URL: ${request.url}`)
    })
    const client = createCxcyptClient({
      session: harness.transport,
      getCas: () => harness.cas,
    })

    const [first, second] = await Promise.all([client.queryBatches(), client.queryBatches()])
    expect(first).toBe(second)
    expect(first).toHaveLength(6)
    expect(declareRequests).toBe(1)

    const previousJar = client.getJar()
    client.reset()
    expect(client.getJar()).not.toBe(previousJar)
    await client.queryBatches()
    expect(declareRequests).toBe(2)

    const allRecordsPromise = client.queryAllRecords()
    await fourRecordsStarted.promise
    expect(maxActiveRecords).toBe(4)
    for (const gate of recordGates) gate.resolve()
    const records = await allRecordsPromise
    expect(records.map((record) => record.itemName)).toEqual(
      batches.map((batch) => `项目 ${batch.id}`)
    )
    expect(maxActiveRecords).toBe(4)
    expect(declareRequests).toBe(2)
  })

  it("filters every batch by achievement year and loads all record pages", async () => {
    const recordRequests: HttpRequest[] = []
    const harness = createHarness((request) => {
      const authenticated = authenticationRoute(request)
      if (authenticated) return authenticated
      const url = new URL(request.url)
      if (url.pathname === "/ysu_xf/XueFen/Declare/Index") {
        return response('<select name="BatchID"><option value="b1">批次一</option></select>', {
          url: request.url,
        })
      }
      if (url.pathname === "/ysu_xf/XueFen/Summary") {
        recordRequests.push(request)
        const pageIndex = Number(url.searchParams.get("PageIndex") ?? 1)
        return response(
          `${table(["项目名称", "取得成果年份", "状态"], [[`项目 ${pageIndex}`, "2026", "已认定"]])}<span>共2页2条记录，当前显示：第 ${pageIndex} 页</span>`,
          { url: request.url }
        )
      }
      throw new Error(`unexpected URL: ${request.url}`)
    })
    const client = createCxcyptClient({
      session: harness.transport,
      getCas: () => harness.cas,
    })

    await expect(client.queryAllRecords("2026")).resolves.toMatchObject([
      { itemName: "项目 1", year: "2026" },
      { itemName: "项目 2", year: "2026" },
    ])
    expect(recordRequests).toHaveLength(2)
    expect(
      recordRequests.every(
        (request) => new URL(request.url).searchParams.get("GetCGYear") === "2026"
      )
    ).toBe(true)
    expect(new URL(recordRequests[1]!.url).searchParams.get("PageIndex")).toBe("2")
  })
})
