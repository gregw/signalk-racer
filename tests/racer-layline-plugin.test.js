// tests/racer-layline-plugin.test.js
/* global describe, test, expect, jest */
'use strict';

// The plugin publishing the distance and time to the lay lines into the point being sailed to.

const MARK = {latitude: -33.84, longitude: 151.25};
// 1000m due south of the mark.
const BOAT = {latitude: -33.84 - 1000 / 111195, longitude: 151.25};

const settle = () => new Promise(resolve => setTimeout(resolve, 5));

function startPlugin({nextPoint = MARK, beatAngle = 45, paths = {}, polar = null,
                         options = {laylineWindDamping: 0, laylineBoatDamping: 0}} = {}) {
    const rad = (deg) => deg * Math.PI / 180;
    const selfPaths = {
        'navigation.position': {value: BOAT},
        'navigation.courseOverGroundTrue': {value: rad(315)},
        'navigation.speedOverGround': {value: 5},
        'environment.wind.directionTrue': {value: 0},
        'performance.beatAngle': {value: rad(beatAngle)},
        'performance.gybeAngle': {value: rad(135)},
        ...paths,
    };
    const published = {};
    const subscriptions = {};
    const course = {nextPoint};
    const app = {
        selfId: 'test',
        debug: () => {},
        error: () => {},
        setPluginStatus: () => {},
        getSelfPath: (path) => selfPaths[path],
        getCourse: () => {
            return Promise.resolve({activeRoute: null, nextPoint: course.nextPoint ? {position: course.nextPoint} : null});
        },
        registerPutHandler: () => {},
        subscriptionmanager: {
            subscribe: (subscription, unsubscribes, onError, onDelta) => {
                for (const s of subscription.subscribe)
                    subscriptions[s.path] = onDelta;
            },
        },
        onPropertyValues: (name, callback) => {
            callback([undefined, {setter: 'signalk-polar-management', value: polar ?? undefined}]);
            return () => {};
        },
        resourcesApi: {listResources: () => Promise.resolve({})},
        handleMessage: (id, delta) => {
            for (const u of delta.updates)
                for (const v of (u.values || [])) {
                    published[v.path] = v.value;
                    selfPaths[v.path] = {value: v.value};
                }
        },
    };
    const plugin = require('../index')(app);
    let handler;
    plugin.signalKApiRoutes({get: (path, h) => { if (path === '/signalk-racer/laylines') handler = h; }});
    // What the LAYS page gets.
    const served = () => {
        let body;
        handler({}, {json: (b) => { body = b; }});
        return body;
    };
    plugin.start({startLinePort: 'startPin', startLineStb: 'startBoat', timer: 300, ...options});
    const moved = async () => {
        await settle();
        subscriptions['navigation.position']({updates: [{values: [{path: 'navigation.position', value: BOAT}]}]});
        await settle();
    };
    return {plugin, published, served, moved, selfPaths, subscriptions, course};
}

