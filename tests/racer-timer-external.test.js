// tests/racer-timer-external.test.js
/* global describe, test, expect, beforeEach, afterEach, jest */
'use strict';

// Following a start timer run by another plugin, shaped as signalk-garmin-race-timer-plugin
// publishes it: navigation.racing.startTime, timeToStart (fractional seconds, every second)
// and status.

const {externalTimerState, isOwnSource} = require('../timer');

const NOW = Date.parse('2026-10-30T10:00:00.000Z');
const GARMIN = 'signalk-garmin-race-timer';
const iso = (ms) => new Date(ms).toISOString();

describe('external timer state', () => {
    test('a countdown runs to its start time, in whole seconds rounded up', () => {
        expect(externalTimerState({status: 'countdown', timeToStart: 119.4, startTime: iso(NOW + 119400)}, NOW))
            .toEqual({timerRunning: true, timeToStart: 120, startTime: iso(NOW + 119400)});
    });

    test('a paused countdown is stopped, its moving start time no start time', () => {
        expect(externalTimerState({status: 'countdownPaused', timeToStart: 60, startTime: iso(NOW + 60000)}, NOW))
            .toEqual({timerRunning: false, timeToStart: 60, startTime: null});
    });

    test('racing, or finished, is past the gun', () => {
        for (const status of ['racing', 'raceFinished'])
            expect(externalTimerState({status, timeToStart: 0, startTime: iso(NOW - 30000)}, NOW))
                .toEqual({timerRunning: true, timeToStart: 0, startTime: iso(NOW - 30000)});
    });

    test('without a status: a start to come counts down, one gone is the gun, none is stopped', () => {
        expect(externalTimerState({startTime: iso(NOW + 90500)}, NOW)).toEqual({timerRunning: true, timeToStart: 91, startTime: iso(NOW + 90500)});
        expect(externalTimerState({startTime: iso(NOW - 5000)}, NOW)).toEqual({timerRunning: true, timeToStart: 0, startTime: iso(NOW - 5000)});
        expect(externalTimerState({timeToStart: 300}, NOW)).toEqual({timerRunning: false, timeToStart: 300, startTime: null});
    });

    test('signalk-racing-calculator: pre-start counts down to a start time from the time to start', () => {
        expect(externalTimerState({status: 'pre-start', timeToStart: 179.4}, NOW))
            .toEqual({timerRunning: true, timeToStart: 180, startTime: iso(NOW + 179400)});
    });

    test('signalk-racing-calculator: racing, its time to start gone negative, is past the gun', () => {
        expect(externalTimerState({status: 'racing', timeToStart: -12.5}, NOW))
            .toEqual({timerRunning: true, timeToStart: 0, startTime: iso(NOW - 12500)});
    });

    test('signalk-racing-calculator: setup, after a cancel, is stopped', () => {
        expect(externalTimerState({status: 'setup', timeToStart: 300}, NOW))
            .toEqual({timerRunning: false, timeToStart: 300, startTime: null});
    });

    test('racer knows its own deltas', () => {
        expect(isOwnSource('signalk-racer.XX')).toBe(true);
        expect(isOwnSource('signalk-racer')).toBe(true);
        expect(isOwnSource(GARMIN)).toBe(false);
        expect(isOwnSource('signalk-racer-fork.XX')).toBe(false);
    });
});

