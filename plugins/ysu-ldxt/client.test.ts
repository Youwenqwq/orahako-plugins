import { describe, expect, it, vi, type Mock } from "vitest"
import { ProviderErrorCode, type CasSlice } from "@orahako/academic-sdk"
import { SimpleCookieJar, type CookieJar, type HttpRequest, type HttpResponse } from "@orahako/sdk"
import {
  LDXT_BASE_URL,
  LDXT_ENROLL_PATH,
  LDXT_LOGIN_PATH,
  LDXT_SSO_PATH,
  LDXT_SUMMARY_PATH,
  LDXT_SUMMARY_QUERY_PATH,
  LdxtClient,
  LdxtNotLoggedInError,
  LdxtProtocolError,
  mapLdxtError,
} from "./client"

function response(url: string, body = "", status = 200): HttpResponse {
  return {
    status,
    url,
    headers: {},
    text: async () => body,
    arrayBuffer: async () => new ArrayBuffer(0),
  }
}

function table(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  return `<table><thead><tr>${headers.map((header) => `<th>${header}</th>`).join("")}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`
}

interface MockTransport {
  createCookieJar(): CookieJar
  fetchWithJar: Mock<(jar: CookieJar, request: HttpRequest) => Promise<HttpResponse>>
}

function createTransport(): MockTransport {
  return {
    createCookieJar: () => new SimpleCookieJar(),
    fetchWithJar: vi.fn<(jar: CookieJar, request: HttpRequest) => Promise<HttpResponse>>(),
  }
}

function createCas(): CasSlice & {
  acquireServiceTicket: Mock<
    (serviceUrl: string) => Promise<{ ticket: string; redirectUrl: string }>
  >
} {
  return {
    acquireServiceTicket: vi.fn(async (serviceUrl: string) => ({
      ticket: "ST-test",
      redirectUrl: `${serviceUrl}?ticket=ST-test`,
    })),
  }
}

function queueHandshake(transport: MockTransport, nextPath = "/System/User/LoginRole"): void {
  transport.fetchWithJar
    .mockResolvedValueOnce(response(`${LDXT_BASE_URL}${LDXT_SSO_PATH}?ticket=ST-test`))
    .mockResolvedValueOnce(
      response(
        `${LDXT_BASE_URL}${LDXT_SSO_PATH}`,
        JSON.stringify({ Success: true, Data: { Url: nextPath } })
      )
    )
    .mockResolvedValueOnce(response(`${LDXT_BASE_URL}${nextPath}`, "ok"))
}

