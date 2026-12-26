// tests/racer-access.test.js
/* global describe, test, expect */
'use strict';

// Who may use the endpoints behind the webapp's pages.

const ENDPOINTS = ['/angles', '/course', '/settings', '/vmg'];

function registered(withAccess) {
    const routes = [];
    const registrar = (level) => ({get: (path) => { routes.push([path, level]); }});
    const router = {...registrar('admin'), ...(withAccess && {access: registrar})};
    require('../index')({debug: () => {}, error: () => {}, handleMessage: () => {}}).registerWithRouter(router);
    return routes.sort();
}

describe('the endpoints for the webapp', () => {
    test('are open to whoever may read', () => {
        expect(registered(true)).toEqual(ENDPOINTS.map(path => [path, 'readonly']));
    });

    test('are still there on a server that can only keep them for admins', () => {
        expect(registered(false)).toEqual(ENDPOINTS.map(path => [path, 'admin']));
    });
});
