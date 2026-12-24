import { describe, expect, it, vi } from "vitest"
import { createMockSerial } from "@/test/mocks/mock-serial-port"
import { SerialManager } from "./serial-manager"

function nextTick() {
  return new Promise((resolve) => setTimeout(resolve, 5))
}

describe("SerialManager", () => {
  it("transitions states and emits incoming lines", async () => {
    const mock = createMockSerial()
    const manager = new SerialManager({ factory: mock.factory })
    const states: string[] = []
    manager.onState((s) => states.push(s))

    const lines: { text: string; dir: string }[] = []
    manager.onLine((event) => lines.push({ text: event.text, dir: event.dir }))

    await manager.connect(115200)
    expect(manager.state).toBe("connected")

    await mock.receive("$PAIR001,005,0*3E\r\n$GNGGA,a*70\r\n")
    await nextTick()

    expect(lines.map((l) => l.text)).toEqual(["$PAIR001,005,0*3E", "$GNGGA,a*70"])
    expect(states).toEqual(["connecting", "connected"])
  })

  it.each([undefined, new Error("unplugged")])("cleans up after the stream ends with %s", async (error) => {
    const mock = createMockSerial()
    const manager = new SerialManager({ factory: mock.factory })
    await manager.connect(115200)
    mock.end(error)
    await nextTick()
    expect(manager.state).toBe(error ? "error" : "disconnected")
    expect(manager.error).toBe(error?.message ?? null)
    expect(manager.baudRate).toBeNull()
    expect(mock.closed).toBe(true)
    expect(mock.port.readable?.locked).toBe(false)
    expect(mock.port.writable?.locked).toBe(false)
    await expect(manager.write("test")).rejects.toThrow("Not connected")
  })

  it("drops oversized and unfinished lines and resumes at the next delimiter", async () => {
    const mock = createMockSerial()
    const manager = new SerialManager({ factory: mock.factory })
    const lines: string[] = []
    manager.onLine(({ text }) => lines.push(text))
    await manager.connect(115200)
    await mock.receive("x".repeat(8192))
    await mock.receive("overflow")
    await mock.receive("tail\r\nval")
    await mock.receive("id\npartial")
    await manager.disconnect()
    expect(lines).toEqual(["valid"])
  })

  it("changes baud without a second port request", async () => {
    const mock = createMockSerial()
    const request = vi.spyOn(mock.factory, "request")
    const manager = new SerialManager({ factory: mock.factory })
    await manager.connect(115200)
    await manager.setBaudRate(9600)
    expect(request).toHaveBeenCalledTimes(1)
    expect(manager.baudRate).toBe(9600)
    await manager.write("test")
    expect(mock.transmissions).toEqual(["test\r\n"])
    await manager.disconnect()
  })

  it("resumes with a replacement stream after a recoverable error", async () => {
    const mock = createMockSerial()
    const manager = new SerialManager({ factory: mock.factory })
    const lines: string[] = []
    manager.onLine(({ text }) => lines.push(text))
    await manager.connect(115200)
    await mock.receive("partial")
    mock.replaceReader()
    await mock.receive("recovered\n")
    await nextTick()
    expect(lines).toEqual(["recovered"])
    expect(manager.state).toBe("connected")
    await manager.disconnect()
  })

  it("writes a sentence ending with CRLF", async () => {
    const mock = createMockSerial()
    const manager = new SerialManager({ factory: mock.factory })
    await manager.connect(115200)
    await manager.write("$PAIR005*3F")
    expect(mock.transmissions[0]).toBe("$PAIR005*3F\r\n")
  })

  it("disconnects even when a write never settles", async () => {
    const mock = createMockSerial()
    const writable = new WritableStream<Uint8Array>({ write: () => new Promise<void>(() => {}) })
    Object.defineProperty(mock.port, "writable", { value: writable })
    const manager = new SerialManager({ factory: mock.factory })
    await manager.connect(115200)
    void manager.write("test").catch(() => {})
    await nextTick()
    await manager.disconnect()
    expect(mock.closed).toBe(true)
    expect(writable.locked).toBe(false)
    expect(manager.state).toBe("disconnected")
  })

  it("disconnect closes the port and stops emitting", async () => {
    const mock = createMockSerial()
    const manager = new SerialManager({ factory: mock.factory })
    await manager.connect(115200)
    await manager.disconnect()
    expect(mock.closed).toBe(true)
    expect(manager.state).toBe("disconnected")
  })
})
