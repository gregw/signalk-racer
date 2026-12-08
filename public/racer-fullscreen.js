/*
 * The full screen button, at the very top right of each page: the browser's location and tab
 * bars take height the drawings need. It goes at the end of the page's header (the .nav, or
 * the h1), and is left out where the browser has no full screen (an iPhone). Navigating to
 * another page leaves full screen, as browsers do.
 */
(function () {
    'use strict';

    const root = document.documentElement;
    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!request) return;

    const current = () => document.fullscreenElement || document.webkitFullscreenElement;

    function add() {
        const header = document.querySelector('.nav, body > h1');
        if (!header) return;
        const button = document.createElement('button');
        button.id = 'fullscreen';
        button.type = 'button';
        button.innerHTML =
            '<svg class="enter" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6"/></svg>' +
            '<svg class="exit" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 3v6H3M21 9h-6V3M15 21v-6h6M3 15h6v6"/></svg>';
        button.addEventListener('click', function () {
            if (current()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
            else request.call(root);
        });
        const update = () => { button.title = current() ? 'Leave full screen' : 'Full screen'; };
        document.addEventListener('fullscreenchange', update);
        document.addEventListener('webkitfullscreenchange', update);
        update();

        // Beside the page links when there are some, else at the right of the header.
        const links = header.children.length > 1 ? header.lastElementChild : null;
        if (links) {
            links.classList.add('with-fullscreen');
            links.appendChild(button);
        } else {
            header.classList.add('with-fullscreen-header');
            header.appendChild(button);
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add);
    else add();
})();
