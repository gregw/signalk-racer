/*
 * The start line drawing, shared in substance with the Skip racer-line-view widget.
 * Needs racer-draw.js loaded first.
 *
 * Ported by hand from the watching screen of the Angular component in Skip
 * (widget-racer-line-view/racer-line-view), so the webapp and the widget show the same
 * picture of the same numbers. The widget's editing screens and in-drawing controls are
 * not ported: the webapp has its own buttons for those. Kept as plain browser JS with no
 * build step, matching the rest of this webapp.
 *
 * The line is drawn "line up": always horizontal, port (pin) end to the left and
 * starboard (committee boat) end to the right, so the course side is always the upper
 * half and the heading sailed to cross the line always points straight up.
 */
(function (global) {
    'use strict';

    const EARTH_RADIUS = 6371000;
    // Drawing coordinate system. The height is fixed so font sizes scale with the box;
    // the width tracks its aspect so the drawing fills it undistorted.
    const VB_HEIGHT = 260;      // the least height of the viewBox...
    const MIN_WIDTH = 400;      // ...and the least width: the other follows the box's aspect
    const TOP_BAND = 26;        // kept clear at the top for the boat and legs
    const BOTTOM_MARGIN = 26;   // the line never enters the bottom 10%
    const MARGIN = 28;
    const LABEL_FONT = 28.8;
    // Room above the line for its label: the label's height, sitting just above the line,
    // up to just under the top of the drawing.
    const LABEL_HEADROOM = Math.ceil(LABEL_FONT * 1.25) + 4;
    const LEG_FONT = 22.5;      // the approach legs' dimension labels
    const END_METRES = 10;      // both ends are taken to be 10m objects...
    const END_EXAGGERATION = 2; // ...drawn at this multiple so they stay legible
    const END_SIZE_MAX = 40;
    const DEFAULT_BOAT_METRES = 10;
    const HULL_BEAM_RATIO = 0.36;
    const MIN_HULL_DISPLAY_UNITS = 20;
    // Boat lengths of line kept in frame from its nearer end, however close the zoom.
    const LINE_RUN_LENGTHS = 5;
    // The scale moves in steps of this; it zooms in only when the content would fit a
    // step further in with this to spare.
    const ZOOM_STEP = 1.25;
    const ZOOM_IN_SPARE = 1.05;
    // How far, as a fraction of the drawing, a held frame may drift from its best placing.
    const REPAN = 0.15;
    const MIN_EFFECTIVE_VMG = 0.514444;  // one knot, as the plugin floors it
    // How old the last fix may be and still judge the gun, when the position is lost by then.
    const LAST_FIX_AT_GUN_MS = 15000;

    const LEGEND_CURRENT = 'Current cog/sog to start';
    const LEGEND_STUB = 'Current course over ground (no timer running)';

    // The dark theme's colours; each render takes the theme's own (racer-theme.css).
    const BASE_COLOUR = {
        line: '#999', port: '#f88', stb: '#8f8', boat: '#6cf', ocs: '#fc0',
        lineOcs: '#f33', lineStarted: '#3c3',
        dimension: '#FC0FC0', zoneLeg: '#b070ff', guide: '#999', label: '#999',
        wind: '#ddd', halo: '#000'
    };
    let COLOUR = BASE_COLOUR;

    /** Offset of a point from an origin, in metres east/north. */
    function offsetFrom(origin, point) {
        const lat0 = origin.latitude * Math.PI / 180;
        return {
            e: (point.longitude - origin.longitude) * Math.PI / 180 * Math.cos(lat0) * EARTH_RADIUS,
            n: (point.latitude - origin.latitude) * Math.PI / 180 * EARTH_RADIUS
        };
    }

    /**
     * Resolve the line into the drawing's coordinates:
     *   a = along the line from the starboard end towards the port end
     *   c = across it, positive on the pre-start side (negative is OCS)
     */
    function lineGeometry(port, stb, position) {
        if (!port || !stb) return null;
        const v = offsetFrom(stb, port);
        const length = Math.hypot(v.e, v.n);
        if (!(length > 0)) return null;

        const u = {e: v.e / length, n: v.n / length};
        // The pre-start side lies 90 degrees anticlockwise of the line bearing.
        const across = {e: -u.n, n: u.e};
        const bearing = (Math.atan2(u.e, u.n) * 180 / Math.PI + 360) % 360;

        let boat = null;
        if (position && typeof position.latitude === 'number') {
            const p = offsetFrom(stb, position);
            boat = {a: p.e * u.e + p.n * u.n, c: p.e * across.e + p.n * across.n};
        }
        return {length: length, bearing: bearing, boat: boat};
    }

    /**
     * The point of the hull the plugin measures the approach from, in the line's
     * coordinates: navigation.position is the CCRP, and navigation.racing.startApproach
     * says how far forward and to starboard of it the point is. Without that, the CCRP.
     */
    function measuringPoint(nav, geo) {
        const boat = geo.boat;
        const approach = nav.startApproach;
        const offset = approach && approach.offset;
        const heading = nav.headingTrue != null ? nav.headingTrue : nav.cog;
        if (!offset || heading == null)
            return {a: boat.a, c: boat.c, point: 'ccrp'};
        // Forward is (cos t, -sin t) along and across the line, starboard (-sin t, -cos t).
        const t = heading - geo.bearing * Math.PI / 180;
        const cos = Math.cos(t), sin = Math.sin(t);
        return {
            a: boat.a + offset.forward * cos - offset.starboard * sin,
            c: boat.c - offset.forward * sin - offset.starboard * cos,
            point: approach.point,
        };
    }

    /** A compass bearing as a screen vector, given the line's own bearing in degrees. */
    function screenVector(bearing, lineBearing) {
        const t = bearing - lineBearing * Math.PI / 180;
        return {x: -Math.cos(t), y: -Math.sin(t)};
    }

    function esc(text) {
        return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function formatKnots(metresPerSecond) {
        return metresPerSecond == null ? '--' : (metresPerSecond / 0.514444).toFixed(1) + 'kn';
    }

    function formatBearing(radians) {
        if (radians == null) return '--';
        const degrees = ((radians * 180 / Math.PI) % 360 + 360) % 360;
        return degrees.toFixed(0).padStart(3, '0') + '°T';
    }

    /**
     * Create a renderer bound to one <svg> element. The view frame it fits is held
     * between renders: re-fitting on every position update makes the line slide about
     * under a boat that appears to stand still.
     */
    function create(svg) {
        let H = VB_HEIGHT;      // the viewBox height, as last rendered
        let frame = null;
        let frameKey = null;

        // Whether the countdown reached zero with the boat behind the line. Latched,
        // because by the time it is worth showing nothing in the live data says so any
        // more; only the next countdown ends it. See the Skip widget for the full story.
        let startedClean = false;
        let lastStartTime = null;
        let countdownSeen = false;
        let lastBoatSide = null;

        /** The boat's length overall, in metres. */
        function boatReach(nav) {
            return nav.boatLength || DEFAULT_BOAT_METRES;
        }

        // The drawing area, in viewBox units: the margins are kept clear, and are room
        // enough for a hull drawn larger than true.
        function areaTop() { return TOP_BAND; }
        function areaBottom() { return H - BOTTOM_MARGIN; }
        function areaWidth(W) { return W - 2 * MARGIN; }
        function areaHeight() { return areaBottom() - areaTop(); }
        function centreY() { return (areaTop() + areaBottom()) / 2; }

        /** The end of the line the boat is nearer to, as a distance along the line. */
        function nearestEnd(geo, a) {
            return Math.abs(a) <= Math.abs(a - geo.length) ? 0 : geo.length;
        }

        /**
         * What must be in frame, as a box in the line's coordinates (metres): the hull, the
         * approach legs, the nearer end of the line and LINE_RUN_LENGTHS boat lengths of
         * the line from it towards the far end; or, without a boat, the whole line.
         */
        function contentBox(nav, geo) {
            const boat = geo.boat;
            if (!boat) return {minA: 0, maxA: geo.length, minC: 0, maxC: 0};
            const half = boatReach(nav) / 2;
            const as = [boat.a - half, boat.a + half], cs = [0, boat.c - half, boat.c + half];
            const path = approachPath(nav, geo);
            as.push(path.a, path.cornerA);
            cs.push(path.c, path.depth);
            const end = nearestEnd(geo, boat.a);
            const run = Math.min(LINE_RUN_LENGTHS * boatReach(nav), geo.length);
            as.push(end, end === 0 ? run : geo.length - run);
            return {
                minA: Math.min.apply(null, as), maxA: Math.max.apply(null, as),
                minC: Math.min.apply(null, cs), maxC: Math.max.apply(null, cs),
            };
        }

        /**
         * The largest scale the content fits the drawing at, with room for the line's
         * label above the line.
         */
        function fitScale(box, W) {
            const spanA = Math.max(box.maxA - box.minA, 1e-6);
            const spanC = box.maxC - box.minC;
            let scale = areaWidth(W) / spanA;
            if (spanC > 0) scale = Math.min(scale, areaHeight() / spanC);
            // The line at c = 0, and the label above it: everything below the line, and
            // the label, in the height.
            if (box.maxC > 0) scale = Math.min(scale, (areaBottom() - LABEL_HEADROOM) / box.maxC);
            return scale;
        }

        /**
         * The frame at a scale, placed as the content asks: spare width shows more of the
         * line towards its far end; spare height puts the line at its edge of the drawing
         * - the top when the boat is behind it, the bottom when the boat is over - and
         * leaves the room beyond the boat.
         */
        function placeFrame(nav, geo, box, scale, k, W) {
            let lo = box.minA, hi = box.maxA;
            const spare = areaWidth(W) / scale - (hi - lo);
            if (spare > 0 && geo.boat) {
                const far = nearestEnd(geo, geo.boat.a) === 0 ? geo.length : 0;
                if (far > hi) hi = Math.min(far, hi + spare);
                else if (far < lo) lo = Math.max(far, lo - spare);
            }
            const midA = (lo + hi) / 2;

            // sy(c) = centreY() + (c - midC) * scale
            let midC;
            if (!geo.boat) {
                midC = 0;
            } else if (box.minC >= 0) {
                // The line on top, with its label above it reaching to the top.
                midC = (centreY() - LABEL_HEADROOM) / scale;
            } else {
                // Over the line: the bottom of the content at the bottom of the drawing.
                midC = box.maxC - (areaBottom() - centreY()) / scale;
            }
            return {scale: scale, k: k, midA: midA, midC: midC};
        }

        /** Whether the content, and the line's label, are inside a frame. */
        function contentInside(f, box, W) {
            const x = function (a) { return W / 2 - (a - f.midA) * f.scale; };
            const y = function (c) { return centreY() + (c - f.midC) * f.scale; };
            const slack = 0.5;
            return x(box.maxA) >= MARGIN - slack && x(box.minA) <= W - MARGIN + slack
                && y(box.minC) >= areaTop() - slack && y(box.maxC) <= areaBottom() + slack
                && y(0) - LABEL_HEADROOM >= -slack;
        }

        /**
         * The frame to draw in. The scale moves in steps of ZOOM_STEP: out at once when
         * the content no longer fits, in only when it fits a step further in with
         * ZOOM_IN_SPARE to spare. At a steady scale the frame is held, so the boat is seen
         * to move against a still line, until the content would leave it or the frame
         * has drifted from where placeFrame would put it by more than REPAN of the
         * drawing; every change of scale places it afresh.
         */
        function updateFrame(nav, geo, W) {
            const key = W + '|' + H + '|' + geo.length.toFixed(1);
            // A lost fix takes the boat away, not the line: hold the frame it was last
            // seen in rather than zooming out to the line and straight back in.
            if (!geo.boat && frame && key === frameKey) return frame;

            const box = contentBox(nav, geo);
            const best = fitScale(box, W);
            const stepFor = function (scale) { return Math.floor(Math.log(scale) / Math.log(ZOOM_STEP) + 1e-9); };
            let k;
            if (!frame || key !== frameKey) k = stepFor(best);
            else if (Math.pow(ZOOM_STEP, frame.k) > best) k = stepFor(best);
            else if (best >= Math.pow(ZOOM_STEP, frame.k + 1) * ZOOM_IN_SPARE) k = stepFor(best / ZOOM_IN_SPARE);
            else k = frame.k;

            const ideal = placeFrame(nav, geo, box, Math.pow(ZOOM_STEP, k), k, W);
            if (!frame || key !== frameKey || k !== frame.k
                || !contentInside(frame, box, W)
                || Math.abs(ideal.midA - frame.midA) * ideal.scale > REPAN * areaWidth(W)
                || Math.abs(ideal.midC - frame.midC) * ideal.scale > REPAN * areaHeight()) {
                frame = ideal;
                frameKey = key;
            }
            return frame;
        }

        /**
         * Watch the countdown through zero, latching a clean start when the gun finds the
         * boat behind the line. Any new start time, or time to start with time still to
         * run, ends the latch.
         */
        function watchGun(nav, geo) {
            const startTime = nav.startTime || null;
            const tts = nav.timeToStart;
            const running = startTime != null;
            const armed = running && startTime !== lastStartTime;
            lastStartTime = startTime;
            if (armed) countdownSeen = false;
            if (tts != null && tts > 0) countdownSeen = true;
            if (!geo) lastBoatSide = null;
            else if (geo.boat) lastBoatSide = {c: geo.point.c, at: Date.now()};

            if (startedClean) {
                if (armed || (tts != null && tts > 0)) startedClean = false;
                return;
            }
            if (!running || !countdownSeen) return;
            if (tts != null && tts <= 0) {
                let side = geo && geo.boat ? geo.point.c : null;
                if (side == null && lastBoatSide && Date.now() - lastBoatSide.at <= LAST_FIX_AT_GUN_MS)
                    side = lastBoatSide.c;
                startedClean = side != null && side >= 0;
            }
        }

        /**
         * The VMG the plugin divides a leg by: what it publishes if it does, otherwise
         * the collected best or whatever the boat is achieving now, whichever is larger,
         * floored the way the plugin floors it.
         */
        function effectiveVmg(nav, published, name, lineBearing) {
            if (published != null) return published;
            let best = nav.bestVmg && nav.bestVmg[name] != null ? nav.bestVmg[name] : 0;
            if (nav.cog != null && nav.sog != null) {
                const angle = nav.cog - lineBearing * Math.PI / 180;
                const normal = nav.sog * Math.sin(angle);
                const tangent = nav.sog * Math.cos(angle);
                const instant = name === 'toCourseSide' ? normal
                    : name === 'fromCourseSide' ? -normal
                        : name === 'toPortEnd' ? tangent : -tangent;
                if (instant > 0) best = Math.max(best, instant);
            }
            return Math.max(best, MIN_EFFECTIVE_VMG);
        }

        function hullPath(at, length, beamRatio) {
            return RacerDraw.hullPath(at, length, beamRatio || HULL_BEAM_RATIO);
        }

        /**
         * Where a point of the plugin's hull triangle falls on the drawn hull, forward and
         * to starboard of its middle: the bow at its stem, the stern corners at the
         * corners of its transom, as RacerDraw.hullPath draws them.
         */
        function hullVertex(point, length, beamRatio) {
            const h = length / 2, transom = length * beamRatio / 2 * 0.55;
            switch (point) {
                case 'bow': return {fwd: h, stbd: 0};
                case 'starboardStern': return {fwd: -h, stbd: transom};
                case 'portStern': return {fwd: -h, stbd: -transom};
                default: return {fwd: 0, stbd: 0};
            }
        }

        /** Whether a leg this long has room for its label in a break in the rule. */
        function legRoomy(length, label) {
            return length > label.length * LEG_FONT * 0.6 + 16;
        }

        /**
         * One leg of the approach, as a dimension line with end ticks and a label.
         *
         * @param side Which side of the rule the label goes: horizontal -1 above, 1 below;
         *   vertical -1 left, 1 right. Left out, a horizontal label goes above a roomy leg
         *   and below a short one, and a vertical label to the right.
         */
        function buildLeg(x1, y1, x2, y2, horizontal, label, title, W, side) {
            const tick = 5;
            const ticks = horizontal
                ? 'M' + x1 + ',' + (y1 - tick) + ' L' + x1 + ',' + (y1 + tick)
                  + ' M' + x2 + ',' + (y2 - tick) + ' L' + x2 + ',' + (y2 + tick)
                : 'M' + (x1 - tick) + ',' + y1 + ' L' + (x1 + tick) + ',' + y1
                  + ' M' + (x2 - tick) + ',' + y2 + ' L' + (x2 + tick) + ',' + y2;

            const F = LEG_FONT;
            const roomy = legRoomy(Math.hypot(x2 - x1, y2 - y1), label);
            let labelX, labelY, anchor;
            if (horizontal) {
                const below = (side != null ? side : (roomy ? -1 : 1)) > 0;
                labelY = (y1 + y2) / 2 + (below ? F * 1.13 : -F * 0.4);
                if (roomy) { labelX = (x1 + x2) / 2; anchor = 'middle'; }
                else {
                    // Out past the corner: the boat sits on this leg's other end.
                    labelX = x1 < x2 ? x2 + F * 0.53 : x2 - F * 0.53;
                    anchor = x1 < x2 ? 'start' : 'end';
                }
            } else {
                const right = (side != null ? side : 1) > 0;
                labelX = right ? x1 + F * 0.53 : x1 - F * 0.53;
                anchor = right ? 'start' : 'end';
                labelY = roomy ? (y1 + y2) / 2 + F * 0.33
                    : (y1 < y2 ? y1 - F * 0.53 : y1 + F * 0.93);
            }
            // Held inside the drawing: a label pushed outside a short leg can run off it.
            const width = label.length * F * 0.6;
            const lead = anchor === 'end' ? width : anchor === 'middle' ? width / 2 : 0;
            const trail = anchor === 'start' ? width : anchor === 'middle' ? width / 2 : 0;
            labelX = Math.min(Math.max(labelX, lead + 3), Math.max(W - trail - 3, lead + 3));

            return {x1: x1, y1: y1, x2: x2, y2: y2, ticks: ticks, label: label, title: title,
                labelX: labelX, labelY: labelY, anchor: anchor, leading: false};
        }

        function legLabelBox(leg) {
            const width = leg.label.length * LEG_FONT * 0.6;
            const left = leg.anchor === 'start' ? leg.labelX
                : leg.anchor === 'end' ? leg.labelX - width : leg.labelX - width / 2;
            return {left: left, right: left + width,
                top: leg.labelY - LEG_FONT * 0.75, bottom: leg.labelY + LEG_FONT * 0.25};
        }

        /**
         * The last word on the two labels not overlapping: when holding a label inside the
         * drawing has pushed it back across the other, the across label slides on along
         * its own leg, towards the line, until it is clear.
         */
        function separateLegLabels(zone, across, towardsLine) {
            const a = legLabelBox(zone), b = legLabelBox(across);
            const gap = 2;
            if (a.right + gap <= b.left || b.right + gap <= a.left
                || a.bottom + gap <= b.top || b.bottom + gap <= a.top) return;
            const shift = towardsLine < 0 ? b.bottom - a.top + gap : a.bottom - b.top + gap;
            across.labelY += (towardsLine < 0 ? -1 : 1) * shift;
        }

        function drawLeg(parts, leg) {
            const colour = leg.leading ? COLOUR.zoneLeg : COLOUR.dimension;
            parts.push('<g><title>' + esc(leg.title) + '</title>'
                + '<line x1="' + leg.x1 + '" y1="' + leg.y1 + '" x2="' + leg.x2 + '" y2="' + leg.y2
                + '" stroke="' + colour + '" stroke-width="1.5" stroke-opacity="0.9"/>'
                + '<path d="' + leg.ticks + '" stroke="' + colour + '" stroke-width="1.5" fill="none"/>'
                + '<text x="' + leg.labelX + '" y="' + leg.labelY + '" text-anchor="' + leg.anchor
                + '" font-size="' + LEG_FONT + '" font-weight="bold" fill="' + colour
                + '" stroke="' + COLOUR.halo + '" stroke-width="4" paint-order="stroke">'
                + esc(leg.label) + '</text></g>');
        }

        /**
         * The lay lines to each end of the line, when shown: for each heading the boat
         * sails its best VMG on - close hauled and at the gybe angle, on each tack - the
         * line through each end that a boat on that heading lays it from. Only those on
         * the pre-start side are drawn: the rest are laid from over the line. Starboard
         * tack is green, port red.
         */
        function drawLaylines(nav, geo, parts, sx, sy, reach) {
            const twd = nav.twd;
            if (!nav.showLaylines || typeof twd !== 'number' || !isFinite(twd)) return;
            // As published, else from the polar, else 45 degrees off the wind either way.
            const angles = RacerDraw.layAngles(nav);
            const beat = angles.beat, gybe = angles.gybe;
            const lineBearing = geo.bearing * Math.PI / 180;
            const headings = [
                {h: twd - beat, colour: COLOUR.stb}, {h: twd + beat, colour: COLOUR.port},
                {h: twd - gybe, colour: COLOUR.stb}, {h: twd + gybe, colour: COLOUR.port},
            ];
            headings.forEach(function (heading) {
                // The heading along the line (towards the port end) and across it
                // (towards the pre-start side).
                const t = heading.h - lineBearing;
                const da = Math.cos(t), dc = -Math.sin(t);
                // Back from the end, the way a boat on this heading comes from.
                if (-dc <= 1e-6) return;
                [0, geo.length].forEach(function (endA) {
                    parts.push('<line x1="' + sx(endA) + '" y1="' + sy(0) + '" x2="' + sx(endA - da * reach)
                        + '" y2="' + sy(-dc * reach) + '" stroke="' + heading.colour
                        + '" stroke-width="1.5" stroke-opacity="0.55" stroke-dasharray="10 6"/>');
                });
            });
        }

        /**
         * The start VMG zone's edges, in radians below the line's extension off each end,
         * as the plugin publishes them, or 60 degrees.
         */
        function zoneAngleOf(nav) {
            return typeof nav.zoneAngle === 'number' && nav.zoneAngle > 0 && nav.zoneAngle <= Math.PI / 2
                ? nav.zoneAngle : Math.PI / 3;
        }

        /** The published legs of the approach, by name. */
        function legsOf(nav) {
            const legs = {};
            const approach = nav.startApproach;
            if (approach && Array.isArray(approach.legs))
                approach.legs.forEach(function (leg) { legs[leg.leg] = leg; });
            return legs;
        }

        /**
         * The depth behind the line the boat sails its along leg and its final leg from:
         * the final leg's own length, so the legs end on the line whatever small
         * difference there is between the plugin's distances and this drawing's flat
         * projection; with no final leg, the line itself after a leg back to it, or else
         * the measuring point's own depth.
         */
        function approachDepth(nav, geo) {
            const legs = legsOf(nav);
            if (legs.toLine) return legs.toLine.distance;
            if (legs.awayFromLine) return 0;
            return geo.point.c;
        }

        /**
         * The approach legs in the line's coordinates, as published: from the measuring
         * point (a, c), back to the depth, along to cornerA, and up to the line.
         */
        function approachPath(nav, geo) {
            const point = geo.point;
            const a = point.a, c = point.c;
            const published = legsOf(nav);
            const away = published.awayFromLine, along = published.alongLine;
            const toZone = along ? along.distance : 0;
            const towardsStb = !!along && along.towards === 'stb';
            return {
                a: a, c: c,
                ocs: nav.startApproach ? !!nav.startApproach.ocs : c < 0,
                retreat: away ? away.distance : 0,
                depth: approachDepth(nav, geo),
                toZone: toZone,
                towardsStb: towardsStb,
                cornerA: toZone > 0 ? (towardsStb ? a - toZone : a + toZone) : a,
                across: published.toLine,
            };
        }

        /**
         * The approach the time to line is computed over, as the plugin publishes it in
         * navigation.racing.startApproach, drawn as dimension lines from the point of the
         * hull it is measured from - a distance to be made good, not a course to steer -
         * plus where the boat reaches along them at the gun: back away from the line,
         * along it into the start VMG zone, then up to the line.
         */
        function buildApproach(nav, geo, sx, sy, scale, W) {
            const path = approachPath(nav, geo);
            const a = path.a, c = path.c, depth = path.depth, cornerA = path.cornerA;
            const retreat = path.retreat, toZone = path.toZone, towardsStb = path.towardsStb;
            const across = path.across, ocs = path.ocs;

            const parallelName = towardsStb ? 'toStbEnd' : 'toPortEnd';
            const parallel = effectiveVmg(nav, nav.effVmgAlongLine, parallelName, geo.bearing);
            const normal = effectiveVmg(nav, nav.effVmgToLine, 'toCourseSide', geo.bearing);
            const awayVmg = retreat > 0 ? effectiveVmg(nav, nav.effVmgAwayFromLine, 'fromCourseSide', geo.bearing) : 0;

            // The legs in the order they are sailed, each with the VMG it is divided by.
            const legs = [], walk = [];
            if (retreat > 0) {
                legs.push(buildLeg(sx(a), sy(c), sx(a), sy(depth), false, Math.round(retreat) + 'm',
                    ocs ? 'Back behind the line' : 'Back from the line', W, undefined));
                walk.push({from: [a, c], to: [a, depth], vmg: awayVmg});
            }
            const zoneLabel = Math.round(toZone) + 'm';
            const acrossLabel = Math.round(across ? across.distance : Math.abs(depth)) + 'm';
            const towardsBoat = toZone > 0 ? Math.sign(sx(a) - sx(cornerA)) : 0;
            const towardsLine = depth !== 0 ? Math.sign(sy(0) - sy(depth)) : 0;
            const zoneShort = !legRoomy(Math.abs(sx(a) - sx(cornerA)), zoneLabel);
            const acrossShort = !legRoomy(Math.abs(sy(0) - sy(depth)), acrossLabel);
            const zoneSide = towardsLine === 0 ? undefined
                : zoneShort && acrossShort ? towardsLine : -towardsLine;
            const acrossSide = towardsBoat === 0 ? undefined : -towardsBoat;
            let zoneLeg = null, acrossLeg = null;
            if (toZone > 0) {
                zoneLeg = buildLeg(sx(a), sy(depth), sx(cornerA), sy(depth), true, zoneLabel,
                    'Best VMG to the start VMG zone', W, zoneSide);
                legs.push(zoneLeg);
                walk.push({from: [a, depth], to: [cornerA, depth], vmg: parallel});
            }
            if (across && depth > 0) {
                acrossLeg = buildLeg(sx(cornerA), sy(depth), sx(cornerA), sy(0), false, acrossLabel,
                    'Best VMG to the line', W, acrossSide);
                legs.push(acrossLeg);
                walk.push({from: [cornerA, depth], to: [cornerA, 0], vmg: normal});
            }
            // Every leg with another after it leads; it is drawn in its own shade.
            for (let i = 0; i < legs.length - 1; i++) legs[i].leading = true;
            if (zoneLeg && acrossLeg) separateLegLabels(zoneLeg, acrossLeg, towardsLine);

            // Where the boat reaches at the gun, walking those legs at those VMGs.
            // A leg with no VMG behind it costs no time, as computeTimeToLine has it.
            let gun = null;
            const tts = nav.timeToStart;
            if (nav.timerRunning && tts != null && tts > 0) {
                let left = tts, at = [a, c], ok = true;
                for (const leg of walk) {
                    const length = Math.hypot(leg.to[0] - leg.from[0], leg.to[1] - leg.from[1]);
                    if (length === 0 || !(leg.vmg > 0)) { at = leg.to; continue; }
                    const time = length / leg.vmg;
                    if (left <= time) {
                        const f = leg.vmg * left / length;
                        at = [leg.from[0] + (leg.to[0] - leg.from[0]) * f, leg.from[1] + (leg.to[1] - leg.from[1]) * f];
                        left = 0;
                        break;
                    }
                    left -= time;
                    at = leg.to;
                }
                if (left > 0) {
                    // Past the line at the gun: run on over it, across, by the remaining time.
                    if (normal > 0) at = [at[0], -Math.min(normal * left, 400 / Math.max(scale, 1e-6))];
                    else ok = false;
                }
                if (ok) gun = {x: sx(at[0]), y: sy(at[1])};
            }
            return {legs: legs, gun: gun};
        }

        function render(nav) {
            if (!svg) return;
            COLOUR = RacerDraw.themed(BASE_COLOUR);
            const box = svg.getBoundingClientRect();
            const aspect = box.height > 0 ? box.width / box.height : MIN_WIDTH / VB_HEIGHT;
            // At least VB_HEIGHT high and MIN_WIDTH wide, so the labels keep their size in a
            // tall box as in a wide one; clamped so an extreme aspect cannot make a sliver.
            const clamped = Math.min(Math.max(aspect, 0.3), 4);
            const W = Math.round(Math.max(VB_HEIGHT * clamped, MIN_WIDTH));
            H = Math.round(W / clamped);
            svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);

            // The plugin nulls the length when the line is lost, while the end positions
            // keep their last values, so the length is what says there is a line.
            const geo = nav.lineLength == null ? null
                : lineGeometry(nav.port, nav.stb, nav.position);
            if (geo && geo.boat) geo.point = measuringPoint(nav, geo);
            watchGun(nav, geo);
            if (!geo) {
                frame = frameKey = null;
                svg.innerHTML = '<text x="' + (W / 2) + '" y="' + (H / 2)
                    + '" text-anchor="middle" fill="' + COLOUR.guide
                    + '" font-size="16">No start line set</text>';
                return;
            }

            const f = updateFrame(nav, geo, W);
            const scale = f.scale;
            const sx = function (a) { return W / 2 - (a - f.midA) * scale; };
            const sy = function (c) { return centreY() + (c - f.midC) * scale; };
            const portX = sx(geo.length), stbX = sx(0), lineY = sy(0);
            const boat = geo.boat;
            // Over the line, as the plugin has it: any point of the hull on the course side.
            const ocs = boat ? (nav.startApproach ? !!nav.startApproach.ocs : geo.point.c < 0) : false;
            const parts = [];

            // The wind, against the line's own orientation: with the line drawn flat, the
            // arrow's angle is its angle to the line.
            // The current, as a blue arrow beside it, the way it flows.
            const toScreen = function (bearing) { return screenVector(bearing, geo.bearing); };
            if (nav.twd != null) {
                const off = (((nav.twd * 180 / Math.PI) - geo.bearing) % 360 + 360) % 360;
                parts.push(RacerDraw.windArrow(W - 40, 38, nav.twd, toScreen, nav.tws,
                    (off > 180 ? 360 - off : off).toFixed(0) + '° to the line'));
            }
            parts.push(RacerDraw.setArrow(W - 40, 105, nav.current, toScreen));

            // The length and heading label first of all: it is context for the line, not
            // part of the approach, so anything that overlaps it wins.
            const length = geo.length;
            const lineBearing = nav.lineBearing != null
                ? (nav.lineBearing * 180 / Math.PI + 360) % 360 : geo.bearing;
            // The heading worth reporting is the one sailed to cross the line: ninety
            // degrees clockwise of the line bearing, always straight up in this view -
            // which the trailing arrow says, so no separate arrowhead is needed.
            const startBearing = (lineBearing + 90) % 360;
            const label = Math.round(length) + 'm · '
                + startBearing.toFixed(0).padStart(3, '0') + '°T↑';
            const font = Math.min(LABEL_FONT, (W - 8) / (label.length * 0.51));
            const half = label.length * font * 0.51 / 2;
            // Centred on the line but held inside the drawing: the line can sit well off
            // centre, and the label is often wider than the line itself.
            const labelX = Math.min(Math.max((portX + stbX) / 2, half + 4), W - half - 4);
            parts.push('<text x="' + labelX + '" y="' + (lineY - font * 0.5) + '" text-anchor="middle"'
                + ' font-size="' + font + '" fill="' + COLOUR.label + '" stroke="' + COLOUR.halo
                + '" stroke-width="8" paint-order="stroke">' + esc(label) + '</text>');

            let approach = null;
            if (boat) {
                // The start VMG zone: the line's extensions and the zone's edge off each
                // end, on the pre-start side only. They decide where the approach turns, so
                // they sit under it.
                const reach = (W + H) / Math.max(scale, 1e-6);
                const guide = function (a1, c1, a2, c2) {
                    parts.push('<line x1="' + sx(a1) + '" y1="' + sy(c1) + '" x2="' + sx(a2)
                        + '" y2="' + sy(c2) + '" stroke="' + COLOUR.guide
                        + '" stroke-width="1.2" stroke-opacity="0.6" stroke-dasharray="4 5"/>');
                };
                drawLaylines(nav, geo, parts, sx, sy, reach);
                guide(0, 0, -reach, 0);
                guide(geo.length, 0, geo.length + reach, 0);
                const theta = zoneAngleOf(nav);
                guide(0, 0, -reach * Math.cos(theta), reach * Math.sin(theta));
                guide(geo.length, 0, geo.length + reach * Math.cos(theta), reach * Math.sin(theta));

                approach = buildApproach(nav, geo, sx, sy, scale, W);

                // The hull, solid at true scale with a minimum size. Drawn larger than true,
                // it grows about the point the approach is measured from, which stays where
                // it truly is: that point is what decides whether you are over. Drawn after
                // the course, over it.
                const heading = nav.headingTrue != null ? nav.headingTrue : nav.cog;
                const hv = heading != null ? screenVector(heading, geo.bearing) : {x: 0, y: -1};
                const px = -hv.y, py = hv.x;
                const hullSpec = nav.startApproach && nav.startApproach.hull;
                const beamRatio = hullSpec && hullSpec.length > 0 && hullSpec.beam > 0
                    ? hullSpec.beam / hullSpec.length : HULL_BEAM_RATIO;
                const hull = Math.max(boatReach(nav) * scale, MIN_HULL_DISPLAY_UNITS);
                const anchor = hullVertex(geo.point.point, hull, beamRatio);
                const mx = sx(geo.point.a), my = sy(geo.point.c);
                const cx = mx - hv.x * anchor.fwd - px * anchor.stbd;
                const cy = my - hv.y * anchor.fwd - py * anchor.stbd;
                const at = function (fwd, stbd) {
                    return (cx + hv.x * fwd + px * stbd).toFixed(1) + ','
                        + (cy + hv.y * fwd + py * stbd).toFixed(1);
                };

                // The current course from the drawn CCRP, under the hull, run out to where
                // the boat gets to at the gun.
                const bx = cx, by = cy;
                let courseLabel = null;
                if (nav.cog != null) {
                    const v = screenVector(nav.cog, geo.bearing);
                    const running = nav.timerRunning && nav.timeToStart > 0;
                    let len = null;
                    if (running) {
                        if (nav.sog != null) {
                            // Clamped past the corner of the viewBox: a long countdown
                            // runs well off the drawing and is clipped there anyway.
                            len = Math.min(nav.sog * nav.timeToStart * scale, 600);
                            courseLabel = LEGEND_CURRENT;
                        }
                    } else {
                        len = 40;
                        courseLabel = LEGEND_STUB;
                    }
                    if (len != null) {
                        parts.push('<line x1="' + bx.toFixed(1) + '" y1="' + by.toFixed(1)
                            + '" x2="' + (bx + v.x * len).toFixed(1) + '" y2="' + (by + v.y * len).toFixed(1)
                            + '" stroke="' + COLOUR.boat + '" stroke-width="6" stroke-opacity="0.55"'
                            + ' stroke-linecap="round"><title>' + esc(courseLabel) + '</title></line>');
                    }
                }

                const tip = ['SOG ' + formatKnots(nav.sog) + '  COG ' + formatBearing(nav.cog)];
                if (courseLabel) tip.push(courseLabel);
                parts.push('<path d="' + hullPath(at, hull, beamRatio) + '" fill="'
                    + (ocs ? COLOUR.ocs : COLOUR.boat) + '">'
                    + '<title>' + esc(tip.join('\n')) + '</title></path>');
            }

            // The line itself, over everything closing on it: red when over, green once a
            // clean start has been made.
            const lineColour = startedClean ? COLOUR.lineStarted
                : ocs ? COLOUR.lineOcs : COLOUR.line;
            parts.push('<line x1="' + portX + '" y1="' + lineY + '" x2="' + stbX + '" y2="' + lineY
                + '" stroke="' + lineColour + '" stroke-width="4" stroke-dasharray="10 8"/>');

            // Both ends stand for a 10m object, exaggerated so they stay legible.
            const endSize = Math.min(Math.max(END_METRES * scale * END_EXAGGERATION, 12), END_SIZE_MAX);
            const k = endSize / 24;
            parts.push('<circle cx="' + portX + '" cy="' + lineY + '" r="' + (endSize * 0.29)
                + '" fill="' + COLOUR.port + '" stroke="' + COLOUR.halo + '"/>');
            parts.push('<polygon points="' + (stbX - 13 * k) + ',' + (lineY - 4 * k) + ' '
                + (stbX + 11 * k) + ',' + (lineY - 4 * k) + ' ' + (stbX + 9 * k) + ',' + (lineY + 4 * k)
                + ' ' + (stbX - 7 * k) + ',' + (lineY + 4 * k) + '" fill="' + COLOUR.stb
                + '" stroke="' + COLOUR.halo + '"/>');
            parts.push('<rect x="' + (stbX - 3 * k) + '" y="' + (lineY - 10 * k) + '" width="' + (9 * k)
                + '" height="' + (6 * k) + '" fill="' + COLOUR.stb + '" stroke="' + COLOUR.halo + '"/>');

            // The approach legs and the gun mark last, so the distances stay readable over
            // the boat, which is exactly where they run as it closes on the line.
            if (approach) {
                approach.legs.forEach(function (leg) { drawLeg(parts, leg); });
                if (approach.gun) {
                    parts.push('<circle cx="' + approach.gun.x.toFixed(1) + '" cy="'
                        + approach.gun.y.toFixed(1) + '" r="5" fill="' + COLOUR.halo
                        + '" stroke="' + COLOUR.dimension + '" stroke-width="2.5"><title>Where you'
                        + ' reach at the gun, sailing these legs at these VMGs</title></circle>');
                }
            }

            svg.innerHTML = parts.join('');
        }

        return {render: render};
    }

    global.RacerLineView = {create: create};
})(window);
