// tests/racer-next-leg.test.js
/* global describe, test, expect */
'use strict';

// The heading and TWA of the leg after the point being sailed to.

const settle = () => new Promise(resolve => setImmediate(resolve));
const TWA = 'navigation.racing.nextLegTrueWindAngle';

// By default north east to the second point, east to the third, then due north to the last.
function startPlugin({coordinates = [[151.25, -33.85], [151.26, -33.84], [151.27, -33.84], [151.27, -33.83]]} = {}) {
    const selfPaths = {'environment.wind.directionTrue': {value: 0.5}};
    const published = {};
    const subscriptions = {};
    // Routes being looked up, when held: call them to answer.
    const held = [];
    let hold = false;
    const app = {
        selfId: 'test',
        debug: () => {},
        error: (err) => { throw err; },
        getSelfPath: (path) => selfPaths[path],
        registerPutHandler: () => {},
        subscriptionmanager: {
            subscribe: (subscription, unsubscribes, onError, onDelta) => {
                for (const s of subscription.subscribe)
                    subscriptions[s.path] = onDelta;
            },
        },
        resourcesApi: {
            listResources: () => Promise.resolve({}),
            getResource: () => new Promise(resolve => {
                const answer = () => resolve({feature: {geometry: {coordinates}}});
                if (hold) held.push(answer);
                else answer();
            }),
        },
        handleMessage: (id, delta) => {
            for (const u of delta.updates)
                for (const v of (u.values || [])) published[v.path] = v.value;
        },
    };
    const plugin = require('../index')(app);
    plugin.start({startLinePort: 'startPin', startLineStb: 'startBoat', timer: 300, lines: []});
    const send = async (path, value) => {
        subscriptions[path]({updates: [{values: [{path, value}]}]});
        await settle();
    };
    return {
        plugin, published,
        sailingTo: (pointIndex) => send('navigation.course.activeRoute',
            {href: '/resources/routes/r1', pointIndex, pointTotal: coordinates.length, reverse: false}),
        wind: (twd) => send('environment.wind.directionTrue', twd),
        holdRoutes: () => { hold = true; },
        answerRoutes: async () => { held.splice(0).forEach(answer => answer()); await settle(); },
    };
}

describe('the next leg\'s TWA', () => {
    test('is not brought back by the wind when sailing to the last point', async () => {
        const {plugin, published, sailingTo, wind} = startPlugin();
        await sailingTo(1);
        expect(published[TWA]).toBeCloseTo(0.5 - Math.PI / 2, 2);
        await sailingTo(3);
        expect(published[TWA]).toBeNull();
        await wind(0.6);
        expect(published[TWA]).toBeNull();
        plugin.stop();
    });

    test('nor by an earlier leg\'s route being found late', async () => {
        const {plugin, published, sailingTo, holdRoutes, answerRoutes} = startPlugin();
        holdRoutes();
        await sailingTo(1);
        await sailingTo(3);
        await answerRoutes();
        expect(published[TWA]).toBeNull();
        expect(published['navigation.racing.nextLegHeading']).toBeNull();
        plugin.stop();
    });

    test('is published for a leg due north', async () => {
        const {plugin, published, sailingTo} = startPlugin();
        await sailingTo(2);
        expect(published['navigation.racing.nextLegHeading']).toBe(0);
        expect(published[TWA]).toBeCloseTo(0.5, 6);
        plugin.stop();
    });
});
