/** Durable platform ownership for native diagnosis Sessions; no credentials are stored. */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { SessionId } from '@deepseek-ai/dsh-session/types'

/** Single-Host writer for the platform's native Session ownership file. */
export class NativeSessionOwnership {
  private pending: Promise<void> = Promise.resolve()
  private constructor(
    private readonly path: string,
    private owners: Map<SessionId, number>,
  ) { }

  /** Load and validate ownership before native diagnosis can be admitted.
   * @param path - deployment-owned JSON file, written by one gateway instance only.
   * @returns validated ownership; only a missing file starts empty.
   */
  static async open(path: string): Promise<NativeSessionOwnership> {
    const text = await readFile(path, 'utf8').catch(function handleFailure(error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return undefined
      }
      throw error
    })
    const owners = new Map<SessionId, number>()
    if (text === undefined) {
      return new NativeSessionOwnership(path, owners)
    }
    const data: unknown = JSON.parse(text)
    if (typeof data !== 'object' || data === null || !('version' in data) || data.version !== 1
      || !('sessions' in data) || !Array.isArray(data.sessions)) {
      throw new Error('Invalid native session ownership')
    }
    for (const entry of data.sessions as unknown[]) {
      if (typeof entry !== 'object' || entry === null || !('id' in entry)
        || typeof entry.id !== 'string'
        || entry.id.trim() === ''
        || !('uid' in entry)
        || typeof entry.uid !== 'number'
        || !Number.isSafeInteger(entry.uid)
        || entry.uid <= 0
        || owners.has(SessionId(entry.id))) {
        throw new Error('Invalid native session ownership')
      }
      owners.set(SessionId(entry.id), entry.uid)
    }
    return new NativeSessionOwnership(path, owners)
  }

  /** @param id - native diagnosis identity. @returns its platform subject, if recorded. */
  owner(id: SessionId): number | undefined {
    return this.owners.get(id)
  }

  /** @param id - native diagnosis identity. @param uid - verified platform subject. @returns whether that subject owns it. */
  owns(id: SessionId, uid: number): boolean {
    return this.owners.get(id) === uid
  }

  /** @param uid - verified platform subject. @returns only identities owned by that subject. */
  sessions(uid: number): SessionId[] {
    return [...this.owners].filter(([, owner]) => owner === uid).map(([id]) => id)
  }

  /** Persist ownership before exposing it to authorization readers; existing ownership never transfers.
   * @param id - newly allocated native diagnosis identity.
   * @param uid - verified platform subject.
   * @returns after atomic file replacement and in-memory publication.
   */
  claim(id: SessionId, uid: number): Promise<void> {
    const result = this.pending.then(
      async () => {
        const existing = this.owners.get(id)
        if (existing === uid) {
          return
        }
        if (existing !== undefined) {
          throw new Error('Native diagnosis belongs to another platform user')
        }
        const next = new Map(this.owners).set(id, uid)
        await mkdir(dirname(this.path), { recursive: true })
        const temporary = `${this.path}.${randomUUID()}.tmp`
        await writeFile(
          temporary,
          JSON.stringify(
            {
              version: 1,
              sessions: [...next].map(
                ([id, uid]) => ({ id, uid }),
              ),
            },
          ),
          { flag: 'wx', mode: 0o600 },
        )
        try {
          await rename(temporary, this.path)
        } catch (error) {
          await unlink(temporary)
          throw error
        }
        this.owners = next
      },
    )
    this.pending = result.catch(() => undefined)
    return result
  }
}
