import { describe, it, expect } from 'vitest';
import { execSync } from 'child_process';
import path from 'path';

// We mock/test the generation logic. Since it uses git, we'll verify it runs without crashing.
describe('generate-release-notes', () => {
  it('should output a string header', () => {
    // This runs the script in the parent directory
    const output = execSync(`node ${path.join(__dirname, '../generate-release-notes.js')}`).toString();
    expect(output).toContain('## Changes');
  });
});
