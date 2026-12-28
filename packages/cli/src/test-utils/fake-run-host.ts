import { EventEmitter } from "node:events";

import type { VerifiedRunHost } from "../online/syncer.js";
import type { CliVerifiedRunState } from "../online/verified-run.js";

export interface FakeRunHost extends VerifiedRunHost {
	/** What the daemon's runtime emits after every action. */
	emitState(): void;
}

export function createFakeRunHost(initial: CliVerifiedRunState, getTick: () => number): FakeRunHost {
	const emitter = new EventEmitter();
	let verification = initial;
	return {
		getSnapshot: () => ({ tick: getTick() }),
		getVerificationState: () => verification,
		setVerificationState: (next) => {
			verification = next;
		},
		on: (event, listener) => emitter.on(event, listener),
		off: (event, listener) => emitter.off(event, listener),
		emitState: () => emitter.emit("state"),
	};
}
