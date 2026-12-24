import type { ConnectionState, LineDirection, LineEvent, SerialPortFactory, SerialPortLike } from "./types"

const MAX_LINE_LENGTH = 8192
const LINE_SPLIT = /\r\n|\n|\r/

export type SerialManagerListener = (event: LineEvent) => void
export type StateListener = (state: ConnectionState, error?: string | null) => void

export interface SerialManagerOptions {
  factory: SerialPortFactory
}

export class SerialManager {
  private factory: SerialPortFactory
  private port: SerialPortLike | null = null
  private currentBaud: number | null = null
  private readerLoop: Promise<void> | null = null
  private readAbort: AbortController | null = null
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null
  private encoder = new TextEncoder()
  private lineListeners = new Set<SerialManagerListener>()
  private stateListeners = new Set<StateListener>()
  private currentState: ConnectionState = "disconnected"
  private currentError: string | null = null

  constructor(opts: SerialManagerOptions) {
    this.factory = opts.factory
  }

  get state(): ConnectionState {
    return this.currentState
  }

  get error(): string | null {
    return this.currentError
  }

  get baudRate(): number | null {
    return this.currentBaud
  }

  isSupported(): boolean {
    return this.factory.isSupported()
  }

  onLine(handler: SerialManagerListener): () => void {
    this.lineListeners.add(handler)
    return () => this.lineListeners.delete(handler)
  }

  onState(handler: StateListener): () => void {
    this.stateListeners.add(handler)
    return () => this.stateListeners.delete(handler)
  }

  async connect(baudRate: number): Promise<void> {
    if (this.currentState !== "disconnected" && this.currentState !== "error") {
      throw new Error("Already connected or connecting")
    }
    await this.openPort(baudRate)
  }

  async setBaudRate(baudRate: number): Promise<void> {
    if (this.currentState !== "connected" || !this.port || this.currentBaud === baudRate) return
    const port = this.port
    await this.disconnect()
    await this.openPort(baudRate, port)
  }

  private async openPort(baudRate: number, selected?: SerialPortLike): Promise<void> {
    this.setState("connecting", null)
    try {
      const port = selected ?? (await this.factory.request())
      await port.open({ baudRate })
      this.port = port
      this.currentBaud = baudRate
      if (!port.readable || !port.writable) throw new Error("Serial streams unavailable")
      this.writer = port.writable.getWriter()
      this.readAbort = new AbortController()
      this.readerLoop = this.readPort(port, this.readAbort.signal)
      this.setState("connected", null)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      await this.cleanupPort()
      this.setState("error", message)
      throw err
    }
  }

  async disconnect(): Promise<void> {
    if (this.currentState !== "connected" && this.currentState !== "error") return
    await this.finishConnection(null)
  }

  private async finishConnection(error: string | null): Promise<void> {
    this.setState("disconnecting", null)
    await this.cleanupPort()
    this.setState(error === null ? "disconnected" : "error", error)
  }

  async write(line: string): Promise<void> {
    if (this.currentState !== "connected" || !this.writer) throw new Error("Not connected")
    const text = line.endsWith("\r\n") ? line : `${line}\r\n`
    await this.writer.write(this.encoder.encode(text))
    this.emitLine({ text: text.replace(/\r?\n$/, ""), ts: Date.now(), dir: "tx" })
  }

  private setState(state: ConnectionState, error: string | null): void {
    this.currentState = state
    this.currentError = error
    for (const l of this.stateListeners) l(state, error)
  }

  private emitLine(event: LineEvent): void {
    for (const l of this.lineListeners) l(event)
  }

  private async readPort(port: SerialPortLike, signal: AbortSignal): Promise<void> {
    while (!signal.aborted && port.readable) {
      const stream = port.readable
      try {
        await this.readStream(stream, signal)
        break
      } catch (err) {
        if (signal.aborted) return
        if (port.readable && port.readable !== stream) continue
        void this.finishConnection(err instanceof Error ? err.message : String(err))
        return
      }
    }
    if (!signal.aborted) void this.finishConnection(null)
  }

  private async readStream(stream: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<void> {
    const reader = stream.getReader()
    const cancel = () => void reader.cancel().catch(() => {})
    signal.addEventListener("abort", cancel)
    const decoder = new TextDecoder("utf-8", { fatal: false })
    let buffer = ""
    let dropping = false
    try {
      while (!signal.aborted) {
        const { value, done } = await reader.read()
        if (done || signal.aborted) break
        const parts = decoder.decode(value, { stream: true }).split(LINE_SPLIT)
        const ts = Date.now()
        for (const [index, part] of parts.entries()) {
          if (buffer.length + part.length > MAX_LINE_LENGTH) dropping = true
          if (!dropping) buffer += part
          if (index === parts.length - 1) break
          if (!dropping && buffer) this.emitLine({ text: buffer, ts, dir: "rx" })
          dropping = false
          buffer = ""
        }
      }
    } finally {
      signal.removeEventListener("abort", cancel)
      reader.releaseLock()
    }
  }

  private async cleanupPort(): Promise<void> {
    this.currentBaud = null
    if (this.readAbort) {
      this.readAbort.abort()
      this.readAbort = null
    }
    if (this.writer) {
      void this.writer.abort().catch(() => {})
      try {
        this.writer.releaseLock()
      } catch {
        // ignore
      }
      this.writer = null
    }
    if (this.readerLoop) {
      try {
        await this.readerLoop
      } catch {
        // ignore
      }
      this.readerLoop = null
    }
    if (this.port) {
      try {
        await this.port.close()
      } catch {
        // ignore
      }
      this.port = null
    }
  }
}

export type { LineDirection, LineEvent }
