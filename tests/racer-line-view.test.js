'use strict';

// The start page's line view draws the approach from the point of the hull the plugin
// measures it from: what the plugin publishes is fed to the view, and the drawn legs
// must start on the matching corner of the drawn hull.

const geolib = require('geolib');

global.window = global;
require('../public/racer-draw.js');
require('../public/line-view.js');

const POSITION = {latitude: -33.85, longitude: 151.25};
const settle = () => new Promise(resolve => setImmediate(resolve));
const degrees = (d) => d * Math.PI / 180;

function at(north, east) {
    let p = POSITION;
    if (north) p = geolib.computeDestinationPoint(p, Math.abs(north), north > 0 ? 0 : 180);
    if (east) p = geolib.computeDestinationPoint(p, Math.abs(east), east > 0 ? 90 : 270);
    return {latitude: p.latitude, longitude: p.longitude};
}

// Runs the plugin with the boat as given, sets the line, and returns what the start page
// would have been sent, as its nav.
async function published(selfPaths, setLine) {
    const values = {};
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
                    values[v.path] = v.value;
                    selfPaths[v.path] = {value: v.value};
                }
        },
    };
    const plugin = require('../index')(app);
    plugin.start({ startLinePort: 'startPin', startLineStb: 'startBoat', timer: 300, lines: [] });
    await settle();
    const setEnd = (end, position) => app.putHandlers['navigation.racing.setStartLine']('vessels.self',
        'navigation.racing.setStartLine', position ? {end, position} : {end});
    await setLine(setEnd);
    plugin.stop();
    return {
        port: values['navigation.racing.startLinePort'],
        stb: values['navigation.racing.startLineStb'],
        lineLength: values['navigation.racing.startLineLength'],
        lineBearing: values['navigation.racing.startLineBearing'],
        distanceToLine: values['navigation.racing.distanceStartline'],
        startApproach: values['navigation.racing.startApproach'],
        position: selfPaths['navigation.position'].value,
        headingTrue: selfPaths['navigation.headingTrue'].value,
        boatLength: 10,
        cog: null, sog: null, timerRunning: false, timeToStart: null,
    };
}

function render(nav) {
    const svg = {
        innerHTML: '',
        setAttribute: () => {},
        getBoundingClientRect: () => ({width: 800, height: 400}),
    };
    window.RacerLineView.create(svg).render(nav);
    return svg.innerHTML;
}

const point = (text) => text.split(',').map(Number);

// The hull's outline: its stem, and the corners of its transom, as RacerDraw.hullPath draws it.
function hull(svg) {
    const d = /<path d="(M[^"]+)" fill="[^"]+"><title>SOG/.exec(svg)[1];
    const m = /^M(\S+) C\S+ \S+ (\S+) L(\S+) C/.exec(d);
    return {bow: point(m[1]), starboardStern: point(m[2]), portStern: point(m[3])};
}

function leg(svg, title) {
    const m = new RegExp('<g><title>' + title + '</title><line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"[^>]*/>'
        + '.*?font-weight="bold"[^>]*>([^<]+)</text>').exec(svg);
    return m && {from: [Number(m[1]), Number(m[2])], to: [Number(m[3]), Number(m[4])], label: m[5]};
}

function lineY(svg) {
    return Number(/<line x1="[^"]+" y1="([^"]+)" x2="[^"]+" y2="[^"]+" stroke="[^"]+" stroke-width="4" stroke-dasharray="10 8"/.exec(svg)[1]);
}

const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

describe('racer line view from the hull', () => {
    test('sailing away from the line: the approach is drawn from the nearer stern corner', async () => {
        const nav = await published({
            'navigation.position': {value: POSITION},
            'navigation.headingTrue': {value: degrees(160)},
            'design.length': {value: {overall: 10}},
            'design.beam': {value: 3.6},
        }, async (setEnd) => {
            await setEnd('stb', at(50, 100));
            await setEnd('port', at(50, -100));
        });
        expect(nav.startApproach.point).toBe('portStern');

        const svg = render(nav);
        const drawn = hull(svg);
        const toLine = leg(svg, 'Best VMG to the line');
        expect(toLine).not.toBeNull();
        // From the drawn port stern corner, not the bow or the other corner...
        expect(near(toLine.from, drawn.portStern)).toBeLessThan(0.2);
        expect(near(toLine.from, drawn.bow)).toBeGreaterThan(5);
        expect(near(toLine.from, drawn.starboardStern)).toBeGreaterThan(1);
        // ...up to the line, labelled with the distance to it.
        expect(toLine.to[1]).toBeCloseTo(lineY(svg), 0);
        expect(toLine.label).toBe(Math.round(nav.distanceToLine) + 'm');
        // Pointing away from the line: the bow is further from it than the stern.
        expect(Math.abs(drawn.bow[1] - lineY(svg))).toBeGreaterThan(Math.abs(drawn.portStern[1] - lineY(svg)));
    });

    test('the course is drawn from the drawn CCRP, under the hull, however much it is enlarged', async () => {
        // 500m behind the line, sailing away: the hull is drawn well over true size, about
        // its stern corner.
        const nav = await published({
            'navigation.position': {value: POSITION},
            'navigation.headingTrue': {value: degrees(160)},
            'design.length': {value: {overall: 10}},
        }, async (setEnd) => {
            await setEnd('stb', at(500, 100));
            await setEnd('port', at(500, -100));
        });
        nav.cog = degrees(165);
        nav.sog = 3;

        const svg = render(nav);
        const course = /<line x1="([^"]+)" y1="([^"]+)"[^>]*stroke-linecap="round"><title>/.exec(svg);
        expect(course).not.toBeNull();
        // The CCRP is midway between the bow and the middle of the transom.
        const h = hull(svg);
        const ccrp = [(h.bow[0] + (h.portStern[0] + h.starboardStern[0]) / 2) / 2,
            (h.bow[1] + (h.portStern[1] + h.starboardStern[1]) / 2) / 2];
        expect(near([Number(course[1]), Number(course[2])], ccrp)).toBeLessThan(0.2);
        // Drawn before the hull, so the hull is over it.
        expect(svg.indexOf('stroke-linecap="round"><title>')).toBeLessThan(svg.indexOf('<title>SOG'));
    });

    test('an end just pinged: the bow is drawn on the line', async () => {
        const nav = await published({
            'navigation.position': {value: POSITION},
            'navigation.headingTrue': {value: 0},
            'design.length': {value: {overall: 10}},
        }, async (setEnd) => {
            await setEnd('stb', at(5, 200));
            await setEnd('port');
        });
        expect(nav.distanceToLine).toBe(0);

        const svg = render(nav);
        expect(hull(svg).bow[1]).toBeCloseTo(lineY(svg), 0);
        expect(leg(svg, 'Best VMG to the line')).toBeNull();
    });
});
