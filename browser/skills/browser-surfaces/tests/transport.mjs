import { writeSync } from 'node:fs';

const [scenario, port] = process.env.CDP_TEST_SCENARIO.split(':');
const target = 'A1'.repeat(16);
const endpoint = 'ws://127.0.0.1:9110/devtools/page/' + target;
const marker = 'private-fixture-' + 'value';
const audit = (event) => writeSync(2, event + '\n');

globalThis.fetch = () => {
	audit('enumeration');
	throw Error('fixture forbids HTTP discovery');
};

const nativeWebSocket = globalThis.WebSocket;
globalThis.WebSocket = class {
	constructor(address) {
		if (String(address) !== endpoint) {
			audit('wrong-target');
			throw Error('unexpected target');
		}
		audit('attached');
		if (['redirect', 'missing', 'cooperative', 'silent'].includes(scenario)) {
			return new nativeWebSocket('ws://127.0.0.1:' + port + new URL(address).pathname);
		}
		if (scenario !== 'opening-stalls') {
			setImmediate(() => this.onopen?.());
		}
	}

	send(raw) {
		const { id, method } = JSON.parse(raw);
		const allowed = ['Runtime.enable', 'Log.enable', 'Network.enable'];
		audit(allowed.includes(method) ? method : 'unexpected-command');
		setImmediate(() => {
			if (scenario === 'close') {
				return this.onclose?.({ reason: marker });
			}
			if (scenario === 'error') {
				return this.onerror?.(Error(marker));
			}
			if (scenario === 'pending') {
				return;
			}
			if (scenario === 'cancelled') {
				return process.emit('SIGINT');
			}
			if (scenario === 'denied') {
				return this.emit({ id, error: { message: marker } });
			}
			if (scenario === 'bad-ack') {
				return this.emit({ id });
			}
			this.emit({ id, result: {} });
			if (scenario === 'detached') {
				return this.emit({ method: 'Inspector.detached', params: { reason: marker } });
			}
			if (scenario === 'malformed') {
				return this.onmessage?.({ data: '[' + marker });
			}
			if (scenario === 'oversized') {
				return this.onmessage?.({ data: ' '.repeat(1000000) });
			}
			if (scenario === 'flood') {
				for (let i = 0; i < 5000; i++) this.emit({ method: marker });
			}
			if (scenario === 'sample') this.sample(method);
		});
	}

	emit(message) {
		this.onmessage?.({ data: JSON.stringify(message) });
	}

	sample(domain) {
		const document = (status) => ({ method: 'Network.responseReceived', params: {
			type: 'Document', requestId: marker, response: {
				url: marker, mimeType: marker, status, headers: { 'Content-Security-Policy': marker, Server: marker, [marker]: marker }
			}
		} });
		if (domain === 'Network.enable') {
			// The third request has no response within the observation window.
			for (const [method, type] of [['GET', 'Document'], ['POST', 'Fetch'], ['constructor', marker]]) {
				this.emit({ method: 'Network.requestWillBeSent', params: {
					type, requestId: marker, request: { method, url: marker, headers: { [marker]: marker } }
				} });
			}
			this.emit({ ...document(401), sessionId: marker });
			this.emit(document(204));
			this.emit({ method: 'Network.responseReceived', params: {
				type: marker, response: { status: 9223372036854775807, url: marker }
			} });
		} else if (domain === 'Runtime.enable') {
			for (const type of ['warning', '__proto__', 'constructor', marker]) {
				this.emit({ method: 'Runtime.consoleAPICalled', params: { type, args: [{ value: marker }] } });
			}
		} else if (domain === 'Log.enable') {
			this.emit({ method: 'Log.entryAdded', params: { entry: { level: 'error', text: marker, url: marker } } });
		}
	}

	close() {
		audit('closed');
	}
};
