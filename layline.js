// layline.js: the distance and time to the lay lines into the mark being sailed to.
'use strict';

// Speeds below this, m/s, are not worth a time or a direction.
const MIN_SPEED = 0.1;
// How finely the sailing angles are searched for one that lays the mark, radians.
const SEARCH_STEP = 5 * Math.PI / 180;

/**
 * The lay lines into a mark, as the Signal K spec has them:
 * - `layline`: the lay line crossing the current course, i.e. the one on the other tack,
 *   reached by sailing on at the current COG and SOG;
 * - `oppositeLayline`: the lay line parallel to the current course, i.e. the one on this
 *   tack, reached by tacking (or gybing) now and sailing the other tack.
 *
 * The lay lines are close hauled when the mark is upwind of abeam, and at the gybe angle
 * when it is downwind of abeam. Inside them, the mark is within the beat (or gybe) angle of
 * the wind; beyond them, the boat has overstood one of them. Each runs back from the mark,
 * the way a boat on that heading comes from. The tack is the one the boat is on through the
 * water: the COG with the current taken off, or the heading when it is hardly moving.
 *
 * A current sets the boat off its heading, so with one known the lay lines run along the
 * courses made good over the ground on each tack: the heading at the target speed through the
 * water, plus the current. The boat's own course needs no correction, as the COG and SOG have
 * the current in them already. Without a target speed, the boat is taken to keep the speed
 * through the water it has now. Without a current, the lay lines are at the headings
 * themselves. Leeway, when given, is made on top of either angle, to leeward.
 *
 * A distance is along the course sailed to the lay line: negative when the boat is already
 * past it (overstood), by the distance back along that course. Null when the course never
 * reaches it (heading away, or parallel), or reaches it only beyond the mark, where it is no
 * longer a lay line. A time is the distance at the speed over the ground, null below 0.1 m/s.
 *
 * A mark outside the lay lines can be sailed straight to, whether on a reach or having
 * overstood, which the boat's position alone can't tell apart: `state` says so. That takes a
 * heading between the beat and gybe angles that makes good the bearing to it over the ground,
 * which in a strong current there may not be.
 *
 * @param {object} options All angles in radians true, distances in metres, speeds m/s.
 * @param {number} options.bearing Bearing from the boat to the mark.
 * @param {number} options.distance Distance from the boat to the mark.
 * @param {number} options.cog
 * @param {number} options.sog
 * @param {number} options.twd
 * @param {number} options.beatAngle Off the wind, only its size counts.
 * @param {number} options.gybeAngle Off the wind, only its size counts.
 * @param {?{set: number, drift: number}} [options.current] The way it flows, and how fast.
 * @param {?number} [options.headingTrue]
 * @param {number} [options.leeway] The angle made to leeward of the heading, only its size
 *   counts. Leave it out when the beat and gybe angles have it in them already.
 * @param {?function(number): ?number} [options.speedAt] Target speed through the water at a
 *   TWA in radians (unsigned).
 * @returns {?{leg: string, tack: ?string, state: ?string,
 *   courses: {starboard: ?number, port: ?number},
 *   layline: {distance: ?number, time: ?number},
 *   oppositeLayline: {distance: ?number, time: ?number},
 *   timeToMark: ?number}} `leg` is 'beat' or 'run'; `tack`
 *   the one the boat is on, null when adrift with no heading to tell; `courses` the course
 *   over the ground on each tack that the lay lines run along, null when there are none.
 *   `state` is 'beat' or 'run' when the mark has to be tacked or gybed for, 'laying' when it
 *   can be laid on this tack, 'tackToLay' or 'gybeToLay' when it can on the other,
 *   'unreachable' when the current is too strong to make it good at all, and null when there
 *   is no telling. `timeToMark` is the time to sail to the mark: on to the lay line and up it
 *   on the other tack; straight there at the speed closing on it now while 'laying' it; or
 *   straight there from now on the other tack, at its target speed. It counts nothing for the
 *   tack itself. Null when not closing on it. Null without all the inputs.
 */
