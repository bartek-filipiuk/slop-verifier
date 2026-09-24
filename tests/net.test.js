import test from 'node:test'
import assert from 'node:assert/strict'
import { createHostGuard, isPrivateAddress, parseTargetUrl } from '../src/net.js'

test('private, loopback, link-local, CGNAT, ULA and mapped addresses are private', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '224.0.0.1']) {
    assert.equal(isPrivateAddress(ip), true, ip)
  }
  for (const ip of ['185.199.108.153', '8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip)
})

test('host guard: DNS answers are checked, localhost only when explicitly the target', async () => {
  const resolve = async (host) => ({ 'rebind.test': ['10.0.0.5'], 'public.test': ['185.199.108.153'], 'mixed.test': ['185.199.108.153', '127.0.0.1'] })[host] ?? []
  const guard = createHostGuard({ resolve })
  assert.equal(await guard('public.test'), true)
  assert.equal(await guard('rebind.test'), false)
  assert.equal(await guard('mixed.test'), false)
  assert.equal(await guard('localhost'), false)
  assert.equal(await guard('127.0.0.1'), false)
  assert.equal(await createHostGuard({ resolve, allowLocalhost: true })('localhost'), true)
  assert.equal(await createHostGuard({ resolve, allowPrivate: true })('rebind.test'), true)
})

test('target URL parsing refuses credentials and non-http schemes', () => {
  assert.throws(() => parseTargetUrl('https://user:pw@example.com'), /credentials/)
  assert.throws(() => parseTargetUrl('ftp://example.com'), /http/)
  assert.equal(parseTargetUrl('https://example.com/a/').pathname, '/a/')
})