describe('racer following another start timer', () => {
    let plugin;

    beforeEach(() => {
        jest.useFakeTimers({doNotFake: ['setImmediate', 'nextTick']});
        jest.setSystemTime(NOW);
    });

    afterEach(() => {
        plugin?.stop();
        plugin = null;
        jest.useRealTimers();
    });

    function startPlugin(options = {}, selfPaths = {}) {
        const subscribers = [];
        const sent = [];
        const app = {
            selfId: 'test',
            putHandlers: {},
            published: {},
            debug: () => {},
            error: () => {},
            setPluginStatus: () => {},
            getSelfPath: (path) => selfPaths[path],
            registerPutHandler: (context, path, handler) => { app.putHandlers[path] = handler; },
            subscriptionmanager: {
                subscribe: (subscription, unsubscribes, onError, onDelta) =>
                    subscribers.push({paths: subscription.subscribe.map(s => s.path), onDelta}),
            },
            resourcesApi: {listResources: () => Promise.resolve({})},
            handleMessage: (id, delta) => {
                for (const u of delta.updates)
                    for (const v of (u.values || [])) {
                        app.published[v.path] = v.value;
                        sent.push(v.path);
                    }
            },
        };
        plugin = require('../index')(app);
        plugin.start({startLinePort: 'startPin', startLineStb: 'startBoat', timer: 300, ...options});
        // A delta from another source, delivered as the server would to the plugin's subscription.
        const publish = (source, values) => {
            for (const s of subscribers)
                if (values.some(([path]) => s.paths.includes(path)))
                    s.onDelta({updates: [{$source: source, values: values.map(([path, value]) => ({path, value}))}]});
        };
        const garmin = (status, timeToStart, startTime) => publish(GARMIN, [
            ['navigation.racing.timeToStart', timeToStart],
            ['navigation.racing.status', status],
            ['navigation.racing.startTime', startTime],
        ]);
        const timer = (args) => app.putHandlers['navigation.racing.setStartTime']('vessels.self', 'navigation.racing.setStartTime', args);
        return {app, sent, garmin, publish, timer};
    }

    // How many times racer has published a path since the mark.
    const since = (sent, mark, path) => sent.slice(mark).filter(p => p === path).length;

    test('follows its countdown, publishing none of its own, and says who runs it', async () => {
        const {app, sent, garmin, timer} = startPlugin();
        const mark = sent.length;
        garmin('countdown', 179.6, iso(NOW + 179600));
        expect(app.published['navigation.racing.timerSource']).toBe(GARMIN);
        jest.advanceTimersByTime(3000);
        garmin('countdown', 176.6, iso(NOW + 179600));
        expect(since(sent, mark, 'navigation.racing.timeToStart')).toBe(0);
        expect(since(sent, mark, 'navigation.racing.startTime')).toBe(0);
        // Racer's own timer commands are refused while it does.
        const result = await timer({command: 'start'});
        expect(result.statusCode).toBe(409);
        expect(result.message).toContain(GARMIN);
    });

    test('auto: when it falls silent, racer carries on the countdown from where it had got to', () => {
        const {app, garmin} = startPlugin();
        const start = NOW + 120000;
        garmin('countdown', 120, iso(start));
        jest.advanceTimersByTime(6000);
        expect(app.published['navigation.racing.timerSource']).toBeNull();
        expect(app.published['navigation.racing.startTime']).toBe(iso(start));
        jest.advanceTimersByTime(4000);
        expect(app.published['navigation.racing.timeToStart']).toBe(110);
    });

    test('external: racer never takes over, however long it is silent', async () => {
        const {app, garmin, timer} = startPlugin({timerSource: 'external'});
        garmin('countdown', 120, iso(NOW + 120000));
        jest.advanceTimersByTime(30000);
        expect(app.published['navigation.racing.timerSource']).toBe(GARMIN);
        expect((await timer({command: 'start'})).statusCode).toBe(409);
    });

    test('racer: another timer is ignored', async () => {
        const {app, sent, garmin, timer} = startPlugin({timerSource: 'racer'});
        garmin('countdown', 120, iso(NOW + 120000));
        expect(app.published['navigation.racing.timerSource']).toBeNull();
        expect((await timer({command: 'start'})).statusCode).toBe(200);
        expect(sent).toContain('navigation.racing.startTime');
    });

    test('racer\'s own deltas are not taken for another timer', async () => {
        const {app, publish, timer} = startPlugin();
        publish('signalk-racer.XX', [['navigation.racing.startTime', iso(NOW + 60000)]]);
        expect(app.published['navigation.racing.timerSource']).toBeNull();
        expect((await timer({command: 'start'})).statusCode).toBe(200);
    });

    test('follows signalk-racing-calculator: its raceStatus and a time to start, no start time', async () => {
        const {app, sent, publish, timer} = startPlugin();
        const calculator = (values) => publish('signalk-racing-calculator', values);
        const mark = sent.length;
        calculator([['navigation.racing.raceStatus', 'pre-start']]);
        calculator([['navigation.racing.timeToStart', 119.6]]);
        expect(app.published['navigation.racing.timerSource']).toBe('signalk-racing-calculator');
        expect((await timer({command: 'start'})).statusCode).toBe(409);
        // On through the gun: its time to start goes negative, then its status to racing.
        for (let t = 118.6; t > -3; t -= 1) {
            jest.advanceTimersByTime(1000);
            calculator([['navigation.racing.timeToStart', t]]);
        }
        calculator([['navigation.racing.raceStatus', 'racing']]);
        expect(since(sent, mark, 'navigation.racing.timeToStart')).toBe(0);
        // The VMG page sees the start as gone.
        let vmg;
        app.router = {get: (path, handler) => { if (path === '/vmg') vmg = handler; }};
        plugin.registerWithRouter(app.router);
        let body;
        vmg({}, {json: (b) => { body = b; }});
        expect(body.started).toBe(true);
    });

    test('a timer already running at start up is followed', async () => {
        const {app, timer} = startPlugin({}, {
            'navigation.racing.startTime': {value: iso(NOW + 90000), $source: GARMIN},
            'navigation.racing.timeToStart': {value: 90, $source: GARMIN},
            'navigation.racing.status': {value: 'countdown', $source: GARMIN},
        });
        expect(app.published['navigation.racing.timerSource']).toBe(GARMIN);
        expect((await timer({command: 'reset'})).statusCode).toBe(409);
    });
});