describe('racer lay lines', () => {
    test('a square beat to the next point is published on the spec paths', async () => {
        const {plugin, published, moved} = startPlugin();
        // The first position fetches the course; the next one uses it.
        await moved();
        await moved();
        expect(published['navigation.racing.layline.distance']).toBeCloseTo(707, -1);
        expect(published['navigation.racing.layline.time']).toBeCloseTo(141, -1);
        expect(published['navigation.racing.oppositeLayline.distance']).toBeCloseTo(707, -1);
        expect(published['navigation.racing.oppositeLayline.time']).toBeCloseTo(141, -1);
        plugin.stop();
    });

    test('nothing is published without a point to sail to', async () => {
        const {plugin, published, moved} = startPlugin({nextPoint: null});
        await moved();
        await moved();
        expect(published['navigation.racing.layline.distance']).toBeUndefined();
        plugin.stop();
    });

    test('the lay lines allow for the current, at the polar\'s target speed', async () => {
        // 5 m/s at any angle, with the performance factor halving it.
        const service = {
            apiVersion: 1, available: true,
            activePolar: () => ({describe: () => ({available: true, id: 'p', performanceFactor: 0.5})}),
            polar: () => ({speedAt: () => ({value: 5})}),
        };
        const {plugin, served, moved} = startPlugin({polar: service, paths: {
            'environment.wind.speedTrue': {value: 6},
            'environment.current': {value: {setTrue: Math.PI / 2, drift: 1}},
        }});
        await moved();
        await moved();
        // On port: 2.5 m/s to the north east, and 1 m/s east.
        const side = 2.5 * Math.SQRT1_2;
        expect(served().courses.port).toBeCloseTo(Math.atan2(side + 1, side), 6);
        expect(served().courses.starboard)
            .toBeCloseTo(2 * Math.PI + Math.atan2(1 - side, side), 6);
        plugin.stop();
    });

    test('whether the mark can be laid is served', async () => {
        const {plugin, served, moved, selfPaths} = startPlugin();
        await moved();
        await moved();
        expect(served().state).toBe('beat');
        // The wind veers, and the mark is a reach away on port, on the other tack.
        selfPaths['environment.wind.directionTrue'] = {value: 300 * Math.PI / 180};
        selfPaths['navigation.courseOverGroundTrue'] = {value: 255 * Math.PI / 180};
        await moved();
        expect(served().state).toBe('tackToLay');
        selfPaths['navigation.courseOverGroundTrue'] = {value: 0};
        await moved();
        expect(served().state).toBe('laying');
        plugin.stop();
    });

    test('there are no lay lines to serve when they can\'t be worked out', async () => {
        const {plugin, published, served, moved, selfPaths} = startPlugin();
        await moved();
        await moved();
        selfPaths['environment.wind.directionTrue'] = {value: null};
        await moved();
        expect(served()).toBeNull();
        expect(published['navigation.racing.layline.distance']).toBeNull();
        plugin.stop();
    });

    test('they are measured from the bow', async () => {
        // The bow is 10m nearer the lay line ahead than the position is.
        const heading = {'navigation.headingTrue': {value: 315 * Math.PI / 180}};
        const measured = async (paths) => {
            const {plugin, published, moved} = startPlugin({paths});
            await moved();
            await moved();
            plugin.stop();
            return published['navigation.racing.layline.distance'];
        };
        const fromPosition = await measured(heading);
        const fromBow = await measured({...heading, 'design.length': {value: {overall: 20}}});
        expect(fromPosition - fromBow).toBeCloseTo(10, 0);
    });

    // The port lay line's course over the ground, degrees, which only a current moves off 45.
    const portCourse = async (paths, options, tack = 'port') => {
        const {plugin, served, moved} = startPlugin({paths, ...(options && {options: {laylineWindDamping: 0, laylineBoatDamping: 0, ...options}})});
        await moved();
        await moved();
        const course = served().courses[tack];
        plugin.stop();
        return course * 180 / Math.PI;
    };

    test('a current with a magnetic set counts, whichever way it is published', async () => {
        const variation = {'navigation.magneticVariation': {value: 0.2}};
        const east = await portCourse({'environment.current': {value: {setTrue: Math.PI / 2, drift: 1}}});
        expect(east).toBeGreaterThan(46);
        expect(await portCourse({...variation,
            'environment.current': {value: {setMagnetic: Math.PI / 2 - 0.2, drift: 1}}})).toBeCloseTo(east, 6);
    });

    test('the current is left out when it is switched off', async () => {
        const current = {'environment.current': {value: {setTrue: Math.PI / 2, drift: 1}}};
        expect(await portCourse(current, {laylineCurrent: true})).toBeGreaterThan(46);
        expect(await portCourse(current, {laylineCurrent: false})).toBeCloseTo(45, 6);
    });

    test('a current that has stopped being updated is left out', async () => {
        const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
        const value = {setTrue: Math.PI / 2, drift: 1};
        expect(await portCourse({'environment.current': {value, timestamp: ago(2)}})).toBeGreaterThan(46);
        expect(await portCourse({'environment.current': {value, timestamp: ago(30)}})).toBeCloseTo(45, 6);
        // On separate paths, either going quiet does it.
        const separate = (setAgo) => ({
            'environment.current.setTrue': {value: Math.PI / 2, timestamp: ago(setAgo)},
            'environment.current.drift': {value: 1, timestamp: ago(0)},
        });
        expect(await portCourse(separate(2))).toBeGreaterThan(46);
        expect(await portCourse(separate(30))).toBeCloseTo(45, 6);
    });

    test('an old current object does not hide live separate paths', async () => {
        const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
        expect(await portCourse({
            'environment.current': {value: {setTrue: 3 * Math.PI / 2, drift: 1}, timestamp: ago(30)},
            'environment.current.setTrue': {value: Math.PI / 2, timestamp: ago(0)},
            'environment.current.drift': {value: 1, timestamp: ago(0)},
        })).toBeGreaterThan(46);
    });

    test('the page is served the figures published, and only the time to the mark is a new path', async () => {
        const {plugin, published, served, moved} = startPlugin();
        expect(served()).toBeNull();
        await moved();
        await moved();
        const path = (name) => published[`navigation.racing.${name}`];
        expect(served()).toMatchObject({
            point: MARK,
            layline: {distance: path('layline.distance'), time: path('layline.time')},
            oppositeLayline: {distance: path('oppositeLayline.distance'), time: path('oppositeLayline.time')},
            timeToMark: path('timeToMark'),
        });
        expect(Object.keys(published).filter(p => /\.lay|arrival/i.test(p)).sort())
            .toEqual(['navigation.racing.layline.distance', 'navigation.racing.layline.time']);
        plugin.stop();
        expect(served()).toBeNull();
    });

    test('the wind and the boat are damped, by default and as set', async () => {
        const later = async (options) => {
            const clock = jest.spyOn(Date, 'now');
            try {
                const start = Date.parse('2026-01-01T00:00:00Z');
                clock.mockReturnValue(start);
                const {plugin, published, served, moved, selfPaths} = startPlugin({options});
                await moved();
                await moved();
                selfPaths['environment.wind.directionTrue'] = {value: 0.1};
                selfPaths['navigation.speedOverGround'] = {value: 6};
                clock.mockReturnValue(start + 5000);
                await moved();
                const {port} = served().courses;
                plugin.stop();
                return {twd: port - Math.PI / 4,
                    sog: published['navigation.racing.layline.distance'] / published['navigation.racing.layline.time']};
            } finally {
                clock.mockRestore();
            }
        };
        const byDefault = await later({});
        expect(byDefault.twd).toBeCloseTo(0.1 * (1 - Math.exp(-5 / 10)), 3);
        expect(byDefault.sog).toBeCloseTo(5 + (1 - Math.exp(-5 / 5)), 2);
        const set = await later({laylineWindDamping: 20, laylineBoatDamping: 0});
        expect(set.twd).toBeCloseTo(0.1 * (1 - Math.exp(-5 / 20)), 3);
        expect(set.sog).toBeCloseTo(6, 6);
    });

    test('the time to the mark, and when that is', async () => {
        const {plugin, published, served, moved, selfPaths} = startPlugin();
        await moved();
        await moved();
        expect(Math.abs(published['navigation.racing.timeToMark'] - 283)).toBeLessThan(2);
        const {arrival} = served();
        expect(arrival).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
        expect(Math.abs(Date.parse(arrival) - Date.now() - 1000 * published['navigation.racing.timeToMark'])).toBeLessThan(1000);
        selfPaths['environment.wind.directionTrue'] = {value: null};
        await moved();
        expect(published['navigation.racing.timeToMark']).toBeNull();
        plugin.stop();
    });

    describe('when the course moves on', () => {
        const NEXT = {latitude: -33.86, longitude: 151.26};
        // As the server's Course API sends it, and as it does for the older paths.
        const paths = ['navigation.course.nextPoint', 'navigation.courseGreatCircle.nextPoint.position'];

        test.each(paths)('the lay lines follow at once, not waiting to look or for a position: %s', async (path) => {
            const {plugin, served, moved, subscriptions, course} = startPlugin();
            await moved();
            await moved();
            expect(served().point).toEqual(MARK);
            course.nextPoint = NEXT;
            subscriptions[path]({updates: [{values: [{path, value: null}]}]});
            await settle();
            expect(served().point).toEqual(NEXT);
            course.nextPoint = null;
            subscriptions[path]({updates: [{values: [{path, value: null}]}]});
            await settle();
            expect(served()).toBeNull();
            plugin.stop();
        });

        test('without word of it, they follow within a few seconds', async () => {
            const {plugin, served, moved, course} = startPlugin();
            await moved();
            await moved();
            course.nextPoint = NEXT;
            const now = Date.now();
            const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 5001);
            try {
                await moved();
                expect(served().point).toEqual(NEXT);
            } finally {
                clock.mockRestore();
            }
            plugin.stop();
        });
    });

    describe('leeway', () => {
        const rad = (deg) => deg * Math.PI / 180;
        const published = {laylinePublishedLeeway: true};

        test('is left out unless it is asked for', async () => {
            expect(await portCourse({'navigation.leewayAngle': {value: rad(4)}})).toBeCloseTo(45, 6);
        });

        test('as published, on either path, whichever its sign', async () => {
            expect(await portCourse({'navigation.leewayAngle': {value: rad(-4)}}, published)).toBeCloseTo(49, 6);
            expect(await portCourse({'performance.leeway': {value: rad(3)}}, published)).toBeCloseTo(48, 6);
        });

        test('not derived-data\'s leewayAngle, which is the COG off the heading, current and all', async () => {
            const angle = {'navigation.leewayAngle': {value: rad(8), $source: 'derived-data'}};
            expect(await portCourse(angle, published)).toBeCloseTo(45, 6);
            expect(await portCourse({...angle, 'performance.leeway': {value: rad(3), $source: 'derived-data'}}, published))
                .toBeCloseTo(48, 6);
        });

        test('is taken out of derived-data\'s current, which has it in it', async () => {
            // Starboard tack, heading 315 at 5 m/s through the water, sliding 4 to port, in 1 m/s of
            // current to the east. Derived-data gives what is left of the ground speed as current.
            const stw = 5, slip = stw * Math.tan(rad(4));
            const east = 1 + slip * Math.sin(rad(225)), north = slip * Math.cos(rad(225));
            const sailing = {
                'navigation.headingTrue': {value: rad(315)}, 'navigation.speedThroughWater': {value: stw},
                'performance.leeway': {value: rad(4), $source: 'derived-data'},
            };
            const current = (set, drift, $source) => ({
                'environment.current': {},
                'environment.current.setTrue': {value: set, $source}, 'environment.current.drift': {value: drift, $source},
            });
            const real = {...sailing, ...current(rad(90), 1, 'log')};
            const derived = {...sailing, ...current(Math.atan2(east, north), Math.hypot(east, north), 'derived-data')};
            for (const options of [published, {laylineLeeway: 4}])
                for (const tack of ['port', 'starboard'])
                    expect(await portCourse(derived, options, tack)).toBeCloseTo(await portCourse(real, options, tack), 6);
        });

        test('no more than is believable', async () => {
            expect(await portCourse({'navigation.leewayAngle': {value: rad(60)}}, published)).toBeCloseTo(65, 6);
        });

        test('as set, on a beat, and when none is published or it has stopped', async () => {
            const set = {laylineLeeway: 5};
            expect(await portCourse({}, set)).toBeCloseTo(50, 6);
            expect(await portCourse({}, {...set, ...published})).toBeCloseTo(50, 6);
            const old = new Date(Date.now() - 30 * 60000).toISOString();
            expect(await portCourse({'navigation.leewayAngle': {value: rad(4), timestamp: old}}, {...set, ...published}))
                .toBeCloseTo(50, 6);
        });

        test('as set is not for a run', async () => {
            // The mark is dead downwind: port gybe is sailed at 135 off, to the south west.
            expect(await portCourse({'environment.wind.directionTrue': {value: Math.PI}}, {laylineLeeway: 5}))
                .toBeCloseTo(315, 6);
        });
    });
});
