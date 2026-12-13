const encoder = new TextEncoder()

/** Size of a string in UTF-8 bytes (what limits such as "100 KB per message" refer to). */
export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length
}
