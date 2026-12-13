import { parentPort, workerData } from 'node:worker_threads'
import { getQuickJS } from 'quickjs-emscripten'
import type { Rules } from './types.ts'

const { source, rules, mailbox }: { source: string; rules: Rules; mailbox: SharedArrayBuffer } =
  workerData
const status = new Int32Array(mailbox, 0, 1)
const bytes = new Uint8Array(mailbox, 4)
const port = parentPort!

// Capture the serialization helpers before user code runs. No host functions
// are injected into the guest. Project onto plain records so undefined,
// NaN, async functions, arrays and custom toJSON cannot mask invalid output.
const bridge = `
  delete Math.random;
  delete globalThis.eval;
  delete Function.prototype.constructor;
  delete globalThis.Function;
  (() => {
    const parse = JSON.parse, stringify = JSON.stringify;
    const proto = Object.prototype, getProto = Object.getPrototypeOf;
    const keys = Reflect.ownKeys, finite = Number.isFinite;
    const plain = v => v !== null && typeof v === "object" &&
      (getProto(v) === proto || getProto(v) === null);
    return (control, json) => {
      const out = control(parse(json));
      if (!plain(out)) return "";
      const commands = {__proto__: null};
      const ids = keys(out);
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i], cmd = out[id];
        if (typeof id !== "string" || !plain(cmd)) return "";
        const modes = keys(cmd);
        if (modes.length !== 1 || typeof modes[0] !== "string") return "";
        const value = cmd[modes[0]];
        if (!finite(value)) return "";
        commands[id] = {__proto__: null, [modes[0]]: value};
      }
      return stringify(commands);
    };
  })()
`

function reply(length: number) {
  Atomics.store(status, 0, length)
  Atomics.notify(status, 0)
}

let remaining = rules.interruptBudget
async function start() {
  const runtime = (await getQuickJS()).newRuntime()
  runtime.setMaxStackSize(256 * 1024)
  runtime.setMemoryLimit(rules.memoryBytes)
  runtime.setInterruptHandler(() => --remaining < 0)
  const vm = runtime.newContext({
    intrinsics: {
      BaseObjects: true,
      JSON: true,
      MapSet: true,
      Eval: true,
    },
  })

  function evaluate(code: string) {
    const result = vm.evalCode(code, 'controller.js', { type: 'global', strict: true })
    if (result.error || vm.typeof(result.value) !== 'function') {
      result.dispose()
      throw new Error()
    }
    return result.value
  }
  const invoke = evaluate(bridge)
  remaining = rules.interruptBudget
  const control = evaluate(source + '\n;control')
  port.on('message', (json: string) => {
    remaining = rules.interruptBudget
    let length = -2
    try {
      const input = vm.newString(json)
      const response = vm.callFunction(invoke, vm.undefined, control, input)
      input.dispose()
      if (!response.error && vm.typeof(response.value) === 'string') {
        const output = Buffer.from(vm.getString(response.value))
        if (output.length && output.length <= bytes.length) {
          bytes.set(output)
          length = output.length
        } else {
          length = -3
        }
      }
      response.dispose()
    } catch {
      length = -2
    }
    reply(remaining < 0 ? -1 : length)
  })
  port.postMessage(null)
}
start().catch(() => port.postMessage(remaining < 0 ? 'controller_timeout' : 'controller_crash'))
