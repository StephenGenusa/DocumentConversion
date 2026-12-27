import { describe, it, expect } from 'vitest'
import { classifyPdfError } from '../../src/core/readers/pdf'
import { ConversionError } from '../../src/core/errors'

describe('PDF password error classification', () => {
  it('maps PasswordException NEED_PASSWORD to password-required', () => {
    const err = classifyPdfError({ name: 'PasswordException', code: 1, message: 'No password given' })
    expect(err).toBeInstanceOf(ConversionError)
    expect(err?.code).toBe('password-required')
  })

  it('maps PasswordException INCORRECT_PASSWORD to wrong-password', () => {
    const err = classifyPdfError({ name: 'PasswordException', code: 2, message: 'Incorrect Password' })
    expect(err).toBeInstanceOf(ConversionError)
    expect(err?.code).toBe('wrong-password')
  })

  it('returns null for unrelated errors', () => {
    expect(classifyPdfError(new Error('corrupt stream'))).toBeNull()
  })
})
