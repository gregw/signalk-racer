// tests/racer-course-page.test.js
/* global describe, test, expect */
'use strict';

// The COURSE page's own script, run against a stand-in for the page.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function openPage() {
    const elements = {};
    const element = () => ({
        innerHTML: '', textContent: '', value: '', checked: true, style: {}, dataset: {}, options: [],
        classList: {add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false},
        appendChild: () => {}, addEventListener: () => {}, setAttribute: () => {},
        querySelector: () => element(), querySelectorAll: () => [],
        getBoundingClientRect: () => ({width: 800, height: 600, top: 0, bottom: 600}),
        parentElement: {clientWidth: 800, clientHeight: 600}, scrollWidth: 700, scrollHeight: 500,
    });
    const context = {
        console, setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0,
        // Never answers: the tests give the page its data.
        fetch: () => new Promise(() => {}),
        localStorage: {getItem: () => null, setItem: () => {}},
        location: {search: '', origin: ''},
        addEventListener: () => {}, matchMedia: () => ({matches: false, addEventListener: () => {}}),
        getComputedStyle: () => ({getPropertyValue: () => '', fontSize: '16px'}),
        requestAnimationFrame: () => 0, innerWidth: 800, innerHeight: 600,
        ResizeObserver: class { observe() {} },
        document: {
            documentElement: element(), body: element(), createElement: element,
            getElementById: (id) => (elements[id] ??= element()),
            querySelector: () => element(), querySelectorAll: () => [], addEventListener: () => {},
        },
    };
    context.window = context;
    vm.createContext(context);
    const html = fs.readFileSync(path.join(__dirname, '../public/course.html'), 'utf8');
    for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g))
        vm.runInContext(script, context);
    return {render: context.render, rows: () => elements.rows.innerHTML};
}

const course = (name) => ({
    routes: [], activeId: null, routeId: 'r', liveTwd: null, liveTws: null, current: null,
    route: {name: 'Race', active: false, reverse: false, totals: null, remaining: null,
        rows: [{index: 0, name, status: null, moved: null}]},
});

describe('a waypoint\'s name on the course page', () => {
    test('is shown as it is written, not run as part of the page', () => {
        const page = openPage();
        page.render(course('<img src=x onerror="alert(1)"> & co'));
        expect(page.rows()).not.toContain('<img');
        expect(page.rows()).toContain('&lt;img src=x onerror="alert(1)"&gt; &amp; co');
    });

    test('is "unnamed" without one', () => {
        const page = openPage();
        page.render(course(null));
        expect(page.rows()).toContain('<span class="dim">unnamed</span>');
    });
});
