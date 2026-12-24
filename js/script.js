/*
  e6s - a full screen slide show for e621.net

  Inspired by e621p (https://github.com/SilentDeath1/e621p)
  and redditp (https://github.com/ubershmekel/redditp).

  How the pieces fit together:

    loadPosts()  -> asks e621 for a batch of posts
    addSlide()   -> puts each usable post into the "slides" list
    showSlide()  -> displays one slide and restarts the timer
    nextSlide()  -> picks the next slide (called by timer, keys, buttons, swipes)

  When the last slide is reached, showSlide() calls loadPosts() again.
*/

// Wait until the page is ready, then run everything inside this function.
// Keeping the code in here also avoids creating global variables.
$(function () {
    'use strict';

    // ---------------------------------------------------------------------
    // 1. Configuration
    // ---------------------------------------------------------------------

    const API_URL = 'https://e621.net/posts.json';
    const POST_URL = 'https://e621.net/posts/';
    const FADE_TIME = 1000;          // length of the crossfade, in milliseconds
    const RETRY_DELAY = 1000;        // pause before fetching again after an unusable batch
    const DEFAULT_LIMIT = 5;         // posts per batch if the URL has no ?limit=
    const IMAGE_TYPES = ['jpg', 'jpeg', 'png', 'gif', 'bmp'];
    const VIDEO_TYPES = ['webm'];

    // Options from the address bar, e.g. index.html?tags=wolf&page=3&limit=10
    const urlOptions = new URLSearchParams(window.location.search);
    const searchTags = urlOptions.get('tags') || '';
    const batchSize = urlOptions.get('limit') || DEFAULT_LIMIT;

    // The page to start on. Anything that isn't a number from 1 upwards
    // (missing, empty, 0, text) means page 1.
    const startPage = Math.max(1, parseInt(urlOptions.get('page'), 10) || 1);

    // ---------------------------------------------------------------------
    // 2. State: everything that changes while the slide show runs
    // ---------------------------------------------------------------------

    const slides = [];               // all slides loaded so far
    let activeIndex = -1;            // position of the visible slide, -1 = none yet
    let cursorId = null;             // post ID where the next batch continues
    let isLoading = false;           // true while waiting for e621
    let isAnimating = false;         // true during a crossfade
    let slideTimer = null;           // the running auto-next timer

    // ---------------------------------------------------------------------
    // 3. Settings: the controls in the box, remembered between visits
    // ---------------------------------------------------------------------

    // Small helpers that read the current value straight from the page.
    const showNsfw = () => $('#nsfw').prop('checked');
    const newestFirst = () => $('#descending').prop('checked');
    const autoNext = () => $('#autoNextSlide').prop('checked');
    const secondsPerSlide = () => parseFloat($('#timeToNextSlide').val());

    // Restores a checkbox from the browser's storage and saves it when changed.
    function rememberCheckbox(id) {
        const box = $('#' + id);
        const saved = localStorage.getItem(id);
        if (saved !== null) {
            box.prop('checked', saved === 'true');
        }
        box.on('change', () => localStorage.setItem(id, box.prop('checked')));
    }

    // Does the same for a text field.
    function rememberText(id) {
        const field = $('#' + id);
        const saved = localStorage.getItem(id);
        if (saved !== null) {
            field.val(saved);
        }
        field.on('input', () => localStorage.setItem(id, field.val()));
    }

    // ---------------------------------------------------------------------
    // 4. Loading posts from e621
    // ---------------------------------------------------------------------

    // Builds the address for the next batch of posts.
    function buildRequestUrl() {
        const rating = showNsfw() ? 'rating:e' : 'rating:s';
        const query = new URLSearchParams({
            v2: 'true',              // use version 2 of e621's answer format
            mode: 'extended',        // sort tags by category, so we can find the artist
            tags: (rating + ' ' + searchTags).trim(),
            limit: batchSize
        });

        if (cursorId === null) {
            // First batch: start on the page given in the address bar.
            query.set('page', startPage);
        } else {
            // Later batches: continue where the last one ended.
            // "b123" means posts before ID 123, "a123" means posts after it.
            query.set('page', (newestFirst() ? 'b' : 'a') + cursorId);
        }
        return API_URL + '?' + query;
    }

    // Moves the paging position to the lowest (or highest) post ID seen so far.
    function updateCursor(postId) {
        if (cursorId === null) {
            cursorId = postId;
        } else if (newestFirst()) {
            cursorId = Math.min(cursorId, postId);
        } else {
            cursorId = Math.max(cursorId, postId);
        }
    }

    // Translates a post from e621's format into our own slide format.
    // If e621 changes its format again, this is the main place to update.
    function postToSlide(post) {
        return {
            url: post.files.original.url,   // empty if the post was deleted or is hidden
            title: post.tags.artist.join(', '),
            isNsfw: post.rating !== 's',
            postLink: POST_URL + post.id
        };
    }

    // Downloads one batch of posts and adds them to the slide show.
    async function loadPosts() {
        if (isLoading) {
            return;                  // one request at a time is enough
        }
        isLoading = true;

        try {
            const response = await fetch(buildRequestUrl());
            if (!response.ok) {
                throw new Error('e621 answered with status ' + response.status);
            }
            const posts = await response.json();   // v2 answers with a plain list of posts
            if (!Array.isArray(posts)) {
                throw new Error('e621 answered in an unexpected format');
            }

            posts.forEach(function (post) {
                updateCursor(post.id);
                addSlide(postToSlide(post));
            });

            if (activeIndex === -1) {
                showSlide(findSlide(-1, 1));       // very first slide
            }
            if (posts.length > 0 && isLastSlide()) {
                // There is still nothing to show next, so get another batch.
                setTimeout(loadPosts, RETRY_DELAY);
            } else if (slides.length === 0) {
                showMessage('No posts found');
            }
        } catch (error) {
            console.error('Loading posts failed:', error);
            showMessage('Could not load posts');
        } finally {
            isLoading = false;       // runs after success and after errors
        }
    }

    // Shows a message in the title box, unless a slide is already visible.
    function showMessage(text) {
        if (activeIndex === -1) {
            $('#navboxTitle').text(text);
        }
    }

    // ---------------------------------------------------------------------
    // 5. The list of slides
    // ---------------------------------------------------------------------

    // Returns the file ending of an address, e.g. "jpg".
    function fileType(url) {
        return url.split('.').pop().toLowerCase();
    }

    // Adds a slide to the list and creates its number button.
    function addSlide(slide) {
        if (!slide.url) {
            return;
        }
        slide.isVideo = VIDEO_TYPES.includes(fileType(slide.url));
        if (!slide.isVideo && !IMAGE_TYPES.includes(fileType(slide.url))) {
            console.log('Skipped unsupported file:', slide.url);
            return;
        }

        // Download images ahead of time so they appear without delay.
        if (!slide.isVideo) {
            new Image().src = slide.url;
        }

        const index = slides.length;
        slides.push(slide);

        slide.button = $('<a>')
            .addClass('numberButton')
            .toggleClass('over18', slide.isNsfw)
            .attr('title', slide.title)
            .text(index + 1)
            .on('click', () => showSlide(index));
        $('<li>').append(slide.button).appendTo('#allNumberButtons');
    }

    // Looks for a slide we may show, beginning next to "start".
    // step is 1 to search forwards and -1 to search backwards.
    // Returns -1 if there is none.
    function findSlide(start, step) {
        for (let i = start + step; i >= 0 && i < slides.length; i += step) {
            if (showNsfw() || !slides[i].isNsfw) {
                return i;
            }
        }
        return -1;
    }

    function isLastSlide() {
        return findSlide(activeIndex, 1) === -1;
    }

    // ---------------------------------------------------------------------
    // 6. Showing slides
    // ---------------------------------------------------------------------

    function nextSlide() {
        let index = findSlide(activeIndex, 1);
        if (index === -1 && !isLoading) {
            index = findSlide(-1, 1);              // the end: back to the start
        }
        showSlide(index);
    }

    function previousSlide() {
        showSlide(findSlide(activeIndex, -1));
    }

    // Starts the countdown to the next slide from zero.
    function restartTimer() {
        clearTimeout(slideTimer);
        const seconds = secondsPerSlide();
        if (autoNext() && seconds > 0) {
            slideTimer = setTimeout(nextSlide, seconds * 1000);
        }
    }

    // Displays the slide at the given position in the list.
    function showSlide(index) {
        restartTimer();

        const slide = slides[index];
        if (!slide || index === activeIndex || isAnimating) {
            return;
        }

        updateInfo(slide);
        crossfadeTo(slide);
        activeIndex = index;

        if (isLastSlide()) {
            loadPosts();
        }
    }

    // Updates the title, the links and the highlighted number button.
    function updateInfo(slide) {
        $('#navboxTitle').text(slide.title);
        $('#navboxLink').attr({ href: slide.url, title: slide.title });
        $('#navboxCommentsLink').attr('href', slide.postLink);

        $('.numberButton.active').removeClass('active');
        slide.button.addClass('active');
    }

    // Creates the element that fills the screen: a video or an image.
    function createSlideElement(slide) {
        const element = $('<div>');
        if (slide.isVideo) {
            $('<video autoplay controls>')
                .attr('src', slide.url)
                .css({ width: '100%', height: '100%' })
                .on('ended', () => { if (autoNext()) { nextSlide(); } })
                .appendTo(element);
        } else {
            // "contain" fits the whole image on screen without cropping it.
            element.css('background', 'url("' + slide.url + '") center / contain no-repeat');
        }
        return element;
    }

    // Fades the new slide in while the old one fades out.
    function crossfadeTo(slide) {
        isAnimating = true;
        const oldElement = $('#pictureSlider').children();

        createSlideElement(slide)
            .hide()
            .prependTo('#pictureSlider')
            .fadeIn(FADE_TIME);

        oldElement.fadeOut(FADE_TIME, function () {
            oldElement.remove();
            isAnimating = false;
        });
    }

    // ---------------------------------------------------------------------
    // 7. Controls: buttons, keyboard and touch
    // ---------------------------------------------------------------------

    function toggleFullScreen() {
        if (document.fullscreenElement) {
            document.exitFullscreen();
        } else {
            document.documentElement.requestFullscreen();
        }
    }

    // Slides a box out to the left until only its +/- button is visible,
    // or brings it back.
    function toggleBox() {
        const button = $(this);      // "this" is the +/- button that was clicked
        const isOpen = button.attr('data-openstate') === 'open';
        const left = isOpen ? -button.position().left : 0;

        button.parent().animate({ left: left });
        button.text(isOpen ? '+' : '-');
        button.attr('data-openstate', isOpen ? 'closed' : 'open');
    }

    function openInNewTab(linkSelector) {
        window.open($(linkSelector).prop('href'), '_blank');
    }

    // Which key does what. Names are written in lower case.
    const hotkeys = {
        'a': () => $('#autoNextSlide').click(),
        'c': () => $('#controlsDiv .collapser').click(),
        't': () => $('#titleDiv .collapser').click(),
        'f': toggleFullScreen,
        'i': () => openInNewTab('#navboxLink'),
        'r': () => openInNewTab('#navboxCommentsLink'),
        ' ': nextSlide,
        'arrowright': nextSlide,
        'arrowdown': nextSlide,
        'pagedown': nextSlide,
        'arrowleft': previousSlide,
        'arrowup': previousSlide,
        'pageup': previousSlide
    };

    function handleKey(event) {
        const isTyping = $(event.target).is('input[type=text]');
        const action = hotkeys[(event.key || '').toLowerCase()];
        // Leave browser shortcuts such as Ctrl+F alone.
        if (action && !isTyping && !event.ctrlKey && !event.altKey && !event.metaKey) {
            action();
        }
    }

    // ---------------------------------------------------------------------
    // 8. Start
    // ---------------------------------------------------------------------

    ['nsfw', 'descending', 'autoNextSlide'].forEach(rememberCheckbox);
    rememberText('timeToNextSlide');

    // Apply changes to the timer settings right away.
    $('#autoNextSlide').on('change', restartTimer);
    $('#timeToNextSlide').on('input', restartTimer);

    $('#nextButton').on('click', nextSlide);
    $('#prevButton').on('click', previousSlide);
    $('#fullScreenButton').on('click', toggleFullScreen);
    $('.collapser').on('click', toggleBox);
    document.addEventListener('keyup', handleKey);

    // Swiping is provided by jquery.touchwipe.js
    $('#pictureSlider').touchwipe({
        wipeLeft: nextSlide,
        wipeRight: previousSlide,
        wipeUp: nextSlide,
        wipeDown: previousSlide,
        preventDefaultEvents: false
    });

    document.title = 'e6s - ' + (searchTags || 'Latest');
    $('#subredditUrl').html('<a href="https://e621.net">e621.net</a>');
    $('#navboxTitle').text('Loading...');

    loadPosts();
});
