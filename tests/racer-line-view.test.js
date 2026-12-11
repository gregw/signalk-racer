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

// The frame: a landscape tablet's drawing, 1200 x 520 pixels, which line-view.js draws in a
// 600 x 260 viewBox; the drawing area is that less the margins it keeps clear.
describe('racer line view framing', () => {
    const PX_W = 1200, PX_H = 520, W = 600, H = 260, TOP = 26, BOTTOM = H - 26, SIDE = 28;
    const AREA_W = W - 2 * SIDE, AREA_H = BOTTOM - TOP;
    // The room the line's label takes above it.
    const LABEL = Math.ceil(28.8 * 1.25) + 4;
    const LINE = 200;

    // The boat so many metres north of the line's port (pin) end, heading back to it; the
    // line runs east from the pin, so north is over it.
    function overPin(north, heading = 180) {
        return published({
            'navigation.position': {value: POSITION},
            'navigation.headingTrue': {value: degrees(heading)},
            'design.length': {value: {overall: 10}},
        }, async (setEnd) => {
            await setEnd('stb', at(-north, LINE));
            await setEnd('port', at(-north, 0));
        });
    }

    function viewer() {
        const svg = {
            innerHTML: '',
            setAttribute: () => {},
            getBoundingClientRect: () => ({width: PX_W, height: PX_H}),
        };
        const view = window.RacerLineView.create(svg);
        return (nav) => { view.render(nav); return measure(svg.innerHTML, nav); };
    }

    // What the drawing shows: the line, its scale, and the box around the content.
    function measure(svg, nav) {
        const line = /<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="[^"]+" stroke="[^"]+" stroke-width="4" stroke-dasharray="10 8"/.exec(svg);
        const portX = Number(line[1]), lineY = Number(line[2]), stbX = Number(line[3]);
        const scale = Math.abs(stbX - portX) / nav.lineLength;
        // The line's label above it is content too.
        const xs = [portX], ys = [lineY, lineY - LABEL];
        const hullD = /<path d="(M[^"]+)" fill="[^"]+"><title>SOG/.exec(svg)[1];
        for (const m of hullD.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)) { xs.push(Number(m[1])); ys.push(Number(m[2])); }
        for (const m of svg.matchAll(/<g><title>[^<]*<\/title><line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"/g)) {
            xs.push(Number(m[1]), Number(m[3])); ys.push(Number(m[2]), Number(m[4]));
        }
        // The run of line kept in frame: five boat lengths from the pin.
        xs.push(portX + Math.sign(stbX - portX) * 50 * scale);
        const box = {left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys)};
        return {scale, lineY, portX, stbX, box,
            fill: Math.max((box.right - box.left) / AREA_W, (box.bottom - box.top) / AREA_H)};
    }

    function inside(m) {
        expect(m.box.left).toBeGreaterThanOrEqual(0);
        expect(m.box.right).toBeLessThanOrEqual(W);
        expect(m.box.top).toBeGreaterThanOrEqual(0);
        expect(m.box.bottom).toBeLessThanOrEqual(H);
    }

    test('300m over off the pin: the boat at the top, the line along the bottom, filling the height', async () => {
        const m = viewer()(await overPin(300));
        inside(m);
        // The content's bottom on the drawing's: the line, or a short leg just below it
        // where a stern corner pokes past the pin.
        expect(m.box.bottom).toBeCloseTo(BOTTOM, 0);
        expect(m.lineY).toBeGreaterThan(BOTTOM - 0.05 * AREA_H);
        expect(m.box.top).toBeLessThan(TOP + 0.25 * AREA_H);
        expect(m.fill).toBeGreaterThan(0.75);
    });

    test('behind the line: the line along the top, under its label', async () => {
        const nav = await published({
            'navigation.position': {value: POSITION},
            'navigation.headingTrue': {value: 0},
            'design.length': {value: {overall: 10}},
        }, async (setEnd) => {
            await setEnd('stb', at(150, LINE));
            await setEnd('port', at(150, 0));
        });
        const m = viewer()(nav);
        inside(m);
        // The label above the line reaching to just under the top of the drawing.
        expect(m.lineY).toBeCloseTo(LABEL, 0);
        expect(m.fill).toBeGreaterThan(0.75);
    });

    test('running back in from 300m over: zooms in by steps, never out, always filling', async () => {
        const view = viewer();
        const seen = [];
        for (let north = 300; north >= 10; north -= 5)
            seen.push(view(await overPin(north)));
        for (let i = 1; i < seen.length; i++)
            expect(seen[i].scale).toBeGreaterThanOrEqual(seen[i - 1].scale * 0.999);
        for (const m of seen) {
            inside(m);
            expect(m.fill).toBeGreaterThan(0.75);
        }
        expect(seen[seen.length - 1].scale / seen[0].scale).toBeGreaterThan(1.25 ** 4);
        // Steps, not a continuous zoom: far fewer scales than positions.
        const scales = new Set(seen.map(m => m.scale.toFixed(3)));
        expect(scales.size).toBeLessThan(seen.length / 3);
    });

    test('holding a course: the line stays still while the boat moves', async () => {
        const view = viewer();
        const first = view(await overPin(120, 180));
        const next = view(await overPin(118, 180));
        expect(next.scale).toBeCloseTo(first.scale, 6);
        expect(next.lineY).toBeCloseTo(first.lineY, 6);
        expect(next.portX).toBeCloseTo(first.portX, 6);
    });
});
