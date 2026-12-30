const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const encoder = new TextEncoder()

export type AuthFormErrors = Partial<Record<'name' | 'email' | 'password' | 'confirmPassword', string>>

export function validateSignup(name: string, email: string, password: string, confirmPassword: string): AuthFormErrors {
  const errors: AuthFormErrors = {}
  const cleanName = name.trim()
  const cleanEmail = email.trim()

  if (cleanName.length < 1 || cleanName.length > 100) errors.name = 'Enter a name between 1 and 100 characters.'
  if (cleanEmail.length > 254 || !EMAIL_PATTERN.test(cleanEmail)) errors.email = 'Enter a valid email address.'
  if (password.length < 12) errors.password = 'Use at least 12 characters.'
  else if (encoder.encode(password).length > 72) errors.password = 'Password must be no more than 72 UTF-8 bytes.'
  if (password !== confirmPassword) errors.confirmPassword = 'Passwords do not match.'

  return errors
}

export function validateLogin(email: string, password: string): AuthFormErrors {
  const errors: AuthFormErrors = {}
  const cleanEmail = email.trim()
  if (cleanEmail.length > 254 || !EMAIL_PATTERN.test(cleanEmail)) errors.email = 'Enter a valid email address.'
  if (!password) errors.password = 'Enter your password.'
  else if (encoder.encode(password).length > 72) errors.password = 'Password must be no more than 72 UTF-8 bytes.'
  return errors
}
