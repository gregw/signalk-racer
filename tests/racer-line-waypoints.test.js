// tests/racer-line-waypoints.test.js
/* global afterEach, describe, test, expect, jest */
'use strict';

// The start line and the waypoints it is taken from and written to.

const PIN = {latitude: -33.85, longitude: 151.25};
const BOAT = {latitude: -33.85, longitude: 151.252};
const PINGED = {latitude: -33.8501, longitude: 151.2501};
const POSITION = {latitude: -33.851, longitude: 151.251};
const PORT = 'navigation.racing.startLinePort';
const STB = 'navigation.racing.startLineStb';

function waypoint(name, {latitude, longitude}, more = {}) {
    return {name, feature: {type: 'Feature', geometry: {type: 'Point', coordinates: [longitude, latitude]}}, ...more};
}

const settle = () => new Promise(resolve => setImmediate(resolve));

const line = () => ({a: waypoint('startPin', PIN), b: waypoint('startBoat', BOAT)});

async function startPlugin({waypoints = line(), readOnly = false, ...options} = {}) {
    const selfPaths = {'navigation.position': {value: POSITION}};
    const published = {};
    const subscriptions = {};
    const putHandlers = {};
    const errors = [];
    let listed = 0;
    const app = {
        selfId: 'test',
        debug: () => {},
        error: (err) => errors.push(err),
        getSelfPath: (path) => selfPaths[path],
        registerPutHandler: (context, path, handler) => { putHandlers[path] = handler; },
        subscriptionmanager: {
            subscribe: (subscription, unsubscribes, onError, onDelta) => {
                for (const s of subscription.subscribe)
                    subscriptions[s.path] = onDelta;
            },
        },
        resourcesApi: {
            listResources: () => { listed++; return Promise.resolve(structuredClone(waypoints)); },
            setResource: (type, id, resource) => {
                if (readOnly) return Promise.reject(new Error('read only'));
                waypoints[id] = resource;
                return Promise.resolve();
            },
        },
        handleMessage: (id, delta) => {
            for (const u of delta.updates)
                for (const v of (u.values || [])) {
                    published[v.path] = v.value;
                    selfPaths[v.path] = {value: v.value};
                }
        },
    };
    const plugin = require('../index')(app);
    plugin.start({startLinePort: 'startPin', startLineStb: 'startBoat', timer: 300, lines: [],
        updateStartLineWaypoint: true, createStartLineWaypoint: true, ...options});
    await settle();
    return {
        plugin, published, waypoints, errors,
        listed: () => listed,
        moved: async () => {
            subscriptions['navigation.position']({updates: [{values: [{path: 'navigation.position', value: POSITION}]}]});
            await settle();
        },
        // The server's word that some waypoint, any of them, has changed.
        waypointsChanged: async () => {
            subscriptions['resources.waypoints.*']({updates: [{values: []}]});
            await settle();
        },
        put: (path, value) => putHandlers[`navigation.racing.${path}`]('vessels.self', `navigation.racing.${path}`, value),
    };
}

afterEach(() => jest.restoreAllMocks());

describe('with no start line', () => {
    test('the waypoints are not listed again for every position', async () => {
        const {plugin, moved, listed} = await startPlugin({waypoints: {}});
        const before = listed();
        for (let i = 0; i < 5; i++) await moved();
        expect(listed()).toBe(before);
        plugin.stop();
    });

    test('they are every 10 seconds, in case there was no word of a change', async () => {
        const {plugin, moved, listed, waypoints, published} = await startPlugin({waypoints: {}});
        const before = listed(), now = Date.now();
        Object.assign(waypoints, line());
        jest.spyOn(Date, 'now').mockReturnValue(now + 11000);
        await moved();
        expect(listed()).toBe(before + 1);
        expect(published[PORT]).toEqual(PIN);
        plugin.stop();
    });

    test('and at once when a waypoint changes', async () => {
        const {plugin, waypointsChanged, waypoints, published} = await startPlugin({waypoints: {}});
        Object.assign(waypoints, line());
        await waypointsChanged();
        expect(published[PORT]).toEqual(PIN);
        plugin.stop();
    });
});

