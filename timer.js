// timer.js: following a start timer run by another plugin in place of racer's own, such as a
// Garmin race timer through signalk-garmin-race-timer-plugin, or signalk-racing-calculator's.
'use strict';

// How long another timer may fall silent, in auto mode, before racer's own takes over again.
const EXTERNAL_TIMEOUT_MS = 5000;

/**
 * Whether a delta's source is racer itself, as the server labels what racer publishes.
 *
 * @param {?string} source The update's $source, or its source label.
 */
function isOwnSource(source) {
    return typeof source === 'string' && (source === 'signalk-racer' || source.startsWith('signalk-racer.'));
}

/**
 * Racer's timer state from another timer's published values.
 *
 * With `navigation.racing.status` (as the Garmin plugin publishes it), or
 * `navigation.racing.raceStatus` (as signalk-racing-calculator does):
 * - `countdown` or `pre-start`: running, to its start time, or when none is published (as
 *   signalk-racing-calculator publishes none), to the time to start from now;
 * - `setup`: stopped, with no start time;
 * - `countdownPaused`: stopped, with the time it was stopped at; its start time, which keeps
 *   moving while paused, is not one;
 * - `racing` or `raceFinished`: the gun has gone: running, with no time left, its start time
 *   published or from a time to start gone negative, as signalk-racing-calculator's goes.
 *
 * Without a status, a start time to come is a countdown, one gone is the gun, and none is a
 * stopped timer.
 *
 * @param {{startTime: ?string, timeToStart: ?number, status: ?string}} external
 * @param {number} [now] Milliseconds since the epoch.
 * @returns {{timerRunning: boolean, timeToStart: ?number, startTime: ?string}} The time to
 *   start in whole seconds, rounded up as a countdown shows it.
 */
function externalTimerState({startTime = null, timeToStart = null, status = null}, now = Date.now()) {
    const at = typeof startTime === 'string' ? Date.parse(startTime) : NaN;
    const hasStart = Number.isFinite(at);
    const whole = (seconds) => Number.isFinite(seconds) ? Math.max(0, Math.ceil(seconds - 1e-6)) : null;
    const untilStart = hasStart ? whole((at - now) / 1000) : null;
    // The start time published, or else the one the time to start (negative once past) gives.
    const start = hasStart ? startTime
        : Number.isFinite(timeToStart) ? new Date(now + timeToStart * 1000).toISOString() : null;

    switch (status) {
        case 'countdown':
        case 'pre-start':
            return {timerRunning: true, timeToStart: whole(timeToStart) ?? untilStart, startTime: start};
        case 'setup':
            return {timerRunning: false, timeToStart: whole(timeToStart), startTime: null};
        case 'countdownPaused':
            return {timerRunning: false, timeToStart: whole(timeToStart) ?? untilStart, startTime: null};
        case 'racing':
        case 'raceFinished':
            return {timerRunning: true, timeToStart: 0, startTime: start};
        default:
            if (hasStart)
                return {timerRunning: true, timeToStart: untilStart, startTime};
            return {timerRunning: false, timeToStart: whole(timeToStart), startTime: null};
    }
}

module.exports = {EXTERNAL_TIMEOUT_MS, externalTimerState, isOwnSource};
