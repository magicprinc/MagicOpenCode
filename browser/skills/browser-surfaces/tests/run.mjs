#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = 'A1'.repeat(16);
const marker = 'private-fixture-value';
const scenarios = [
	['sample', 0],
	['denied', 1],
	['detached', 1],
	['malformed', 1],
	['flood', 1],
	['bad-ack', 1]
];
const modes = ['net', 'headers', 'console'];
let passed = 0;

function sampleValid(mode, data) {
	if (mode === 'net') {
		return data.requests === 3 && data.responses === 2 && data.methods.other === 1;
	}
	if (mode === 'headers') {
		return data.documentObserved === true &&
			data.presence.contentSecurityPolicy === true &&
			data.presence.server === true &&
			data.presence.xFrameOptions === false;
	}
	return data.entries === 5 && data.labels === undefined &&
		data.levels.warning === 1 && data.levels.error === 1 && data.levels.other === 3;
}

for (const [scenario, expectedCode] of scenarios) {
	for (const mode of modes) {
		const result = spawnSync(
			process.execPath,
			['--import', './tests/transport.mjs', 'scripts/bos-cdp.mjs', mode, target, '5'],
			{
				cwd: root,
				env: { ...process.env, CDP_TEST_SCENARIO: scenario + ':0' },
				encoding: 'utf8',
				timeout: 15000
			}
		);
		let data, ok = false;
		try {
			data = JSON.parse(result.stdout);
			const clean = !result.stdout.includes(marker) && !result.stderr.includes(marker);
			const sample = scenario === 'sample';
			ok = clean && !result.error && result.status === expectedCode &&
				(sample
					? sampleValid(mode, data)
					: data.error === 'diagnostic unavailable' && Object.keys(data).length === 1);
		} catch {
			ok = false;
		}
		if (!ok) {
			console.error(`${scenario}/${mode} failed: exit=${result.status} stdout=${result.stdout} stderr=${result.stderr}`);
		} else {
			passed++;
		}
	}
}

const total = scenarios.length * modes.length;
console.log(`browser-surfaces CDP scenarios: ${passed}/${total} passed`);
if (passed !== total) {
	process.exitCode = 1;
}
