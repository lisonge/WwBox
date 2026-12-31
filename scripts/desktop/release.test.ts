import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import { mirrorConfig, publishRelease, releaseConfig, triggerMirrorSync } from './release.ts'

test('setup releases require stable tags', () => {
  const config = releaseConfig('native', { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v0.2.0' })
  assert.equal(config.version, '0.2.0')
  assert.equal(config.packageName, 'wwbox-setup')
  for (const tag of ['main', 'v0.2.0-beta', 'v0.2', 'ui-v0.2.0'])
    assert.throws(() => releaseConfig('native', { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: tag }))
  assert.throws(() =>
    releaseConfig('native', { GITHUB_REF_TYPE: 'branch', GITHUB_REF_NAME: 'v0.2.0' }),
  )
})

test('manual UI releases use a fixed prefix and reuse the prepared millisecond version', () => {
  const now = 1796993445000
  const config = releaseConfig('frontend', { GITHUB_EVENT_NAME: 'workflow_dispatch' }, now)
  assert.equal(config.version, '0.1.1796993445000')
  assert.equal(config.tag, '')
  assert.equal(config.packageName, 'wwbox-ui')
  assert.equal(
    releaseConfig(
      'frontend',
      { GITHUB_EVENT_NAME: 'workflow_dispatch', UI_VERSION: config.version },
      now + 1000,
    ).version,
    config.version,
  )
  assert.throws(() =>
    releaseConfig('frontend', { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'ui-v0.1.1' }),
  )
})

test('both packages publish to npm and only desktop creates a GitHub Release', () => {
  for (const [kind, tag] of [
    ['native', 'v1.2.3'],
    ['frontend', 'ui-v1.2.3'],
  ]) {
    const config = releaseConfig(
      kind,
      kind === 'native'
        ? { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: tag }
        : { GITHUB_EVENT_NAME: 'workflow_dispatch' },
    )
    const calls: [string, string[]][] = []
    publishRelease(config, (command, args) => {
      calls.push([command, args])
      return true
    })
    assert.deepEqual(calls[0], [
      'pnpm',
      [
        'publish',
        join(config.directory, 'package'),
        '--access',
        'public',
        '--registry',
        'https://registry.npmjs.org',
        '--provenance',
        '--no-git-checks',
      ],
    ])
    assert.equal(calls.length, kind === 'native' ? 2 : 1)
    if (kind === 'native')
      assert.deepEqual(calls[1], [
        'gh',
        [
          'release',
          'create',
          tag,
          join(config.directory, config.asset),
          '--verify-tag',
          '--latest',
          '--notes-file',
          join(config.directory, 'release-notes.md'),
        ],
      ])
  }
})
test('publication errors stop subsequent operations', () => {
  const config = releaseConfig('native', { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v1.2.3' })
  for (const failedStep of [0, 1]) {
    let step = 0
    assert.throws(() => publishRelease(config, () => step++ !== failedStep), /publish failed/)
    assert.equal(step, failedStep + 1)
  }
})

test('standalone mirror sync requires the exact published version and package kind', () => {
  assert.deepEqual(mirrorConfig('native', '1.2.3'), {
    packageName: 'wwbox-setup',
    version: '1.2.3',
  })
  assert.deepEqual(mirrorConfig('frontend', '0.1.1796993445000'), {
    packageName: 'wwbox-ui',
    version: '0.1.1796993445000',
  })
  for (const version of [undefined, '', 'latest', 'v1.2.3'])
    assert.throws(() => mirrorConfig('frontend', version))
  assert.throws(() => mirrorConfig('other', '1.2.3'))
})

test('mirror sync waits for the published version and queues one task for the right package', async () => {
  const setup = mirrorConfig('native', '1.2.3')
  const ui = mirrorConfig('frontend', '0.1.1796993445000')
  for (const config of [setup, ui]) {
    const calls: Request[] = []
    let waits = 0
    await triggerMirrorSync(
      config,
      async (url, options) => {
        calls.push(new Request(url, options))
        if (calls.length === 1) return new Response(null, { status: 404 })
        if (calls.length === 2) return new Response(null)
        return Response.json({ ok: true, id: 'test-task', state: 'waiting' }, { status: 201 })
      },
      async () => {
        waits++
      },
    )
    assert.equal(waits, 1)
    assert.deepEqual(
      calls.map((call) => call.method),
      ['HEAD', 'HEAD', 'PUT'],
    )
    for (const lookup of calls.slice(0, 2))
      assert.equal(
        lookup.url.split('?')[0],
        `https://registry.npmjs.org/${config.packageName}/${config.version}`,
      )
    const sync = calls[2]!
    assert.equal(sync.url, `https://registry.npmmirror.com/-/package/${config.packageName}/syncs`)
    assert.equal(sync.headers.get('content-type'), 'application/json')
    assert.deepEqual(await sync.json(), {})
  }
})

test('mirror step reports HTTP failures and rejected sync tasks', async () => {
  const config = releaseConfig('native', { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v1.2.3' })
  for (const response of [new Response(null, { status: 503 }), Response.json({ ok: false })]) {
    await assert.rejects(
      triggerMirrorSync(config, async (_, options) =>
        options?.method === 'HEAD' ? new Response(null) : response,
      ),
      /npmmirror/,
    )
  }
})
