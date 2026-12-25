// tests/racer-layline-view.test.js
/* global describe, test, expect, jest */
'use strict';

// The LAYS page: the lay lines drawn, and the figures under them.

global.window = global;
require('../public/racer-draw.js');
require('../public/layline-view.js');

const rad = (deg) => deg * Math.PI / 180;
const MARK = {latitude: -33.84, longitude: 151.25};
// 1000m due south of the mark, so the drawing is north up.
const BOAT = {latitude: -33.84 - 1000 / 111195, longitude: 151.25};

const nav = (more) => ({
    mark: MARK, position: BOAT, twd: 0, cog: rad(315), sog: 5, beatAngle: rad(45), gybeAngle: rad(135),
    layline: {distance: 707, time: 141}, oppositeLayline: {distance: 700, time: 140},
    layState: 'beat', layCourse: {starboard: rad(315), port: rad(45)}, layPoint: MARK, track: [], ...more,
});

// The headings the lay lines are drawn to arrive at the mark on, degrees, by tack.
function drawnCourses(state) {
    const svg = {innerHTML: '', setAttribute: () => {}, getBoundingClientRect: () => ({width: 450, height: 600})};
    RacerLaylineView.create(svg).render(state);
    const courses = {};
    const lines = /<title>(Starboard|Port) tack lay line[^<]*<\/title><line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"/g;
    for (const [, tack, x1, y1, x2, y2] of svg.innerHTML.matchAll(lines))
        courses[tack] = (Math.atan2(x1 - x2, y2 - y1) * 180 / Math.PI + 360) % 360;
    return courses;
}

describe('the lay lines drawn', () => {
    test('run along the courses over the ground the plugin publishes', () => {
        const courses = drawnCourses(nav({layCourse: {starboard: rad(326), port: rad(48)}}));
        expect(courses.Starboard).toBeCloseTo(326, 0);
        expect(courses.Port).toBeCloseTo(48, 0);
    });

    test('are at the tack angle without them', () => {
        const courses = drawnCourses(nav({layState: null, layPoint: null, layCourse: {starboard: null, port: null}}));
        expect(courses.Starboard).toBeCloseTo(315, 0);
        expect(courses.Port).toBeCloseTo(45, 0);
    });
});

describe('when the course has moved on, until the plugin follows', () => {
    const behind = (more) => nav({layPoint: {latitude: -33.9, longitude: 151.3}, layState: 'laying',
        layCourse: {starboard: rad(326), port: rad(48)}, ...more});

    test('the old mark\'s lay lines are not drawn on the new one', () => {
        const courses = drawnCourses(behind());
        expect(courses.Starboard).toBeCloseTo(315, 0);
        expect(courses.Port).toBeCloseTo(45, 0);
    });

    test('nor are its figures shown', () => {
        const {first, second} = RacerLaylineView.readout(behind());
        expect(first).toMatchObject({label: 'Lay Line', distance: null, time: null});
        expect(second).toMatchObject({label: 'Other Lay', distance: null, time: null});
    });
});

describe('a mark the current is too strong for', () => {
    const swept = nav({layState: 'unreachable', layCourse: {starboard: null, port: null},
        layline: {distance: null, time: null}, oppositeLayline: {distance: null, time: null}});

    test('has no lay lines drawn', () => {
        expect(drawnCourses(swept)).toEqual({});
    });

    test('and says so', () => {
        const {first, second} = RacerLaylineView.readout(swept);
        expect(first).toMatchObject({label: 'Can\'t Lay', time: null});
        expect(Math.round(first.distance / 10)).toBe(100);
        expect(second.distance).toBeNull();
    });
});

describe('when the plugin has no lay lines for the mark', () => {
    test('none are drawn at the headings in their place', () => {
        expect(drawnCourses(nav({layState: null, layCourse: {starboard: null, port: null}}))).toEqual({});
    });
});

