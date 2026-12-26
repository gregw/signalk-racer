// tests/racer-layline.test.js
/* global describe, test, expect */
'use strict';

const {laylines} = require('../layline');

const rad = (deg) => deg * Math.PI / 180;
const base = {twd: 0, beatAngle: rad(45), gybeAngle: rad(135), sog: 5};

describe('laylines', () => {
    test('a square beat: half way to each lay line on each tack', () => {
        const result = laylines({...base, bearing: 0, distance: 1000, cog: rad(315)});
        expect(result.leg).toBe('beat');
        expect(result.layline.distance).toBeCloseTo(707.1, 1);
        expect(result.layline.time).toBeCloseTo(141.4, 1);
        expect(result.oppositeLayline.distance).toBeCloseTo(707.1, 1);
    });

    test('port tack too, and a published angle signed by tack', () => {
        const result = laylines({...base, beatAngle: rad(-45), bearing: 0, distance: 1000, cog: rad(45)});
        expect(result.layline.distance).toBeCloseTo(707.1, 1);
        expect(result.oppositeLayline.distance).toBeCloseTo(707.1, 1);
    });

    test('nearly laying the mark on starboard: the port lay line is far, the starboard one close', () => {
        // The mark 40 degrees to port of the wind is 5 degrees short of the starboard lay line.
        const result = laylines({...base, bearing: rad(320), distance: 1000, cog: rad(315)});
        expect(result.layline.distance).toBeGreaterThan(900);
        expect(result.oppositeLayline.distance).toBeGreaterThan(0);
        expect(result.oppositeLayline.distance).toBeLessThan(150);
    });

    test('on starboard beyond the port lay line: overstood, negative', () => {
        // The mark at 060 is 15 degrees beyond the port lay line (045). Sailing on at 315,
        // the port lay line was crossed 258.8m back.
        const result = laylines({...base, bearing: rad(60), distance: 1000, cog: rad(315)});
        expect(result.leg).toBe('beat');
        expect(result.layline.distance).toBeCloseTo(-258.8, 1);
        expect(result.layline.time).toBeCloseTo(-51.8, 1);
        // Tacking onto port now passes upwind of the mark: no starboard lay line to reach.
        expect(result.oppositeLayline.distance).toBeNull();
    });

    test('on port beyond the starboard lay line: overstood, negative', () => {
        const result = laylines({...base, bearing: rad(300), distance: 1000, cog: rad(45)});
        expect(result.layline.distance).toBeCloseTo(-258.8, 1);
        expect(result.oppositeLayline.distance).toBeNull();
    });

    test('tacking onto a lay line already overstood: negative', () => {
        // On port, the mark at 060: tacking onto starboard (315) puts the boat further past
        // the port lay line, which it crossed 258.8m back along 315.
        const result = laylines({...base, bearing: rad(60), distance: 1000, cog: rad(45)});
        expect(result.oppositeLayline.distance).toBeCloseTo(-258.8, 1);
        // Sailing on at 045 parallel to the starboard lay line... never reaches it.
        expect(result.layline.distance).toBeNull();
    });

    test('a run: gybe angle lay lines', () => {
        // Wind from the south, the mark downwind to the north.
        const result = laylines({...base, twd: Math.PI, bearing: 0, distance: 1000, cog: rad(45)});
        expect(result.leg).toBe('run');
        expect(result.layline.distance).toBeCloseTo(707.1, 1);
        expect(result.oppositeLayline.distance).toBeCloseTo(707.1, 1);
    });

    test('a run: gybing now onto a lay line, or past it', () => {
        // Wind from the south, the mark 015 downwind, on starboard gybe (heading 315).
        const near = laylines({...base, twd: Math.PI, bearing: rad(15), distance: 1000, cog: rad(315)});
        expect(near.leg).toBe('run');
        // Gybing onto port (045) reaches the starboard gybe lay line ahead.
        expect(near.oppositeLayline.distance).toBeGreaterThan(0);
        // The mark at 060 is beyond the port gybe lay line (045): overstood.
        const past = laylines({...base, twd: Math.PI, bearing: rad(60), distance: 1000, cog: rad(315)});
        expect(past.layline.distance).toBeCloseTo(-258.8, 1);
    });

    test('heading away from the lay line is null', () => {
        const result = laylines({...base, bearing: 0, distance: 1000, cog: rad(135)});
        expect(result.layline.distance).toBeNull();
        expect(result.layline.time).toBeNull();
    });

    test('none without the wind', () => {
        expect(laylines({...base, twd: null, bearing: 0, distance: 1000, cog: 0})).toBeNull();
    });

    test('no time when stopped', () => {
        const result = laylines({...base, sog: 0, bearing: 0, distance: 1000, cog: rad(315)});
        expect(result.layline.distance).toBeCloseTo(707.1, 1);
        expect(result.layline.time).toBeNull();
    });
});

