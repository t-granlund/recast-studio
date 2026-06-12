import test from 'node:test';
import assert from 'node:assert/strict';

import { assertPublicHttpUrl } from '../../lib/brand.js';

test('assertPublicHttpUrl rejects non-http(s) schemes', async () => {
  for (const url of ['file:///etc/passwd', 'data:text/html,x', 'javascript:alert(1)', 'ftp://x.example']) {
    await assert.rejects(() => assertPublicHttpUrl(url), /scheme/);
  }
});

test('assertPublicHttpUrl rejects literal loopback hosts', async () => {
  for (const url of ['http://localhost/', 'http://sub.localhost/', 'http://127.0.0.1/', 'http://127.4.5.6/']) {
    await assert.rejects(() => assertPublicHttpUrl(url), /loopback|private/);
  }
});

test('assertPublicHttpUrl rejects RFC-1918 ranges', async () => {
  for (const url of ['http://10.0.0.1/', 'http://192.168.1.1/', 'http://172.16.0.1/']) {
    await assert.rejects(() => assertPublicHttpUrl(url), /private/);
  }
});

test('assertPublicHttpUrl rejects link-local and metadata addresses', async () => {
  for (const url of ['http://169.254.169.254/', 'http://[fe80::1]/']) {
    await assert.rejects(() => assertPublicHttpUrl(url), /private/);
  }
});

test('assertPublicHttpUrl rejects bracketed IPv6 loopback / ULA', async () => {
  for (const url of ['http://[::1]/', 'http://[fc00::1]/', 'http://[fd12::1]/']) {
    await assert.rejects(() => assertPublicHttpUrl(url), /private/);
  }
});

test('assertPublicHttpUrl rejects missing-host or malformed urls', async () => {
  await assert.rejects(() => assertPublicHttpUrl('not a url'), /Invalid url/);
});
