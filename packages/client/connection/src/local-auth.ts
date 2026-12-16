import { createHash, timingSafeEqual } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Local account record stored in DSH_HOME/local-users.json. */
export interface LocalUser {
  readonly username: string
  readonly passwordHash: string
  readonly role: 'admin' | 'user'
  readonly createdAt: number
}

interface LocalUserFile {
  readonly users: LocalUser[]
}

/** Hash a password with SHA-256 for local storage. */
function hashPassword(password: string): string {
  return createHash('sha256').update(password).digest('hex')
}

/** Constant-time password comparison. */
function passwordMatches(actual: string, expectedHash: string): boolean {
  const actualHash = Buffer.from(hashPassword(actual), 'utf8')
  const expected = Buffer.from(expectedHash, 'utf8')
  return actualHash.byteLength === expected.byteLength && timingSafeEqual(actualHash, expected)
}

/** Local account store with a pre-provisioned default administrator. */
export class LocalUserStore {
  private users = new Map<string, LocalUser>()
  private constructor(private readonly file: string) {}

  /**
   * Open the local account store, creating the default administrator if absent.
   * @param file - JSON file path under DSH_HOME.
   * @param defaultUsername - pre-provisioned administrator name.
   * @param defaultPassword - pre-provisioned administrator password.
   */
  static async open(file: string, defaultUsername: string, defaultPassword: string): Promise<LocalUserStore> {
    const store = new LocalUserStore(file)
    try {
      const text = await readFile(file, 'utf8')
      const parsed = JSON.parse(text) as LocalUserFile
      for (const user of parsed.users) {
        store.users.set(user.username, user)
      }
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (defaultUsername !== '' && defaultUsername !== 'admin' && !store.users.has(defaultUsername)) {
      const legacy = store.users.get('admin')
      if (legacy !== undefined) {
        store.users.delete('admin')
        store.users.set(defaultUsername, { ...legacy, username: defaultUsername })
        await store.persist()
      }
    }
    if (store.users.size === 0 && defaultUsername !== '' && defaultPassword !== '') {
      await store.createUser(defaultUsername, defaultPassword, 'admin')
    }
    return store
  }

  /** Create a local account and persist the store. */
  async createUser(username: string, password: string, role: 'admin' | 'user'): Promise<void> {
    const user: LocalUser = {
      username,
      passwordHash: hashPassword(password),
      role,
      createdAt: Date.now(),
    }
    this.users.set(username, user)
    await this.persist()
  }

  /** Verify a username/password pair and return the account role on success. */
  verify(username: string, password: string): { readonly role: 'admin' | 'user' } | undefined {
    const user = this.users.get(username)
    if (user === undefined || !passwordMatches(password, user.passwordHash)) return undefined
    return { role: user.role }
  }

  /** Return the first administrator used by launch-token sessions. */
  administratorName(): string | undefined {
    return Array.from(this.users.values()).find(user => user.role === 'admin')?.username
  }

  /** Return whether an account exists. */
  has(username: string): boolean {
    return this.users.has(username)
  }

  private async persist(): Promise<void> {
    const payload: LocalUserFile = { users: Array.from(this.users.values()) }
    await mkdir(dirname(this.file), { recursive: true })
    await writeFile(this.file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  }
}