describe('the current', () => {
    const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
    const toScreen = () => ({x: 0, y: -1});
    const drawn = (state) => RacerDraw.setArrow(0, 0, state.current, toScreen) !== '';
    const object = {setTrue: 1, drift: 0.5};

    test('is not drawn once it has stopped being updated', () => {
        const state = {};
        RacerDraw.takeCurrent(state, 'environment.current', object, ago(2));
        expect(drawn(state)).toBe(true);
        jest.useFakeTimers({now: Date.now() + 9 * 60000});
        expect(drawn(state)).toBe(false);
        jest.useRealTimers();
    });

    test('nor when only one of its separate paths is still updated', () => {
        const state = {};
        RacerDraw.takeCurrent(state, 'environment.current.setTrue', 1, ago(30));
        RacerDraw.takeCurrent(state, 'environment.current.drift', 0.5, ago(0));
        expect(drawn(state)).toBe(false);
    });

    test('from the REST tree, an old object does not hide live separate paths', () => {
        const state = {};
        RacerDraw.currentFromTree(state, {current: {value: object, timestamp: ago(30),
            setTrue: {value: 2, timestamp: ago(0)}, drift: {value: 1, timestamp: ago(0)}}});
        expect(state.current).toMatchObject({set: 2, drift: 1});
        expect(drawn(state)).toBe(true);
    });

    test('an old value arriving late does not replace a newer one', () => {
        const state = {};
        RacerDraw.takeCurrent(state, 'environment.current.setTrue', 2, ago(0));
        RacerDraw.takeCurrent(state, 'environment.current.drift', 1, ago(0));
        RacerDraw.takeCurrent(state, 'environment.current', object, ago(30));
        expect(state.current).toMatchObject({set: 2, drift: 1});
    });

    test('with a magnetic set is turned to true once the variation is known', () => {
        const state = {};
        expect(RacerDraw.takeCurrent(state, 'environment.current', {setMagnetic: 1, drift: 0.5})).toBe(true);
        expect(state.current).toBeNull();
        expect(RacerDraw.takeCurrent(state, 'navigation.magneticVariation', 0.2)).toBe(true);
        expect(state.current.set).toBeCloseTo(1.2, 9);
        expect(RacerDraw.CURRENT_PATHS).toEqual(expect.arrayContaining(
            ['navigation.magneticVariation', 'environment.current.setMagnetic']));
    });

    test('on separate paths, and from the REST tree', () => {
        const state = {};
        RacerDraw.currentFromTree(state, {current: {setMagnetic: {value: 1}, drift: {value: 0.5}}}, 0.2);
        expect(state.current.set).toBeCloseTo(1.2, 9);
        expect(state.current.drift).toBe(0.5);
    });
});

describe('the figures', () => {
    const none = {distance: null, time: null};

    test('the lay lines while the mark has to be tacked for', () => {
        const {first, second} = RacerLaylineView.readout(nav());
        expect(first).toMatchObject({label: 'Lay Line', distance: 707, time: 141});
        expect(second).toMatchObject({label: 'Other Lay', distance: 700, time: 140});
    });

    test('straight to the mark when laying it, and by how much it is overstood', () => {
        const {first, second} = RacerLaylineView.readout(nav({
            layState: 'laying', timeToMark: 400, layline: none, oppositeLayline: {distance: -575, time: -192},
        }));
        expect(first.label).toBe('Laying');
        expect(Math.round(first.distance / 10)).toBe(100);
        expect(first.time).toBe(400);
        expect(second).toMatchObject({label: 'Overstood', distance: 575, time: 192});
    });

    test.each([['tackToLay', 'Tack to Lay'], ['gybeToLay', 'Gybe to Lay']])('on the wrong tack: %s', (layState, label) => {
        const {first, second} = RacerLaylineView.readout(nav({
            layState, timeToMark: 200, layline: {distance: -259, time: -52}, oppositeLayline: none,
        }));
        expect(first).toMatchObject({label, time: 200});
        expect(Math.round(first.distance / 10)).toBe(100);
        expect(second).toMatchObject({label: 'Overstood', distance: 259, time: 52});
    });

    test('straight to the mark from the bow, as the lay lines are', () => {
        const from = (boatLength) => RacerLaylineView.readout(nav({
            layState: 'laying', cog: 0, headingTrue: 0, boatLength})).first.distance;
        expect(from(null) - from(20)).toBeCloseTo(10, 1);
    });

    test('the time to the waypoint and of arrival, but not the last one\'s', () => {
        const due = {timeToMark: 283, arrival: '2026-01-01T12:04:43.000Z'};
        expect(RacerLaylineView.readout(nav(due)).mark).toEqual({time: 283, arrival: due.arrival});
        expect(RacerLaylineView.readout(nav({...due, layPoint: {latitude: 0, longitude: 0}})).mark)
            .toEqual({time: null, arrival: null});
    });
});
