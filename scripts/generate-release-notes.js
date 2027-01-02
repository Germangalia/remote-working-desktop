import { execSync } from 'child_process';

// Get commits since the last release tag (or default to recent)
try {
  const lastTag = execSync('git describe --tags --abbrev=0 2>/dev/null || echo ""').toString().trim();
  const range = lastTag ? `${lastTag}..HEAD` : 'HEAD~10..HEAD';
  const log = execSync(`git log ${range} --pretty=format:"- %s" --no-merges`).toString();
  
  const notes = `## Changes since ${lastTag || 'last release'}
${log}
`;
  console.log(notes);
} catch (e) {
  console.log('## Changes\n- Automated release update.');
}