describe("ysu-ldxt protocol", () => {
  it("completes CAS POST SSO finalization once and parses every labor query", async () => {
    const transport = createTransport()
    const cas = createCas()
    const client = new LdxtClient(transport, () => cas)
    queueHandshake(transport)

    transport.fetchWithJar
      .mockResolvedValueOnce(
        response(
          `${LDXT_BASE_URL}${LDXT_SUMMARY_PATH}`,
          table(
            [
              "学期",
              "活动名称",
              "活动大类",
              "所属学院",
              "活动时间",
              "组织老师",
              "劳动时长",
              "学生",
              "状态",
            ],
            [
              [
                "2025-2026-1",
                '校园绿化 <span class="m-badge">自主报名</span>',
                "公益劳动",
                "信息学院",
                "2025-10-01 08:00 至 2025-10-01 10:00",
                "王老师",
                "2.5",
                "20250001 李华",
                "已认定",
              ],
            ]
          )
        )
      )
      .mockResolvedValueOnce(
        response(
          `${LDXT_BASE_URL}${LDXT_SUMMARY_QUERY_PATH}`,
          table(
            ["学生学号", "学生姓名", "学院", "专业", "班级", "年级", "学制", "劳动时长", "总学分"],
            [["20250001", "李华", "信息学院", "软件工程", "软件1班", "2025", "四年", "32", "2"]]
          )
        )
      )
      .mockResolvedValueOnce(
        response(
          `${LDXT_BASE_URL}${LDXT_ENROLL_PATH}`,
          table(
            [
              "活动名称",
              "活动大类",
              "活动时间",
              "活动地点",
              "劳动时长",
              "活动说明",
              "所属学院",
              "报名时间",
              "是否报名",
              "操作",
            ],
            [
              [
                "图书馆整理实践",
                "服务性劳动",
                "2026-11-20 09:00 至 2026-11-20 11:00",
                "西区图书馆",
                "2",
                "整理图书",
                "图书馆",
                "2026-11-15 08:00 至 2026-11-19 20:00",
                "是",
                "已报名",
              ],
            ]
          )
        )
      )

    await expect(client.queryLaborRecords({ termCode: "2025-2026-1" })).resolves.toEqual([
      expect.objectContaining({
        term: "2025-2026-1",
        name: "校园绿化",
        enrollType: "自主报名",
        department: "信息学院",
        timeStart: "2025-10-01T08:00:00",
        timeEnd: "2025-10-01T10:00:00",
        hours: 2.5,
        student: "20250001 李华",
      }),
    ])
    await expect(client.queryLaborSummary()).resolves.toMatchObject({
      studentId: "20250001",
      major: "软件工程",
      schooling: "四年",
      totalHours: 32,
      totalCredits: 2,
    })
    await expect(client.queryEnrollableActivities()).resolves.toEqual([
      expect.objectContaining({
        name: "图书馆整理实践",
        location: "西区图书馆",
        enrollStart: "2026-11-15T08:00:00",
        enrollEnd: "2026-11-19T20:00:00",
        isEnrolled: true,
        operation: "已报名",
      }),
    ])

    expect(cas.acquireServiceTicket).toHaveBeenCalledTimes(1)
    expect(cas.acquireServiceTicket).toHaveBeenCalledWith(`${LDXT_BASE_URL}${LDXT_SSO_PATH}`)
    const calls = transport.fetchWithJar.mock.calls
    expect(calls[1]![1]).toMatchObject({
      method: "POST",
      url: `${LDXT_BASE_URL}${LDXT_SSO_PATH}`,
    })
    expect(calls[3]![1].url).toContain("TermCode=2025-2026-1")
    expect(calls[3]![1].url).toContain("PageSize=200")
  })

  it("detects login redirects, reauthenticates once, and retries the failed query", async () => {
    const transport = createTransport()
    const cas = createCas()
    const client = new LdxtClient(transport, () => cas)
    const summaryHtml = table(
      ["学生学号", "学生姓名", "劳动时长", "总学分"],
      [["20250001", "李华", "4", "1"]]
    )
    queueHandshake(transport)
    transport.fetchWithJar.mockResolvedValueOnce(
      response(`${LDXT_BASE_URL}${LDXT_LOGIN_PATH}`, "login")
    )
    queueHandshake(transport, "/System/Home/Index")
    transport.fetchWithJar.mockResolvedValueOnce(
      response(`${LDXT_BASE_URL}${LDXT_SUMMARY_QUERY_PATH}`, summaryHtml)
    )

    await expect(client.queryLaborSummary()).resolves.toMatchObject({
      totalHours: 4,
    })
    expect(cas.acquireServiceTicket).toHaveBeenCalledTimes(2)
    expect(transport.fetchWithJar).toHaveBeenCalledTimes(8)
  })

  it("maps rejected SSO and malformed protocol responses to useful provider errors", async () => {
    const transport = createTransport()
    const cas = createCas()
    const client = new LdxtClient(transport, () => cas)
    transport.fetchWithJar
      .mockResolvedValueOnce(response(`${LDXT_BASE_URL}${LDXT_SSO_PATH}?ticket=ST-test`))
      .mockResolvedValueOnce(
        response(
          `${LDXT_BASE_URL}${LDXT_SSO_PATH}`,
          JSON.stringify({ Success: false, Message: "ticket expired" })
        )
      )

    await expect(client.queryLaborSummary()).rejects.toMatchObject({
      code: ProviderErrorCode.AUTH_SESSION_EXPIRED,
      message: "SSO finalize rejected: ticket expired",
    })
    expect(mapLdxtError(new LdxtProtocolError("bad html")).code).toBe(
      ProviderErrorCode.BACKEND_PROTOCOL_ERROR
    )
    expect(mapLdxtError(new LdxtNotLoggedInError("expired")).status).toBe(401)
  })

  it("replaces the CookieJar when reset", () => {
    const transport = createTransport()
    const client = new LdxtClient(transport, () => createCas())
    const firstJar = client.getJar()
    client.reset()
    expect(client.getJar()).not.toBe(firstJar)
  })

  it("loads every labor record page before summarizing", async () => {
    const transport = createTransport()
    const client = new LdxtClient(transport, () => createCas())
    queueHandshake(transport)
    const headers = ["活动名称", "活动时间", "劳动时长", "状态"]
    transport.fetchWithJar
      .mockResolvedValueOnce(
        response(
          `${LDXT_BASE_URL}${LDXT_SUMMARY_PATH}`,
          `${table(headers, [["第一页", "2026-01-01 08:00 至 2026-01-01 09:00", "1", "已认定"]])}<span>共2页2条记录，当前显示：第 1 页</span>`
        )
      )
      .mockResolvedValueOnce(
        response(
          `${LDXT_BASE_URL}${LDXT_SUMMARY_PATH}?PageIndex=2`,
          `${table(headers, [["第二页", "2026-01-02 08:00 至 2026-01-02 09:00", "2", "已认定"]])}<span>共2页2条记录，当前显示：第 2 页</span>`
        )
      )

    await expect(client.queryAllLaborRecords()).resolves.toMatchObject([
      { name: "第一页", hours: 1 },
      { name: "第二页", hours: 2 },
    ])
    const secondPage = transport.fetchWithJar.mock.calls.at(-1)![1]
    expect(new URL(secondPage.url).searchParams.get("PageIndex")).toBe("2")
  })
})