describe('setting an end of the line', () => {
    const detailed = () => {
        const {a, b} = line();
        a.description = 'Club pin, orange';
        a.type = 'mark';
        a.feature.properties = {skIcon: 'pin'};
        Object.assign(a, {timestamp: '2026-01-01T00:00:00.000Z', $source: 'resources-provider'});
        return {a, b};
    };

    test('moves its waypoint and leaves the rest of it as it was', async () => {
        const {plugin, put, waypoints} = await startPlugin({waypoints: detailed()});
        await put('setStartLine', {end: 'port', position: PINGED});
        expect(waypoints.a).toMatchObject({name: 'startPin', description: 'Club pin, orange', type: 'mark',
            position: PINGED});
        expect(waypoints.a.feature.properties).toEqual({skIcon: 'pin'});
        expect(waypoints.a.feature.geometry.coordinates).toEqual([PINGED.longitude, PINGED.latitude]);
        // The server's own, about the change before.
        expect(waypoints.a).not.toHaveProperty('timestamp');
        expect(waypoints.a).not.toHaveProperty('$source');
        plugin.stop();
    });

    test('creates one when there is none', async () => {
        const {plugin, put, waypoints} = await startPlugin({waypoints: {}});
        await put('setStartLine', {end: 'port', position: PINGED});
        expect(Object.values(waypoints)).toEqual([expect.objectContaining({name: 'startPin', type: 'start-pin',
            position: PINGED})]);
        plugin.stop();
    });
});

describe('an end set without its waypoint being updated', () => {
    const off = {updateStartLineWaypoint: false};
    const ping = (server, end = 'port', position = PINGED) => server.put('setStartLine', {end, position});

    test('stays where it was set when another waypoint changes', async () => {
        const server = await startPlugin(off);
        await ping(server);
        server.waypoints.c = waypoint('elsewhere', POSITION);
        await server.waypointsChanged();
        expect(server.published[PORT]).toEqual(PINGED);
        expect(server.published[STB]).toEqual(BOAT);
        expect(server.waypoints.a).toEqual(line().a);
        server.plugin.stop();
    });

    test('goes to its own waypoint once that is moved', async () => {
        const server = await startPlugin(off);
        await ping(server);
        const at = {latitude: -33.852, longitude: 151.25};
        server.waypoints.a = waypoint('startPin', at);
        await server.waypointsChanged();
        expect(server.published[PORT]).toEqual(at);
        server.plugin.stop();
    });

    test('is lost with its waypoint', async () => {
        const server = await startPlugin(off);
        await ping(server);
        delete server.waypoints.a;
        await server.waypointsChanged();
        expect(server.published[PORT]).toBeNull();
        server.plugin.stop();
    });

    test('the same goes for swapped ends', async () => {
        const server = await startPlugin(off);
        await server.put('swapStartLine', {});
        await server.waypointsChanged();
        expect(server.published[PORT]).toEqual(BOAT);
        expect(server.published[STB]).toEqual(PIN);
        server.plugin.stop();
    });

    test('and for an end whose waypoint could not be written', async () => {
        const server = await startPlugin({readOnly: true});
        await ping(server);
        await server.waypointsChanged();
        expect(server.published[PORT]).toEqual(PINGED);
        expect(server.errors).toHaveLength(1);
        server.plugin.stop();
    });

    test('a line can be made without any waypoints, one end at a time', async () => {
        const server = await startPlugin({...off, createStartLineWaypoint: false, waypoints: {}});
        await ping(server);
        await server.waypointsChanged();
        expect(server.published[PORT]).toEqual(PINGED);
        await ping(server, 'stb', BOAT);
        await server.waypointsChanged();
        expect(server.published[PORT]).toEqual(PINGED);
        expect(server.published[STB]).toEqual(BOAT);
        expect(server.published['navigation.racing.startLineLength']).toEqual(expect.any(Number));
        server.plugin.stop();
    });

    test('selecting a line again takes it from its waypoints', async () => {
        const server = await startPlugin(off);
        await ping(server);
        await server.put('setStartLineName', {active: false});
        await server.put('setStartLineName', {active: true});
        await settle();
        expect(server.published[PORT]).toEqual(PIN);
        server.plugin.stop();
    });
});

test('an end written to its waypoint follows it when it is moved back', async () => {
    const {plugin, put, published, waypoints, waypointsChanged} = await startPlugin();
    await put('setStartLine', {end: 'port', position: PINGED});
    waypoints.a = line().a;
    await waypointsChanged();
    expect(published[PORT]).toEqual(PIN);
    plugin.stop();
});
