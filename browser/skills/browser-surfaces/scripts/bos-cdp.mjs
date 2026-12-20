#!/usr/bin/env node
import { writeSync } from 'node:fs';

const domains = { net: ['Network.enable'], headers: ['Network.enable'], console: ['Runtime.enable', 'Log.enable'] };

function aggregate(command) {
	if (command === 'console') {
		return { entries: 0, levels: { debug: 0, info: 0, warning: 0, error: 0, other: 0 } };
	}
	if (command === 'headers') {
		return { documentObserved: false };
	}
	return {
		requests: 0,
		methods: { GET: 0, POST: 0, PUT: 0, PATCH: 0, DELETE: 0, HEAD: 0, OPTIONS: 0, other: 0 },
		resources: { Document: 0, Stylesheet: 0, Script: 0, Image: 0, XHR: 0, Fetch: 0, other: 0 },
		responses: 0,
		statusClasses: { '1xx': 0, '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, other: 0 }
	};
}

function countKnown(counts, value) {
	const key = typeof value === 'string' && Object.hasOwn(counts, value) ? value : 'other';
	counts[key]++;
}

function consoleLevel(value) {
	if (value === 'debug' || value === 'verbose') {
		return 'debug';
	}
	if (value === 'info' || value === 'log') {
		return 'info';
	}
	if (value === 'warning' || value === 'warn') {
		return 'warning';
	}
	return value === 'error' ? 'error' : 'other';
}

function observe(command, summary, { method, params }) {
	if (command === 'console') {
		if (method !== 'Log.entryAdded' && method !== 'Runtime.consoleAPICalled') {
			return;
		}
		const level = method === 'Log.entryAdded' ? params.entry.level : params.type;
		summary.levels[consoleLevel(level)]++;
		summary.entries++;
	} else if (command === 'net' && method === 'Network.requestWillBeSent') {
		summary.requests++;
		countKnown(summary.methods, params.request.method);
		countKnown(summary.resources, params.type);
	} else if (method === 'Network.responseReceived') {
		const { type, response } = params;
		if (command === 'net') {
			const status = response.status;
			const valid = Number.isInteger(status) && status >= 100 && status <= 599;
			summary.statusClasses[valid ? Math.floor(status / 100) + 'xx' : 'other']++;
			summary.responses++;
		} else if (type === 'Document') {
			const headers = response.headers;
			if (!headers || typeof headers !== 'object' || Array.isArray(headers)) {
				throw Error();
			}
			const presence = { contentSecurityPolicy: false, server: false, xFrameOptions: false };
			for (const name of Object.keys(headers)) {
				switch (name.toLowerCase()) {
					case 'content-security-policy': presence.contentSecurityPolicy = true; break;
					case 'server': presence.server = true; break;
					case 'x-frame-options': presence.xFrameOptions = true; break;
				}
			}
			summary.documentObserved = true;
			summary.presence = presence;
		}
	}
}

async function diagnose(command, target, duration) {
	const socket = new WebSocket('ws://127.0.0.1:9110/devtools/page/' + target);
	const methods = domains[command];
	const summary = aggregate(command);
	let timer, cancel;
	try {
		await new Promise((resolve, reject) => {
			cancel = () => reject(Error());
			process.once('SIGINT', cancel);
			process.once('SIGTERM', cancel);
			timer = setTimeout(cancel, 2000);
			let frames = 0;
			socket.onerror = socket.onclose = cancel;
			socket.onopen = () => {
				try {
					methods.forEach((method, index) => socket.send(JSON.stringify({ id: index + 1, method })));
				} catch { cancel(); }
			};
			const pending = new Set(methods.map((_, index) => index + 1));
			socket.onmessage = ({ data }) => {
				try {
					if (++frames > 2048 || typeof data !== 'string' || data.length > 131072) {
						throw Error();
					}
					const message = JSON.parse(data);
					if (message.sessionId !== undefined) {
						return;
					}
					if (Object.hasOwn(message, 'id')) {
						if (!pending.delete(message.id) || Object.hasOwn(message, 'error') ||
							!message.result || typeof message.result !== 'object' || Array.isArray(message.result)) {
							throw Error();
						}
						if (pending.size === 0) {
							clearTimeout(timer);
							timer = setTimeout(resolve, duration);
						}
					} else {
						if (message.method === 'Inspector.detached' || message.method === 'Inspector.targetCrashed') {
							throw Error();
						}
						observe(command, summary, message);
					}
				} catch { cancel(); }
			};
		});
		return summary;
	} finally {
		clearTimeout(timer);
		process.off('SIGINT', cancel);
		process.off('SIGTERM', cancel);
		socket.onmessage = socket.onopen = socket.onclose = socket.onerror = null;
		socket.close();
	}
}

const [command, target, duration = '3000', ...extra] = process.argv.slice(2);
let result, code;
if (!Object.hasOwn(domains, command) || !/^[a-f0-9]{32}$/i.test(target ?? '') ||
		!/^[1-9]\d{0,4}$/.test(duration) || Number(duration) > 10000 || extra.length) {
	result = { error: 'usage: bos-cdp.mjs <net|console|headers> <exact-target-id> [1-10000 ms]' };
	code = 2;
} else {
	try {
		result = await diagnose(command, target, Number(duration));
		code = 0;
	} catch {
		result = { error: 'diagnostic unavailable' };
		code = 1;
	}
}
writeSync(1, JSON.stringify(result) + '\n');
process.exitCode = code;
// Allow the close handshake to finish; a silent peer must not keep this CLI alive.
setTimeout(() => process.exit(code), 500).unref();
