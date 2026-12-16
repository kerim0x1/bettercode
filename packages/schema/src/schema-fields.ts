import { z } from "zod"

// Each Zod instance retains its own parser and fluent methods. Reuse these
// immutable leaf schemas across the hundreds of fields in the chat and
// provider contracts, which both the renderer and the backend load on boot.
// Keep field-specific limits, error messages and defaults at their call sites.
export const text = z.string()
export const optionalText = text.optional()
export const nullableText = text.nullable()
export const nullishText = nullableText.optional()
export const trimmedText = text.trim().min(1)
export const optionalTrimmedText = trimmedText.optional()
export const flag = z.boolean()
export const optionalFlag = flag.optional()
export const unknownValue = z.unknown()
export const optionalUnknown = unknownValue.optional()
const integer = z.number().int()
export const optionalInteger = integer.optional()
export const count = integer.nonnegative()
export const optionalCount = count.optional()
export const optionalNonnegativeNumber = z
  .number()
  .finite()
  .nonnegative()
  .optional()
