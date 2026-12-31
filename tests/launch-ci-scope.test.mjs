import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source = readFileSync(new URL('../.github/workflows/studio-checks.yml', import.meta.url), 'utf8');

function assertLaunchCoverage(workflow) {
  const lines = workflow.split('\n');
  for (const event of ['push', 'pull_request']) {
    const start = lines.indexOf('  ' + event + ':');
    assert.ok(start >= 0, event + ' event is declared');
    const section = [];
    for (let i = start + 1; i < lines.length && (lines[i] === '' || /^    /.test(lines[i])); i++) {
      section.push(lines[i]);
    }
    assert.ok(!section.some(line => /^\s*["']?paths(?:-ignore)?["']?\s*:/.test(line)),
      event + ' must not restrict changed paths');
    if (event === 'push') {
      assert.ok(section.some(line => /^    branches:\s*\[main(?:,|\])/.test(line)), 'push includes main');
    } else {
      assert.ok(!section.some(line => /^\s*["']?(?:branches(?:-ignore)?|types)["']?\s*:/.test(line)),
        'pull requests must not restrict target branches or event types');
    }
  }
}

test('studio CI covers all changed paths on main pushes and pull requests', () => assertLaunchCoverage(source));
for (const event of ['push', 'pull_request']) {
  for (const filter of ['paths', 'paths-ignore']) {
    test(`${event} rejects ${filter} filters`, () => {
      const modified = source.replace(`  ${event}:\n`, `  ${event}:\n    ${filter}: ['LAUNCH-TRUTH.md']\n`);
      assert.throws(() => assertLaunchCoverage(modified), /must not restrict changed paths/);
    });
  }
}
test('studio CI rejects missing main push coverage', () => {
  assert.throws(() => assertLaunchCoverage(source.replace('branches: [main,', 'branches: [other,')), /push includes main/);
});
test('studio CI rejects missing pull request event', () => {
  assert.throws(() => assertLaunchCoverage(source.replace('  pull_request:\n', '')), /pull_request event is declared/);
});
