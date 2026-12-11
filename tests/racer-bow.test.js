'use strict';

// The hull as a triangle about navigation.position, taken to be the CCRP: the bow half
// the length forward, the stern corners half the length aft and half the beam either
// side. Pinging an end puts it at the bow; the distance to the line is measured from
// whichever of the three is nearest the line, and published with its legs as
// navigation.racing.startApproach.

const geolib = require('geolib');

const POSITION = {latitude: -33.85, longitude: 151.25};

const settle = () => new Promise(resolve => setImmediate(resolve));

function startPlugin(selfPaths) {
    const published = {};
    const app = {
        selfId: 'test',
        putHandlers: {},
        debug: () => {},
        error: () => {},
        setPluginStatus: () => {},
        getSelfPath: (path) => selfPaths[path],
        registerPutHandler: (context, path, handler) => { app.putHandlers[path] = handler; },
        subscriptionmanager: { subscribe: () => {} },
        resourcesApi: { listResources: () => Promise.resolve({}), setResource: () => Promise.resolve() },
        handleMessage: (id, delta) => {
            for (const u of delta.updates)
                for (const v of (u.values || [])) {
                    published[v.path] = v.value;
                    selfPaths[v.path] = {value: v.value};
                }
        },
    };
    const plugin = require('../index')(app);
    plugin.start({ startLinePort: 'startPin', startLineStb: 'startBoat', timer: 300, lines: [] });
    const setEnd = async (end, position) => {
        await settle();
        await app.putHandlers['navigation.racing.setStartLine']('vessels.self', 'navigation.racing.setStartLine',
            position ? {end, position} : {end});
        return published[`navigation.racing.startLine${end === 'port' ? 'Port' : 'Stb'}`];
    };
    return { plugin, published, ping: () => setEnd('port'), setEnd };
}

function boat(extra = {}) {
    return {
        'navigation.position': { value: POSITION },
        'navigation.headingTrue': { value: 0 },
        ...extra,
    };
}

const degrees = (d) => d * Math.PI / 180;

function offset(pinged) {
    const north = geolib.getDistance(POSITION, {latitude: pinged.latitude, longitude: POSITION.longitude}, 0.01);
    const east = geolib.getDistance(POSITION, {latitude: POSITION.latitude, longitude: pinged.longitude}, 0.01);
    return {
        north: Math.sign(pinged.latitude - POSITION.latitude) * north,
        east: Math.sign(pinged.longitude - POSITION.longitude) * east,
    };
}

// A point so many metres north and east of the boat.
function at(north, east) {
    let p = POSITION;
    if (north) p = geolib.computeDestinationPoint(p, Math.abs(north), north > 0 ? 0 : 180);
    if (east) p = geolib.computeDestinationPoint(p, Math.abs(east), east > 0 ? 90 : 270);
    return {latitude: p.latitude, longitude: p.longitude};
}

// An east-west line so many metres north of the boat, 200m long, its starboard end to
// the east: the pre-start side is to the south.
async function lineToNorth(setEnd, north) {
    await setEnd('stb', at(north, 100));
    await setEnd('port', at(north, -100));
}

describe('racer bow position', () => {
    test('the bow is half the boat length forward of the CCRP', async () => {
        const { plugin, ping } = startPlugin(boat({
            'design.length': { value: { overall: 12 } },
        }));
        const o = offset(await ping());
        expect(o.north).toBeCloseTo(6, 1);
        expect(o.east).toBeCloseTo(0, 1);
        plugin.stop();
    });

    test('an antenna offset is ignored: the position is the CCRP', async () => {
        const { plugin, ping } = startPlugin(boat({
            'sensors.gps.fromBow': { value: 2 },
            'sensors.gps.fromCenter': { value: 0.5 },
            'design.length': { value: { overall: 9.4 } },
        }));
        const o = offset(await ping());
        expect(o.north).toBeCloseTo(4.7, 1);
        expect(o.east).toBeCloseTo(0, 1);
        plugin.stop();
    });

    test('no length: the position is used as the bow', async () => {
        const { plugin, ping } = startPlugin(boat());
        expect(await ping()).toEqual(POSITION);
        plugin.stop();
    });

    test('null heading: falls back to the course over ground', async () => {
        const { plugin, ping } = startPlugin(boat({
            'navigation.headingTrue': { value: null },
            'navigation.courseOverGroundTrue': { value: Math.PI / 2 },
            'design.length': { value: 10 },
        }));
        const o = offset(await ping());
        expect(o.north).toBeCloseTo(0, 1);
        expect(o.east).toBeCloseTo(5, 1);
        plugin.stop();
    });

    test('null heading and course over ground: the position is used as the bow', async () => {
        const { plugin, ping } = startPlugin(boat({
            'navigation.headingTrue': { value: null },
            'navigation.courseOverGroundTrue': { value: null },
            'design.length': { value: 10 },
        }));
        expect(await ping()).toEqual(POSITION);
        plugin.stop();
    });

    test('non-finite heading: falls back to the course over ground', async () => {
        const { plugin, ping } = startPlugin(boat({
            'navigation.headingTrue': { value: Infinity },
            'navigation.courseOverGroundTrue': { value: Math.PI },
            'design.length': { value: 10 },
        }));
        const o = offset(await ping());
        expect(o.north).toBeCloseTo(-5, 1);
        expect(o.east).toBeCloseTo(0, 1);
        plugin.stop();
    });

    test('a length published after the plugin starts is used', async () => {
        const selfPaths = boat();
        const { plugin, ping } = startPlugin(selfPaths);
        selfPaths['design.length'] = { value: { overall: 6 } };
        expect(offset(await ping()).north).toBeCloseTo(3, 1);
        plugin.stop();
    });
});

