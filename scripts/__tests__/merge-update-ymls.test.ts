import { describe, it, expect } from 'vitest';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { parse } from 'yaml';

describe('merge-update-ymls', () => {
  it('should merge two yml files with different archs', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-yml-'));
    const yml1 = path.join(tmpDir, 'latest-mac-arm64.yml');
    const yml2 = path.join(tmpDir, 'latest-mac-x64.yml');
    const out = path.join(tmpDir, 'merged.yml');

    fs.writeFileSync(yml1, `version: 1.0.0
files:
  - url: app-arm64.zip
    sha512: abc
    size: 100
path: app-arm64.zip
sha512: abc
releaseDate: '2025-01-01T00:00:00.000Z'
`);
    fs.writeFileSync(yml2, `version: 1.0.0
files:
  - url: app-x64.zip
    sha512: def
    size: 200
path: app-x64.zip
sha512: def
releaseDate: '2025-01-02T00:00:00.000Z'
`);

    execSync(`node ${path.join(__dirname, '../merge-update-ymls.js')} --prefer-arch arm64 ${out} ${yml1} ${yml2}`);

    const merged = parse(fs.readFileSync(out, 'utf8'));
    expect(merged.files).toHaveLength(2);
    expect(merged.files[0].url).toBe('app-arm64.zip');
    expect(merged.files[1].url).toBe('app-x64.zip');
    expect(merged.path).toBe('app-arm64.zip');
    expect(merged.releaseDate).toBe('2025-01-02T00:00:00.000Z');

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
