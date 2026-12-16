import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { BrowserAuth } from '../src/browser-auth.ts'
import { LocalUserStore } from '../src/local-auth.ts'
import { HostConnectionService } from '../src/rpc-host.ts'
import { RecordCredentials } from './browser-credentials.ts'

it('keeps the authenticated local username in its cookie and browser Peer', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-local-identity-'))
  try {
    const users = await LocalUserStore.open(join(directory, 'users.json'), 'admin', 'secret')
    await users.createUser('alice', 'secret', 'user')
    const auth = await BrowserAuth.create({}, new RecordCredentials() as never, 30)
    auth.initLocalUsers(users)
    const mint = Reflect.get(auth, 'mintSession') as (
      authority: string,
      secure: boolean,
      username: string,
      role: 'admin' | 'user',
    ) => { cookie: string }
    const session = mint.call(auth, 'localhost:3080', false, 'alice', 'user')
    const request = { headers: { host: 'localhost:3080', cookie: session.cookie } }
    expect(auth.currentLocalUser(request, false)).toEqual({
      name: 'alice', role: 0, providerId: 'dsh-local',
    })
    const ctx = new Context()
    try {
      const connection = new HostConnectionService(ctx, ['localhost:3080'], auth)
      const admitted = connection.admit(request)
      expect('peer' in admitted && admitted.peer.principal).toEqual({ kind: 'owner', username: 'alice' })
    } finally {
      await ctx.fiber.dispose()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('migrates the default admin account to sysadm while preserving its credentials', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-local-account-migration-'))
  try {
    const file = join(directory, 'users.json')
    await LocalUserStore.open(file, 'admin', 'secret')
    const migrated = await LocalUserStore.open(file, 'sysadm', 'secret')
    expect(migrated.administratorName()).toBe('sysadm')
    expect(migrated.has('admin')).toBe(false)
    expect(migrated.verify('sysadm', 'secret')).toEqual({ role: 'admin' })
    const auth = await BrowserAuth.create({}, new RecordCredentials() as never, 30)
    auth.initLocalUsers(migrated)
    const mint = Reflect.get(auth, 'mintSession') as (
      authority: string,
      secure: boolean,
      username: string,
      role: 'admin' | 'user',
    ) => { cookie: string }
    const oldCookie = mint.call(auth, 'localhost:3080', false, 'admin', 'admin')
    expect(auth.currentLocalUser({ headers: { host: 'localhost:3080', cookie: oldCookie.cookie } }, false)).toBeNull()
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
