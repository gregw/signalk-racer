// damping.js: steadying the wind, the boat's course and the current for the lay lines.
'use strict';

// The time constant of the current, seconds: it changes slowly, and is mostly worked out from
// the difference between two noisy speeds.
const CURRENT_SECONDS = 30;
// A course this far from the damped one is a turn, not noise, radians...
const TURN = 30 * Math.PI / 180;
// ...unless the boat is slower than this over the ground, m/s, when the COG wanders.
const TURN_SPEED = 0.5;
// How long the course is followed as it is once a turn is noticed, to see it out, ms.
const TURN_MS = 5000;
// Heading within this of straight up or down wind, radians, the side the wind is on is left as
// it was: yawing across the wind is not a tack or a gybe.
const SIDE_MARGIN = 8 * Math.PI / 180;

const vector = (direction, size) => ({x: size * Math.sin(direction), y: size * Math.cos(direction)});
const direction = (v) => (Math.atan2(v.x, v.y) + 2 * Math.PI) % (2 * Math.PI);
const signed = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * An exponential average of a vector over time, however often it is sampled. Vectors, so that
 * directions average properly across north.
 */
function createDamper() {
    let value = null, at = null;
    return {
        get value() { return value; },
        reset() { value = null; },
        /** A null sample is passed on at once, and the next one starts afresh. */
        update(sample, seconds, now) {
            // A clock that is set back counts as no time passed, once.
            const elapsed = value ? Math.max(0, now - at) / 1000 : 0;
            at = now;
            if (!sample || !value || !(seconds > 0)) {
                value = sample;
            } else {
                const k = 1 - Math.exp(-elapsed / seconds);
                value = {x: value.x + k * (sample.x - value.x), y: value.y + k * (sample.y - value.y)};
            }
            return value;
        },
    };
}

/**
 * The lay lines' inputs, damped: the true wind direction, the boat's velocity over the ground
 * (COG and SOG together), the current, and the leeway, which follows the wind and is damped as
 * it is.
 *
 * The boat's velocity is followed undamped while it turns or changes tack, and damped afresh
 * from there, rather than averaging the courses before and after into one it never sailed.
 */
function createLayDamping() {
    const wind = createDamper(), boat = createDamper(), current = createDamper(), slide = createDamper();
    let side = null, turnedAt = null;
    return {
        /**
         * @param {{cog: ?number, sog: ?number, headingTrue: ?number, twd: ?number,
         *   current: ?{set: number, drift: number}, leeway: ?number}} input Radians true and m/s.
         * @param {{wind: number, boat: number}} seconds The time constants, 0 for none.
         * @param {number} now Milliseconds.
         * @returns {{cog: ?number, sog: ?number, twd: ?number,
         *   current: ?{set: number, drift: number}, leeway: ?number}} The leeway unsigned.
         */
        update({cog, sog, headingTrue, twd, current: flow, leeway}, seconds, now) {
            const known = Number.isFinite;
            const w = wind.update(known(twd) ? vector(twd, 1) : null, seconds.wind, now);

            const heading = w && known(headingTrue) ? signed(direction(w) - headingTrue) : null;
            const newSide = heading === null || Math.abs(Math.sin(heading)) < Math.sin(SIDE_MARGIN) ? null
                : heading >= 0 ? 'starboard' : 'port';
            const tacked = side !== null && newSide !== null && newSide !== side;
            side = newSide ?? side;
            const turned = boat.value && known(cog) && sog >= TURN_SPEED
                && Math.abs(signed(cog - direction(boat.value))) > TURN;
            if (tacked || turned)
                turnedAt = now;
            // Neither once it is over, nor after the clock is set back.
            if (turnedAt !== null && (now - turnedAt > TURN_MS || now < turnedAt))
                turnedAt = null;
            if (turnedAt !== null)
                boat.reset();
            const b = boat.update(known(cog) && known(sog) ? vector(cog, sog) : null, seconds.boat, now);

            const c = current.update(flow ? vector(flow.set, flow.drift) : null, CURRENT_SECONDS, now);
            const l = slide.update(known(leeway) ? vector(Math.abs(leeway), 1) : null, seconds.wind, now);
            return {
                // At a standstill there is no direction left in the vector.
                cog: b ? (Math.hypot(b.x, b.y) > 1e-6 ? direction(b) : cog) : null,
                sog: b ? Math.hypot(b.x, b.y) : null,
                twd: w ? direction(w) : null,
                current: c ? {set: direction(c), drift: Math.hypot(c.x, c.y)} : null,
                leeway: l ? Math.abs(signed(direction(l))) : null,
            };
        },
    };
}

module.exports = {createLayDamping};