// A mile dead to windward on starboard, at 42 degrees and 6 knots through the water, over the
// ground in the current given. The expected figures are the two tacks' velocities over the
// ground, solved for the time on each that makes good the mark.
describe('laylines in a current', () => {
    const KN = 0.514444;
    const vector = (heading, speed) => ({x: speed * Math.sin(heading), y: speed * Math.cos(heading)});
    const boat = ({set, drift, bearing = 0, heading = -42, stw = 6, ...rest}) => {
        const water = vector(rad(heading), stw * KN), flow = vector(rad(set), drift * KN);
        const over = {x: water.x + flow.x, y: water.y + flow.y};
        return {
            twd: 0, beatAngle: rad(42), gybeAngle: rad(150), bearing: rad(bearing), distance: 1852,
            cog: Math.atan2(over.x, over.y), sog: Math.hypot(over.x, over.y),
            current: {set: rad(set), drift: drift * KN}, ...rest,
        };
    };

    test.each([
        ['east', 90, 1396, 504, 1046, 303],
        ['west', 270, 1046, 303, 1396, 504],
        ['south, against the boat', 180, 1419, 520, 1419, 520],
        ['north, with the boat', 0, 1149, 330, 1149, 330],
    ])('flowing %s', (name, set, distance, time, oppositeDistance, oppositeTime) => {
        const result = laylines(boat({set, drift: 1, speedAt: () => 6 * KN}));
        expect(Math.abs(result.layline.distance - distance)).toBeLessThan(1);
        expect(Math.abs(result.layline.time - time)).toBeLessThan(1);
        expect(Math.abs(result.oppositeLayline.distance - oppositeDistance)).toBeLessThan(1);
        expect(Math.abs(result.oppositeLayline.time - oppositeTime)).toBeLessThan(1);
    });

    test('without a target speed, the boat is taken to keep its speed through the water', () => {
        const result = laylines(boat({set: 90, drift: 1}));
        expect(Math.abs(result.layline.distance - 1396)).toBeLessThan(1);
        expect(Math.abs(result.oppositeLayline.time - 303)).toBeLessThan(1);
    });

    test('the course over the ground on each tack', () => {
        const {courses} = laylines(boat({set: 90, drift: 1, speedAt: () => 6 * KN}));
        expect(courses.port * 180 / Math.PI).toBeCloseTo(48.4, 1);
        expect(courses.starboard * 180 / Math.PI).toBeCloseTo(325.94, 1);
    });

    test('the current decides which marks can be laid', () => {
        const west = {set: 270, drift: 1, speedAt: () => 6 * KN}, east = {...west, set: 90};
        const still = {...west, drift: 0};
        // 45 degrees off the wind is laid in still water, but not when set up to windward of it.
        expect(laylines(boat({...still, bearing: -45})).state).toBe('laying');
        expect(laylines(boat({...west, bearing: -45})).state).toBe('beat');
        // 38 degrees off is not, but is when set down on to it.
        expect(laylines(boat({...still, bearing: -38})).state).toBe('beat');
        expect(laylines(boat({...east, bearing: -38})).state).toBe('laying');
    });

    test('the tack is the one sailed through the water, not the one the COG looks to be on', () => {
        // Running on starboard at 3 knots, set across the wind's axis by 2.5 knots of current.
        const result = laylines(boat({set: 90, drift: 2.5, heading: 210, stw: 3, bearing: 120, speedAt: () => 3 * KN}));
        expect(result.tack).toBe('starboard');
    });

    const none = {distance: null, time: null};

    test('no lay lines when the current sets the boat back faster than it can beat', () => {
        const result = laylines(boat({set: 180, drift: 6, speedAt: () => 6 * KN}));
        expect(result).toMatchObject({state: 'unreachable', courses: {starboard: null, port: null},
            layline: none, oppositeLayline: none});
    });

    test('a mark abeam can be laid in a current too strong to beat against, by a boat fast enough reaching', () => {
        // Close hauled, 6 knots at 42 degrees makes 4.5 to windward against 5; 10 at 55 makes 5.7.
        const reacher = (reaching) => laylines(boat({set: 180, drift: 5, heading: -55, stw: 10, bearing: -85,
            speedAt: (twa) => (twa > rad(50) ? reaching : 6) * KN}));
        expect(reacher(10)).toMatchObject({state: 'laying', courses: {starboard: null, port: null}});
        expect(reacher(6).state).toBe('unreachable');
    });

    test('a mark up a cross current faster than the boat can not be reached', () => {
        const slow = {set: 90, drift: 2, stw: 1.5, heading: -80, bearing: -80};
        expect(laylines(boat({...slow, speedAt: () => 1.5 * KN}))).toMatchObject({state: 'unreachable',
            courses: {starboard: null, port: null}, layline: none, oppositeLayline: none});
        // Unless it is faster reaching than it is close hauled.
        expect(laylines(boat({...slow, speedAt: (twa) => (twa > rad(60) ? 3 : 1.5) * KN})).state).toBe('laying');
    });

    test('the other tack is timed the same with no current as with a trace of one', () => {
        const time = (drift) => laylines(boat({set: 90, drift, stw: 3, speedAt: () => 6 * KN})).oppositeLayline.time;
        expect(time(0)).toBeCloseTo(time(0.001), 0);
    });

    test('becalmed in a current, the tack is the heading\'s, not the drift\'s', () => {
        // Drifting west, which looks like starboard, with the wind on the port side.
        const adrift = {set: 270, drift: 0.5, stw: 0, bearing: 60, speedAt: () => 6 * KN};
        expect(laylines(boat({...adrift, headingTrue: rad(50)}))).toMatchObject({tack: 'port', state: 'laying'});
        // Without a heading there is no telling which tack it is on.
        expect(laylines(boat(adrift))).toMatchObject({tack: null, state: null, layline: none, oppositeLayline: none});
        expect(laylines(boat({...adrift, bearing: 0})).state).toBe('beat');
    });

    test('nothing is said of a boat with no speed to go by in a current', () => {
        expect(laylines(boat({set: 270, drift: 0.5, stw: 0, headingTrue: 0}))).toMatchObject({state: null,
            courses: {starboard: null, port: null}, layline: none, oppositeLayline: none});
    });
});

