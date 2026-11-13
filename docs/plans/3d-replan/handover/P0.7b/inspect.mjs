// Prints input and output names and shapes of ONNX files. Usage: node inspect.mjs <model.onnx>...
import { ort } from './lib.mjs'
for (const f of process.argv.slice(2)) {
  const s = await ort.InferenceSession.create(f)
  console.log('==', f)
  for (const n of s.inputNames) console.log(' in ', n, JSON.stringify(s.inputMetadata?.find?.((m) => m.name === n) ?? ''))
  for (const n of s.outputNames) console.log(' out', n, JSON.stringify(s.outputMetadata?.find?.((m) => m.name === n) ?? ''))
}
