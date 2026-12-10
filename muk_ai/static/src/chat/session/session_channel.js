import { useEffect } from '@odoo/owl';

import { useService } from '@web/core/utils/hooks';

import { makeRefCount } from '@muk_ai/chat/session/refcount';

const followers = makeRefCount();

const RUN_CHECK_MS = 10000;

/**
 * Name the bus channel a session publishes its transcript on.
 * @param {number} sessionId the session to listen to
 * @returns {string} the channel name the websocket resolves to the record
 */
export function sessionChannel(sessionId) {
    return `muk_ai.session_${sessionId}`;
}

/**
 * Follow a session's transcript for as long as the component shows it.
 *
 * The server grants the channel only to somebody who may read the chat, so a
 * component asks for whichever session it displays and lets the subscription
 * lapse once nothing shows it any more.
 * @param {function(): (number|null)} getSessionId reads the displayed session
 */
export function useSessionChannel(getSessionId) {
    const bus = useService('bus_service');
    let held = null;
    const drop = () => {
        if (held && followers.release(held)) {
            bus.deleteChannel(sessionChannel(held));
        }
        held = null;
    };
    useEffect(
        (sessionId) => {
            if (!sessionId) {
                return;
            }
            held = sessionId;
            if (followers.acquire(sessionId)) {
                bus.addChannel(sessionChannel(sessionId));
            }
            return drop;
        },
        () => [getSessionId()],
    );
}

/**
 * Refresh a running session if the bus missed updates.
 *
 * While the component waits on a run, a full snapshot is fetched every few
 * seconds so persisted events and state can catch up with the bus.
 * @param {function(): (number|null)} getSessionId reads the displayed session
 * @param {function(): boolean} isRunning whether the component waits on a run
 * @param {function(object, number): void} onSnapshot applies the refreshed snapshot
 * @param {function(Error): void} onError reports a failed refresh
 */
export function useRunWatch(getSessionId, isRunning, onSnapshot, onError) {
    const orm = useService('orm');
    useEffect(
        (sessionId, running) => {
            if (!sessionId || !running) {
                return;
            }
            let inFlight = false;
            let reportedError = false;
            let cancelled = false;
            const timer = setInterval(async () => {
                if (
                    cancelled ||
                    inFlight ||
                    getSessionId() !== sessionId ||
                    !isRunning()
                ) {
                    return;
                }
                inFlight = true;
                let snapshot;
                try {
                    snapshot = await orm.call('muk_ai.session', 'get_snapshot', [
                        sessionId,
                    ]);
                    reportedError = false;
                } catch (error) {
                    if (
                        !cancelled &&
                        !reportedError &&
                        getSessionId() === sessionId &&
                        isRunning()
                    ) {
                        reportedError = true;
                        onError(error);
                    }
                    return;
                } finally {
                    inFlight = false;
                }
                if (
                    !cancelled &&
                    getSessionId() === sessionId &&
                    isRunning()
                ) {
                    onSnapshot(snapshot, sessionId);
                }
            }, RUN_CHECK_MS);
            return () => {
                cancelled = true;
                clearInterval(timer);
            };
        },
        () => [getSessionId(), isRunning()],
    );
}