describe('leeway', () => {
    // Close hauled at 42 degrees and sliding 5: 47 degrees off is what is made good.
    const sliding = {...base, beatAngle: rad(42), bearing: 0, distance: 1852, cog: rad(-47), leeway: rad(5)};

    test('opens both lay lines by itself', () => {
        const {courses, layline, oppositeLayline} = laylines(sliding);
        expect(courses.port * 180 / Math.PI).toBeCloseTo(47, 6);
        expect(courses.starboard * 180 / Math.PI).toBeCloseTo(313, 6);
        // Half way up the beat on each: 926 m to windward at 47 degrees.
        expect(layline.distance).toBeCloseTo(926 / Math.cos(rad(47)), 3);
        expect(oppositeLayline.distance).toBeCloseTo(926 / Math.cos(rad(47)), 3);
    });

    test('decides whether the mark can be laid', () => {
        const at = (leeway) => laylines({...sliding, bearing: rad(-45), leeway}).state;
        expect(at(0)).toBe('laying');
        expect(at(rad(5))).toBe('beat');
    });

    test('takes no part in which angle the polar is asked for', () => {
        const asked = [];
        laylines({...sliding, speedAt: (twa) => { asked.push(twa); return 3; }});
        expect(Math.min(...asked)).toBeCloseTo(rad(42), 9);
    });

    test('running, it does not carry the lay lines past dead downwind', () => {
        const run = laylines({...base, gybeAngle: rad(178), bearing: Math.PI, distance: 1000, cog: Math.PI, leeway: rad(5)});
        expect(run.courses.port).toBeCloseTo(Math.PI, 9);
        expect(run.state).toBe('laying');
    });
});

