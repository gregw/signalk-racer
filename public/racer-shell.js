/*
 * The webapp as one page, so full screen holds from page to page: browsers leave full screen
 * whenever the page changes, and only a tap can go back into it.
 *
 * index.html is the shell: the menu, and an iframe that each page is shown in, named in the
 * hash (index.html#start). A page opened on its own is moved into the shell. In the shell, a
 * page's links to the other pages change the shell's hash, so the back button works, and its
 * Racer link goes back to the menu.
 *
 * Each page's menu, top right, is the same everywhere: Racer, back to the menu, then every page,
 * the current one in bold rather than a link. It is built here into the page's .racer-nav,
 * before anything the page puts there itself (the course page's columns menu).
 *
 * Every page has the full screen button at the very top right: at the end of its menu (or of
 * the menu page's h1). In a page shown in the shell, it puts the shell into full screen. It is
 * left out where the browser has no full screen (an iPhone).
 */
(function (global) {
    'use strict';

    // In the order of the menu page's buttons.
    const MENU = [['course', 'Course'], ['start', 'Start'], ['laylines', 'Lays'], ['vmg', 'VMG']];
    const PAGES = MENU.map(entry => entry[0]);
    const file = global.location.pathname.split('/').pop() || 'index.html';
    const name = file.replace(/\.html$/, '');
    const isShell = name === 'index' || file === '';

    // The shell this page is shown in, if any: not when embedded by something else.
    let shell = null;
    try {
        if (global.parent !== global && global.parent.RacerShell) shell = global.parent.RacerShell;
    } catch (e) { /* framed by another origin */ }

    // A page opened on its own moves into the shell. Its scripts may still run once before it
    // goes: they can check RacerShell.leaving.
    if (!isShell && !shell && global.top === global && PAGES.includes(name)) {
        global.RacerShell = {leaving: true};
        global.location.replace('index.html#' + name);
        return;
    }

    // The document that goes full screen: the shell's when in it.
    const top = shell ? global.parent : global;
    const root = top.document.documentElement;
    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    const current = () => top.document.fullscreenElement || top.document.webkitFullscreenElement;

    function buildMenu() {
        const nav = document.querySelector('.racer-nav');
        if (!nav) return;
        const pages = document.createElement('span');
        pages.className = 'pages';
        pages.innerHTML = '<a href="index.html">Racer</a> : ' + MENU.map(([page, label]) => page === name
            ? `<b class="current" aria-current="page" data-label="${label}">${label}</b>`
            : `<a href="${page}.html" data-label="${label}">${label}</a>`).join(' &middot; ');
        nav.prepend(pages);
    }

    function addButton() {
        if (!request) return;
        const header = document.querySelector('.racer-nav, body > h1');
        if (!header) return;
        const button = document.createElement('button');
        button.id = 'fullscreen';
        button.type = 'button';
        button.innerHTML =
            '<svg class="enter" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6"/></svg>' +
            '<svg class="exit" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 3v6H3M21 9h-6V3M15 21v-6h6M3 15h6v6"/></svg>';
        button.addEventListener('click', function () {
            if (current()) (top.document.exitFullscreen || top.document.webkitExitFullscreen).call(top.document);
            else request.call(root);
        });
        const update = () => {
            const on = !!current();
            button.classList.toggle('is-fullscreen', on);
            button.title = on ? 'Leave full screen' : 'Full screen';
        };
        top.document.addEventListener('fullscreenchange', update);
        top.document.addEventListener('webkitfullscreenchange', update);
        update();

        // Last in the menu, or at the right of the menu page's title.
        if (header.classList.contains('racer-nav')) {
            header.appendChild(button);
        } else {
            header.classList.add('with-fullscreen-header');
            header.appendChild(button);
        }
    }

    // In the shell, links to the webapp's pages go through its hash: from the menu, and from
    // the page shown.
    function followLinks() {
        const target = isShell ? global.RacerShell : shell;
        if (!target) return;
        document.addEventListener('click', function (event) {
            const link = event.target.closest && event.target.closest('a[href]');
            if (!link || link.target === '_blank' || event.defaultPrevented) return;
            const match = /^([a-z]+)\.html$/.exec(link.getAttribute('href'));
            if (!match || (match[1] !== 'index' && !PAGES.includes(match[1]))) return;
            event.preventDefault();
            target.go(match[1] === 'index' ? '' : match[1]);
        });
    }

    // The shell itself: the menu, or a page in the iframe.
    function runShell() {
        const frame = document.getElementById('page');
        const title = document.title;
        let shown = null;

        function route() {
            const page = decodeURIComponent(global.location.hash.slice(1));
            const show = PAGES.includes(page) ? page : null;
            document.body.classList.toggle('framed', !!show);
            frame.hidden = !show;
            if (show === shown) return;
            shown = show;
            // Replaced rather than navigated, so only the hash is in the history. The menu
            // unloads the page, closing its connections.
            frame.contentWindow.location.replace(show ? show + '.html' : 'about:blank');
            if (!show) document.title = title;
        }

        frame.addEventListener('load', function () {
            try {
                if (shown) document.title = frame.contentDocument.title;
            } catch (e) { /* not ours */ }
        });
        global.addEventListener('hashchange', route);
        route();
    }

    if (isShell)
        global.RacerShell = {
            go: function (page) { global.location.hash = page; },
            PAGES: PAGES,
        };

    function ready() {
        buildMenu();
        addButton();
        followLinks();
        if (isShell) runShell();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
    else ready();
})(window);
