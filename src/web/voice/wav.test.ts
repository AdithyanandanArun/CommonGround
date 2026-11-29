import { describe, expect, it } from 'vitest'
import { encodeWav, toBase64 } from './wav'

function readAscii(view: DataView, offset: number, length: number): string {
  let text = ''
  for (let i = 0; i < length; i++) text += String.fromCharCode(view.getUint8(offset + i))
  return text
}

describe('encodeWav', () => {
  it('writes a valid 16-bit mono RIFF header', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 0.25])
    const buffer = encodeWav(samples, 16000)
    const view = new DataView(buffer)
    const dataBytes = samples.length * 2

    expect(buffer.byteLength).toBe(44 + dataBytes)
    expect(readAscii(view, 0, 4)).toBe('RIFF')
    expect(view.getUint32(4, true)).toBe(36 + dataBytes)
    expect(readAscii(view, 8, 4)).toBe('WAVE')
    expect(readAscii(view, 12, 4)).toBe('fmt ')
    expect(view.getUint32(16, true)).toBe(16)
    expect(view.getUint16(20, true)).toBe(1)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(24, true)).toBe(16000)
    expect(view.getUint32(28, true)).toBe(32000)
    expect(view.getUint16(32, true)).toBe(2)
    expect(view.getUint16(34, true)).toBe(16)
    expect(readAscii(view, 36, 4)).toBe('data')
    expect(view.getUint32(40, true)).toBe(dataBytes)
  })

  it('converts floats to clamped 16-bit PCM', () => {
    const buffer = encodeWav(new Float32Array([0, 1, -1, 2, -2, 0.5]), 16000)
    const view = new DataView(buffer)
    const read = (index: number) => view.getInt16(44 + index * 2, true)

    expect(read(0)).toBe(0)
    expect(read(1)).toBe(32767)
    expect(read(2)).toBe(-32768)
    expect(read(3)).toBe(32767)
    expect(read(4)).toBe(-32768)
    expect(read(5)).toBe(16384)
  })

  it('writes an empty clip as a header only', () => {
    const buffer = encodeWav(new Float32Array(0), 16000)
    expect(buffer.byteLength).toBe(44)
    expect(new DataView(buffer).getUint32(40, true)).toBe(0)
  })
})

describe('toBase64', () => {
  it('encodes known bytes', () => {
    const bytes = new TextEncoder().encode('hello')
    expect(toBase64(bytes.buffer)).toBe('aGVsbG8=')
  })

  it('round-trips a large buffer', () => {
    const length = 300_000
    const source = new Uint8Array(length)
    for (let i = 0; i < length; i++) source[i] = (i * 31 + (i >> 8)) & 0xff
    const encoded = toBase64(source.buffer)
    const decoded = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0))

    expect(decoded.length).toBe(length)
    expect(decoded.every((byte, index) => byte === source[index])).toBe(true)
  })
})
