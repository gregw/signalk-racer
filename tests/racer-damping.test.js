// tests/racer-damping.test.js
/* global describe, test, expect */
'use strict';

const {createLayDamping} = require('../damping');

const rad = (deg) => deg * Math.PI / 180;
const deg = (r) => (r * 180 / Math.PI + 360) % 360;
const NORTH = {cog: rad(318), sog: 3, headingTrue: rad(318), twd: 0, current: null};
const seconds = {wind: 10, boat: 5};

// Feeds a sample every `step` seconds for `time` seconds, and returns the last output.
function run(damping, sample, time, {step = 1, from = 0, by = seconds} = {}) {
    let out = null;
    for (let t = step; t <= time + 1e-9; t += step)
        out = damping.update(sample, by, (from + t) * 1000);
    return out;
}

describe('lay line damping', () => {
    test('the first sample is taken as it is', () => {
        const out = createLayDamping().update({...NORTH, current: {set: 1, drift: 0.5}}, seconds, 0);
        expect(deg(out.cog)).toBeCloseTo(318, 6);
        expect(out.sog).toBeCloseTo(3, 6);
        expect(out.twd).toBeCloseTo(0, 6);
        expect(out.current.set).toBeCloseTo(1, 6);
        expect(out.current.drift).toBeCloseTo(0.5, 6);
    });

    test.each([0.2, 1, 2])('a step is 63% followed after the time constant, sampled every %s s', (step) => {
        const damping = createLayDamping();
        damping.update(NORTH, seconds, 0);
        // Small enough for the direction to follow as the vector does.
        expect(deg(run(damping, {...NORTH, twd: rad(4)}, 10, {step}).twd)).toBeCloseTo(4 * 0.632, 1);
        const boat = createLayDamping();
        boat.update(NORTH, seconds, 0);
        expect(run(boat, {...NORTH, sog: 4}, 5, {step: step === 2 ? 1 : step}).sog).toBeCloseTo(3.632, 2);
    });

    test('the wind is averaged across north', () => {
        const damping = createLayDamping();
        let out;
        for (let t = 0; t < 200; t++)
            out = damping.update({...NORTH, twd: rad(t % 2 ? 350 : 10)}, seconds, t * 1000);
        expect(Math.abs(Math.atan2(Math.sin(out.twd), Math.cos(out.twd)))).toBeLessThan(rad(1));
    });

    test('0 is off', () => {
        const damping = createLayDamping();
        damping.update(NORTH, {wind: 0, boat: 0}, 0);
        const out = damping.update({...NORTH, cog: rad(310), sog: 5, twd: rad(8)}, {wind: 0, boat: 0}, 1000);
        expect(deg(out.cog)).toBeCloseTo(310, 6);
        expect(out.sog).toBeCloseTo(5, 6);
        expect(deg(out.twd)).toBeCloseTo(8, 6);
    });

    test('a tack is followed at once, not averaged with the one before', () => {
        const damping = createLayDamping();
        run(damping, NORTH, 60);
        const out = damping.update({...NORTH, cog: rad(42), headingTrue: rad(42)}, seconds, 61000);
        expect(deg(out.cog)).toBeCloseTo(42, 6);
    });

    test.each([5, 8, 12])('a tack taking %s s is followed to its end', (taking) => {
        const damping = createLayDamping();
        run(damping, NORTH, 60);
        let out;
        for (let t = 1; t <= taking + 1; t++) {
            const course = rad(318 + 84 * Math.min(1, t / taking));
            out = damping.update({...NORTH, cog: course, headingTrue: course}, seconds, (60 + t) * 1000);
        }
        expect(Math.abs(deg(out.cog) - 42)).toBeLessThan(5);
    });

    test('and damped again once it is over', () => {
        const damping = createLayDamping();
        const port = {...NORTH, cog: rad(42), headingTrue: rad(42)};
        run(damping, NORTH, 60);
        run(damping, port, 20, {from: 60});
        expect(damping.update({...port, sog: 4}, seconds, 81000).sog).toBeLessThan(3.3);
    });

    test('so is a gybe through a small angle, told by the heading crossing the wind', () => {
        const damping = createLayDamping();
        run(damping, {...NORTH, cog: rad(190), headingTrue: rad(190)}, 60);
        const out = damping.update({...NORTH, cog: rad(170), headingTrue: rad(170)}, seconds, 61000);
        expect(deg(out.cog)).toBeCloseTo(170, 6);
    });

    test.each([['dead downwind', 180], ['head to wind', 0]])('yawing %s is not taken for a tack', (_, axis) => {
        const damping = createLayDamping();
        const off = (d) => ({...NORTH, cog: rad(axis + d), headingTrue: rad(axis + d)});
        run(damping, off(3), 60);
        let out;
        for (let t = 61; t <= 90; t++)
            out = damping.update(off(t % 2 ? -5 : 5), seconds, t * 1000);
        // Damped, not following each sample 5 degrees either side.
        expect(Math.abs(Math.sin(out.cog - rad(axis)))).toBeLessThan(Math.sin(rad(2)));
    });

    test('a COG wandering at rest is not taken for a turn', () => {
        const damping = createLayDamping();
        run(damping, {...NORTH, sog: 0.2, headingTrue: null}, 60);
        const out = damping.update({...NORTH, cog: rad(60), sog: 0.2, headingTrue: null}, seconds, 61000);
        expect(out.sog).toBeLessThan(0.2);
        expect(deg(out.cog)).toBeGreaterThan(318);
    });

    test('the current is damped slowly', () => {
        const damping = createLayDamping();
        damping.update({...NORTH, current: {set: 0, drift: 1}}, seconds, 0);
        const out = run(damping, {...NORTH, current: {set: 0, drift: 2}}, 30);
        expect(out.current.drift).toBeCloseTo(1.632, 2);
    });

    test('the leeway is damped as the wind is, whichever side it is to', () => {
        const damping = createLayDamping();
        damping.update({...NORTH, leeway: rad(2)}, seconds, 0);
        expect(deg(run(damping, {...NORTH, leeway: rad(-4)}, 10).leeway)).toBeCloseTo(2 + 2 * 0.632, 2);
        expect(damping.update({...NORTH, leeway: null}, seconds, 11000).leeway).toBeNull();
    });

    test('a value that is lost is lost at once, and starts afresh when it is back', () => {
        const damping = createLayDamping();
        run(damping, {...NORTH, current: {set: 0, drift: 1}}, 60);
        expect(damping.update({cog: null, sog: 3, headingTrue: null, twd: null, current: null}, seconds, 61000))
            .toMatchObject({cog: null, sog: null, twd: null, current: null});
        const out = damping.update({...NORTH, twd: rad(20), current: {set: 0, drift: 2}}, seconds, 62000);
        expect(deg(out.twd)).toBeCloseTo(20, 6);
        expect(out.current.drift).toBeCloseTo(2, 6);
    });

    test('a clock set back does not freeze it', () => {
        const damping = createLayDamping();
        damping.update(NORTH, seconds, 1e9);
        damping.update(NORTH, seconds, 0);
        expect(run(damping, {...NORTH, sog: 4}, 60).sog).toBeCloseTo(4, 2);
    });
});