describe('racer distance to line from the hull', () => {
    test('pinging an end puts the bow on the line: the distance is 0, from the bow', async () => {
        // Heading north at the line's west end, with the starboard end 200m east: the
        // line runs west from it, so the pre-start side is to the south, behind the boat.
        const { plugin, published, setEnd, ping } = startPlugin(boat({
            'design.length': { value: { overall: 10 } },
            'design.beam': { value: 3.2 },
        }));
        await setEnd('stb', at(5, 200));
        await ping();

        expect(published['navigation.racing.distanceStartline']).toBe(0);
        const approach = published['navigation.racing.startApproach'];
        expect(approach.point).toBe('bow');
        expect(approach.offset).toEqual({forward: 5, starboard: 0});
        expect(approach.ocs).toBe(false);
        expect(approach.hull).toEqual({length: 10, beam: 3.2});
        expect(approach.legs).toEqual([]);
        plugin.stop();
    });

    test('sailing away from the line: the distance is from the nearer stern corner', async () => {
        // 50m behind the line, heading 160: away from it, the stern swung to the west,
        // so the port stern corner is the nearest point of the hull to the line.
        const { plugin, published, setEnd } = startPlugin(boat({
            'navigation.headingTrue': { value: degrees(160) },
            'design.length': { value: { overall: 10 } },
            'design.beam': { value: 3.6 },
        }));
        await lineToNorth(setEnd, 50);

        // How far north of the CCRP each stern corner is: 5m aft, 1.8m to the side.
        const aft = -5 * Math.cos(degrees(160));
        const portSide = 1.8 * Math.cos(degrees(160 - 90));
        const expected = 50 - aft - portSide;

        const approach = published['navigation.racing.startApproach'];
        expect(approach.point).toBe('portStern');
        expect(approach.offset).toEqual({forward: -5, starboard: -1.8});
        expect(approach.ocs).toBe(false);
        expect(published['navigation.racing.distanceStartline']).toBeCloseTo(expected, 0);
        expect(approach.legs).toHaveLength(1);
        expect(approach.legs[0].leg).toBe('toLine');
        expect(approach.legs[0].distance).toBeCloseTo(expected, 0);
        plugin.stop();
    });

    test('ducking back from OCS: the distance is from the stern corner still over', async () => {
        // The CCRP 2m over the line, heading 170 back behind it: the bow is already
        // behind, but the stern corners are not, the port one, to the north, the further over.
        const { plugin, published, setEnd } = startPlugin(boat({
            'navigation.headingTrue': { value: degrees(170) },
            'design.length': { value: { overall: 10 } },
            'design.beam': { value: 3.6 },
        }));
        await lineToNorth(setEnd, -2);

        const aft = -5 * Math.cos(degrees(170));
        const portSide = 1.8 * Math.cos(degrees(170 - 90));
        const over = 2 + aft + portSide;

        const approach = published['navigation.racing.startApproach'];
        expect(approach.point).toBe('portStern');
        expect(approach.ocs).toBe(true);
        expect(published['navigation.racing.distanceStartline']).toBeCloseTo(-over, 0);
        // Within the line's span, back across the line is all there is to it.
        expect(approach.legs).toHaveLength(1);
        expect(approach.legs[0].leg).toBe('awayFromLine');
        expect(approach.legs[0].distance).toBeCloseTo(over, 0);
        plugin.stop();
    });

    test('no beam: the stern corners are 0.36 of the length apart', async () => {
        const { plugin, published, setEnd } = startPlugin(boat({
            'navigation.headingTrue': { value: degrees(160) },
            'design.length': { value: { overall: 10 } },
        }));
        await lineToNorth(setEnd, 50);
        const approach = published['navigation.racing.startApproach'];
        expect(approach.offset).toEqual({forward: -5, starboard: -1.8});
        expect(approach.hull).toEqual({length: 10, beam: 3.6});
        plugin.stop();
    });
});
