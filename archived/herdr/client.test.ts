import { describe, expect, it, vi } from "vitest"
import {
  callHerdrRpc,
  extractSseEvents,
  fetchBridgeHealth,
  getHerdrSessionSnapshot,
  HerdrClientError,
  normalizeBridgeUrl,
  readHerdrPaneOutput,
  renameHerdrPane,
  splitHerdrPane,
} from "./client"

describe("herdr client", () => {
  it("normalizes bridge URLs", () => {
    expect(normalizeBridgeUrl(" http://127.0.0.1:4789/// ")).toBe("http://127.0.0.1:4789")
    expect(normalizeBridgeUrl("")).toBe("http://127.0.0.1:4789")
  })

  it("extracts SSE frames incrementally across partial chunks", () => {
    const first = extractSseEvents(
      'event: ready\ndata: {"bridgeVersion":"0.1.0"}\n\n: keepalive\n\nevent: herdr\ndata: {"type":"pane'
    )
    expect(first.events).toEqual([{ event: "ready", data: '{"bridgeVersion":"0.1.0"}' }])
    expect(first.rest).toBe('event: herdr\ndata: {"type":"pane')

    const second = extractSseEvents(`${first.rest}.updated"}\n\n`)
    expect(second.events).toEqual([{ event: "herdr", data: '{"type":"pane.updated"}' }])
    expect(second.rest).toBe("")
  })

  it("fetches full session.snapshot with workspaces, tabs, and panes", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "1",
          result: {
            type: "session_snapshot",
            snapshot: {
              version: "0.9.5",
              protocol: 22,
              focused_pane_id: "w1:p6",
              workspaces: [{ workspace_id: "w1", label: "gh-bot", focused: true }],
              tabs: [{ tab_id: "w1:t2", workspace_id: "w1", label: "Main", focused: true }],
              panes: [
                {
                  pane_id: "w1:p6",
                  workspace_id: "w1",
                  tab_id: "w1:t2",
                  agent: "agy",
                  agent_status: "working",
                  focused: true,
                },
              ],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )

    const snapshot = await getHerdrSessionSnapshot(
      { bridgeUrl: "http://127.0.0.1:4789/", token: "secret-token" },
      mockFetch
    )
    expect(snapshot.version).toBe("0.9.5")
    expect(snapshot.panes).toHaveLength(1)
    expect(snapshot.tabs[0]?.label).toBe("Main")
    expect(mockFetch).toHaveBeenCalledWith(
      "http://127.0.0.1:4789/rpc",
      expect.objectContaining({
        method: "POST",
        headers: {
          Authorization: "Bearer secret-token",
          "Content-Type": "application/json",
        },
      })
    )
  })

  it("raises structured HerdrClientError on RPC error", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "2",
          error: { code: "unauthorized", message: "Missing or invalid Bearer token" },
        }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      )
    )

    await expect(
      callHerdrRpc({ bridgeUrl: "http://127.0.0.1:4789", token: "bad" }, "ping", {}, mockFetch)
    ).rejects.toMatchObject({
      name: "HerdrClientError",
      code: "unauthorized",
      status: 401,
    } satisfies Partial<HerdrClientError>)
  })

  it("reads health, ANSI pane.read, and pane control RPCs", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            bridgeVersion: "0.1.0",
            herdrVersion: "0.9.5",
            protocol: 22,
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "3",
            result: {
              type: "pane_read",
              read: {
                pane_id: "w1:p1",
                workspace_id: "w1",
                tab_id: "w1:t1",
                source: "visible",
                format: "ansi",
                text: "\x1b[32mhello\x1b[0m",
                revision: 7,
                truncated: false,
              },
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "4", result: {} }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "5", result: {} }), { status: 200 }))

    const health = await fetchBridgeHealth("http://127.0.0.1:4789", mockFetch)
    expect(health.herdrVersion).toBe("0.9.5")

    const output = await readHerdrPaneOutput(
      { bridgeUrl: "http://127.0.0.1:4789", token: "tok" },
      "w1:p1",
      80,
      mockFetch,
      undefined,
      "visible"
    )
    expect(output.text).toBe("\x1b[32mhello\x1b[0m")
    expect(output.revision).toBe(7)

    await renameHerdrPane({ bridgeUrl: "http://127.0.0.1:4789", token: "tok" }, "w1:p1", "Dev", mockFetch)
    await splitHerdrPane(
      { bridgeUrl: "http://127.0.0.1:4789", token: "tok" },
      { targetPaneId: "w1:p1", direction: "right" },
      mockFetch
    )
    expect(mockFetch).toHaveBeenCalledTimes(4)
  })
})
