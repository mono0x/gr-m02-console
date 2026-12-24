import type { SerialPortFactory, SerialPortLike } from "@/serial/types"

export interface MockSerialController {
  port: SerialPortLike
  readonly factory: SerialPortFactory
  replaceReader(): void
  end(error?: Error): void
  receive(text: string): Promise<void>
  readonly transmissions: string[]
  closed: boolean
}

export function createMockSerial(): MockSerialController {
  let rxController: ReadableStreamDefaultController<Uint8Array> | null = null
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const transmissions: string[] = []
  const state = { closed: false, opened: false }

  const createReadable = () =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        rxController = controller
      },
    })

  const createWritable = () =>
    new WritableStream<Uint8Array>({
      write(chunk) {
        transmissions.push(decoder.decode(chunk))
      },
    })

  let readable = createReadable()
  let writable = createWritable()

  const port: SerialPortLike = {
    async open() {
      if (state.closed) {
        readable = createReadable()
        writable = createWritable()
        state.closed = false
      }
      state.opened = true
    },
    async close() {
      state.closed = true
      try {
        rxController?.close()
      } catch {
        // ignore
      }
    },
    get readable() {
      return readable
    },
    get writable() {
      return writable
    },
  }

  return {
    port,
    factory: {
      isSupported: () => true,
      request: async () => port,
    },
    replaceReader() {
      rxController?.error(new Error("framing"))
      readable = createReadable()
    },
    end(error) {
      if (error) rxController?.error(error)
      else rxController?.close()
    },
    async receive(text: string) {
      if (!rxController) return
      rxController.enqueue(encoder.encode(text))
    },
    get transmissions() {
      return transmissions
    },
    get closed() {
      return state.closed
    },
  }
}