describe('whether the mark can be laid', () => {
    const at = (bearing, cog) => laylines({...base, bearing: rad(bearing), distance: 1000, cog: rad(cog)}).state;

    test('inside the lay lines it has to be tacked or gybed for', () => {
        expect(at(0, 315)).toBe('beat');
        expect(at(180, 225)).toBe('run');
        expect(at(215, 225)).toBe('run');
    });

    test('a reach is laid on the tack with the mark on it', () => {
        expect(at(300, 300)).toBe('laying');
        expect(at(60, 60)).toBe('laying');
        expect(at(250, 250)).toBe('laying');
    });

    test('on the other tack, tack or gybe to lay it', () => {
        expect(at(60, 315)).toBe('tackToLay');
        expect(at(110, 225)).toBe('gybeToLay');
    });

    test('running dead downwind, every mark downwind is laid', () => {
        const run = (bearing, cog) => laylines({...base, gybeAngle: Math.PI, bearing: rad(bearing),
            distance: 1000, cog: rad(cog)}).state;
        expect(run(160, 160)).toBe('laying');
        expect(run(180, 180)).toBe('laying');
        expect(run(180, 175)).toBe('laying');
        expect(run(160, 200)).toBe('gybeToLay');
    });

});

describe('the time to the mark', () => {
    const time = (options) => laylines({...base, bearing: 0, distance: 1000, cog: rad(315), ...options}).timeToMark;

    test('by the lay line, over both tacks', () => {
        expect(time({})).toBeCloseTo(2 * 707.1 / 5, 1);
        // Sailing free of the beat angle takes a longer second leg.
        expect(time({cog: rad(300)})).toBeGreaterThan(300);
        expect(time({bearing: Math.PI, cog: rad(225)})).toBeCloseTo(2 * 707.1 / 5, 1);
    });

    test('at each tack\'s own speed in a current', () => {
        // 504 s on starboard and 303 s on port: see the lay lines flowing east, above.
        const kn = 0.514444, x = -6 * Math.sin(rad(42)) + 1, y = 6 * Math.cos(rad(42));
        expect(Math.abs(time({distance: 1852, beatAngle: rad(42), cog: Math.atan2(x, y), sog: Math.hypot(x, y) * kn,
            current: {set: rad(90), drift: kn}, speedAt: () => 6 * kn}) - 807)).toBeLessThan(2);
    });

    test('while the course does not lead to the lay line, as in a tack, at the angles it should', () => {
        expect(time({cog: rad(135)})).toBeCloseTo(2 * 707.1 / 5, 1);
    });

    test('straight to it when laying it, at the speed closing on it', () => {
        expect(time({bearing: rad(60), cog: rad(60)})).toBeCloseTo(200, 6);
        expect(time({bearing: rad(60), cog: rad(120)})).toBeCloseTo(400, 6);
        expect(time({bearing: rad(60), cog: rad(170)})).toBeNull();
    });

    test('straight to it after tacking, when that lays it, at the target speed for the angle', () => {
        expect(time({bearing: rad(60)})).toBeCloseTo(200, 1);
        expect(time({bearing: rad(60), speedAt: (twa) => (twa > rad(55) ? 8 : 5)})).toBeCloseTo(125, 1);
    });

    test('none when it can not be reached, or at rest', () => {
        expect(time({sog: 1, current: {set: Math.PI, drift: 6}, speedAt: () => 5})).toBeNull();
        expect(time({sog: 0})).toBeNull();
        expect(time({sog: 0, bearing: rad(60)})).toBeNull();
    });
});