function laylines({bearing, distance, cog, sog, twd, beatAngle, gybeAngle,
                      current = null, headingTrue = null, leeway = 0, speedAt = null}) {
    if (![bearing, distance, cog, sog, twd, beatAngle, gybeAngle].every(Number.isFinite))
        return null;
    const signed = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const offMark = Math.abs(signed(twd - bearing));
    const beat = Math.abs(beatAngle), gybe = Math.abs(gybeAngle);
    const leg = offMark <= Math.PI / 2 ? 'beat' : 'run';
    const angle = leg === 'beat' ? beat : gybe;

    // East/north, the boat at the origin.
    const unit = (h) => ({x: Math.sin(h), y: Math.cos(h)});
    const cross = (a, b) => a.x * b.y - a.y * b.x;
    const dot = (a, b) => a.x * b.x + a.y * b.y;
    const mark = {x: distance * Math.sin(bearing), y: distance * Math.cos(bearing)};
    const add = (a, b) => ({x: a.x + b.x, y: a.y + b.y});
    const times = (v, k) => ({x: v.x * k, y: v.y * k});

    // The current, and the boat's own movement through the water without it.
    const flow = Number.isFinite(current?.set) && Number.isFinite(current?.drift)
        ? times(unit(current.set), current.drift) : {x: 0, y: 0};
    const water = add(times(unit(cog), sog), times(flow, -1));
    const waterSpeed = Math.hypot(water.x, water.y);
    const flowing = flow.x !== 0 || flow.y !== 0;
    const targetAt = (twa) => {
        const target = speedAt ? speedAt(twa) : null;
        return Number.isFinite(target) && target > 0 ? target : null;
    };
    const speed = targetAt(angle) ?? waterSpeed;

    const none = () => ({distance: null, time: null});
    const without = (tack, state) => ({leg, tack, state, courses: {starboard: null, port: null},
        layline: none(), oppositeLayline: none(), timeToMark: null});

    // The tack: starboard with the wind on the starboard side. Hardly moving through the
    // water, only the heading tells: the COG is then the current's.
    let heading = cog;
    if (waterSpeed >= MIN_SPEED) heading = flowing ? Math.atan2(water.x, water.y) : cog;
    else if (Number.isFinite(headingTrue)) heading = headingTrue;
    else if (flowing) heading = null;
    const tack = heading === null ? null : signed(twd - heading) >= 0 ? 'starboard' : 'port';
    // Set by the current, with no speed to set against it.
    if (flowing && speed < MIN_SPEED)
        return without(tack, null);

    // What is made good over the ground at a TWA on a tack: starboard sails twd - angle. At
    // rest without a current only the direction counts, so any speed will do.
    const still = speed < MIN_SPEED;
    const slide = Number.isFinite(leeway) ? Math.abs(leeway) : 0;
    const madeGood = (side, twa, stw) => {
        // Leeway goes away from the wind, so no further than dead downwind.
        const off = Math.max(twa, Math.min(twa + slide, Math.PI));
        return add(times(unit(side === 'starboard' ? twd - off : twd + off), still ? 1 : stw), flow);
    };
    const made = {starboard: madeGood('starboard', angle, speed), port: madeGood('port', angle, speed)};

    // Whether a tack can sail straight to the mark: at some angle from close hauled to the
    // gybe angle, what it makes good points at the mark. How fast it closes on it, or null.
    const lays = (side) => {
        const to = unit(bearing);
        const steps = Math.max(1, Math.ceil((gybe - beat) / SEARCH_STEP));
        let last = null;
        for (let i = 0; i <= steps; i++) {
            const twa = beat + (gybe - beat) * i / steps;
            const v = madeGood(side, twa, targetAt(twa) ?? speed);
            const off = cross(v, to), closing = dot(v, to);
            if (Math.abs(off) < 1e-6 && closing > 0)
                return closing;
            // From one side of the mark to the other since the last angle.
            if (last && last.off * off < 0) {
                const between = last.closing + (closing - last.closing) * last.off / (last.off - off);
                if (between > 0)
                    return between;
            }
            last = {off, closing};
        }
        return null;
    };

    // The two tacks open upwind on a beat, starboard to the left, and downwind on a run. Set
    // back by more than they make good, they open the other way: there are no lay lines.
    const turn = cross(made.starboard, made.port) * (leg === 'beat' ? -1 : 1);
    // Inside the lay lines, it takes some of both tacks to make good the mark: so long on each,
    // in seconds unless at rest.
    const across = cross(made.starboard, made.port);
    const onStarboard = cross(mark, made.port) / across, onPort = cross(made.starboard, mark) / across;
    const inside = turn > 1e-9 && onStarboard > 0 && onPort > 0;
    let state = null, timeToMark = null;
    if (inside) {
        state = leg;
        timeToMark = still ? null : onStarboard + onPort;
    } else {
        const laid = {starboard: lays('starboard'), port: lays('port')};
        if (laid.starboard === null && laid.port === null)
            return without(tack, 'unreachable');
        if (tack && laid[tack] !== null) {
            state = 'laying';
            const closing = sog * Math.cos(cog - bearing);
            timeToMark = closing >= MIN_SPEED ? distance / closing : null;
        } else if (tack) {
            state = leg === 'beat' ? 'tackToLay' : 'gybeToLay';
            const closing = laid[tack === 'starboard' ? 'port' : 'starboard'];
            timeToMark = !still && closing >= MIN_SPEED ? distance / closing : null;
        }
    }
    if (turn < -1e-9)
        return {...without(tack, state), timeToMark};

    const direction = (v) => (Math.atan2(v.x, v.y) + 2 * Math.PI) % (2 * Math.PI);
    const courses = {starboard: direction(made.starboard), port: direction(made.port)};
    if (!tack)
        return {...without(tack, state), courses, timeToMark};
    const thisTack = made[tack], otherTack = made[tack === 'starboard' ? 'port' : 'starboard'];
    const otherSpeed = still ? 0 : Math.hypot(otherTack.x, otherTack.y);

    // From the boat along a course to the lay line made by boats arriving at the mark on
    // the heading `lay`, which lies on the side of it that `inside` (a direction back from
    // the mark) points to.
    const toLay = (course, lay, inside) => {
        const across = cross(course, lay);
        if (Math.abs(across) < 1e-9)
            return null;
        const along = cross(mark, lay) / across;
        // Where on the lay line: back from the mark is negative.
        const at = cross(mark, course) / across;
        const side = Math.sign(cross(lay, {x: -mark.x, y: -mark.y}));
        const within = side === 0 || side === Math.sign(cross(lay, inside));
        if (within)
            return along >= 0 && at <= 0 ? along : null;
        // Overstood: by how far back along the course it was crossed.
        return at <= 0 ? -Math.abs(along) : null;
    };
    const back = (v) => ({x: -v.x, y: -v.y});
    const result = (d, speed) => ({
        distance: d,
        time: d !== null && speed >= MIN_SPEED ? d / speed : null,
    });
    // A distance along a course, so its direction has to be a unit vector.
    const ahead = (v) => times(v, 1 / Math.hypot(v.x, v.y));
    // Sailing on, to the lay line on the other tack, from inside the lay lines.
    const layline = result(toLay(unit(cog), ahead(otherTack), back(thisTack)), sog);
    // The way it is being sailed, rather than at the angles it should be, once it leads to the
    // lay line: from there up it to the mark.
    if (inside && layline.time !== null && otherSpeed >= MIN_SPEED)
        timeToMark = layline.time
            + cross(unit(cog), mark) / cross(unit(cog), ahead(otherTack)) / otherSpeed;
    return {
        leg,
        tack,
        state,
        courses,
        layline,
        // Tacking now and sailing the other tack, to the lay line on this one.
        oppositeLayline: result(toLay(ahead(otherTack), ahead(thisTack), back(otherTack)), otherSpeed),
        timeToMark,
    };
}

module.exports = {laylines};
