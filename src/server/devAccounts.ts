import { checkEmail, checkNewPassword } from '../shared/account'
import type { DevAccount } from './config'
import type { Accounts, SessionUser } from './domain/accounts'

/**
 * Development only: creates the accounts of .env.example that do not exist,
 * all in the household of the first one. Returns the emails it created.
 */
export async function ensureDevAccounts(
  accounts: Accounts,
  devAccounts: readonly DevAccount[],
  hash: (password: string) => Promise<string>,
  timezone: string,
): Promise<string[]> {
  const created: string[] = []
  let householdId: string | null = null
  for (const dev of devAccounts) {
    const email = checkEmail(dev.email)
    const password = checkNewPassword(dev.password)
    if (!email.ok || !password.ok) {
      console.warn(`La cuenta de desarrollo ${dev.email} no es válida: no se crea.`)
      continue
    }
    const existing = await accounts.findUserByEmail(email.value)
    if (existing) {
      householdId ??= existing.householdId
      continue
    }
    const account = { name: dev.name, email: email.value, passwordHash: await hash(password.value) }
    const user: SessionUser | 'email_taken' = householdId
      ? await accounts.createInHousehold(account, householdId)
      : await accounts.createWithHousehold(account, timezone)
    if (user === 'email_taken') continue
    householdId ??= user.householdId
    created.push(user.email)
  }
  return created
}
