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
    const IMAGE_TYPES = ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp'];
    const VIDEO_TYPES = ['webm', 'mp4'];

    // Options from the address bar, e.g. index.html?tags=wolf&page=3&limit=10
    const urlOptions = new URLSearchParams(window.location.search);
    const searchTags = urlOptions.get('tags') || '';
    const batchSize = urlOptions.get('limit') || DEFAULT_LIMIT;

    // The page to start on. Anything that isn't a number from 1 upwards
    // (missing, empty, 0, text) means page 1.
    const startPage = Math.max(1, parseInt(urlOptions.get('page'), 10) || 1);

    // True if the search brings its own sorting, e.g. ?tags=wolf+order:score
    const hasCustomOrder = /(^|\s)order:/i.test(searchTags);

    // ---------------------------------------------------------------------
    // 2. State: everything that changes while the slide show runs
    // ---------------------------------------------------------------------

    const slides = [];               // all slides loaded so far
    let activeIndex = -1;            // position of the visible slide, -1 = none yet
    let cursorId = null;             // lowest post ID so far (used for newest first)
    let nextPage = startPage;        // next page number (used for other sortings)
    let showNumber = 0;              // goes up by one whenever the show is restarted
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

    // e621 offers two ways to get the next batch, and we need both:
    //
    //  - Newest first: "page=b123" asks for posts before ID 123. Nothing is
    //    repeated when new posts are uploaded while the show is running.
    //  - Any other sorting: "page=2", "page=3" and so on, because e621
    //    ignores the sorting when it is asked for posts before an ID.
    const usesPageNumbers = () => hasCustomOrder || !newestFirst();

    // Builds the address for the next batch of posts.
    function buildRequestUrl() {
        const tags = [showNsfw() ? 'rating:e' : 'rating:s', searchTags];
        if (!hasCustomOrder && !newestFirst()) {
            tags.push('order:id');   // sorts by ID, so the oldest post comes first
        }

        let page = startPage;        // first batch: the page from the address bar
        if (usesPageNumbers()) {
            page = nextPage;
        } else if (cursorId !== null) {
            page = 'b' + cursorId;
        }

        return API_URL + '?' + new URLSearchParams({
            v2: 'true',              // use version 2 of e621's answer format
            mode: 'extended',        // sort tags by category, so we can find the artist
            tags: tags.join(' ').trim(),
            limit: batchSize,
            page: page
        });
    }

    // Remembers where the next batch has to continue.
    function updatePosition(posts) {
        if (posts.length === 0) {
            return;                  // the end was reached, so stay where we are
        }
        if (usesPageNumbers()) {
            nextPage++;
        } else {
            const ids = posts.map(post => post.id);
            cursorId = Math.min(...ids);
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

        // The show may be restarted while we wait, so note who is asking.
        const requestedBy = showNumber;

        try {
            const response = await fetch(buildRequestUrl());
            if (!response.ok) {
                throw new Error('e621 answered with status ' + response.status);
            }
            const posts = await response.json();   // v2 answers with a plain list of posts
            if (requestedBy !== showNumber) {
                return;              // the show was restarted, this answer is outdated
            }
            if (!Array.isArray(posts)) {
                throw new Error('e621 answered in an unexpected format');
            }

            updatePosition(posts);
            posts.forEach(post => addSlide(postToSlide(post)));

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
            if (requestedBy === showNumber) {
                showMessage('Could not load posts');
            }
        } finally {
            // This part runs after success and after errors.
            if (requestedBy === showNumber) {
                isLoading = false;
            }
        }
    }

    // Forgets all slides and begins again, e.g. after a setting was changed.
    function restartShow() {
        showNumber++;
        slides.length = 0;
        activeIndex = -1;
        cursorId = null;
        nextPage = startPage;
        isLoading = false;

        $('#allNumberButtons').empty();
        $('#pictureSlider').children().finish();   // end a running crossfade
        showMessage('Loading...');
        loadPosts();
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
            slideTimer = setTimeout(timeIsUp, seconds * 1000);
        }
    }

    // Runs when the countdown is over. Videos may finish first: they move on
    // by themselves when they end (see createSlideElement).
    function timeIsUp() {
        if (isVideoUnfinished()) {
            restartTimer();          // look again later, in case the video fails
        } else {
            nextSlide();
        }
    }

    // True while a video is loading, playing or paused halfway.
    // False if it ended, is broken, or never started because the browser
    // blocked autoplay. Otherwise the show would get stuck on it.
    function isVideoUnfinished() {
        const video = $('#pictureSlider video').get(0);
        if (!video || video.error || video.ended) {
            return false;
        }
        const isLoaded = video.readyState === HTMLMediaElement.HAVE_ENOUGH_DATA;
        return !video.paused || video.currentTime > 0 || !isLoaded;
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

    // Changing the NSFW setting starts the show again with the right posts.
    $('#nsfw').on('change', function () {
        restartShow();
        if (!showNsfw()) {
            // Hide the explicit slide now instead of waiting for the next one.
            $('#pictureSlider').html('<div></div>');
        }
    });

    // Changing the sorting starts the show again in the new order.
    // If the search has its own sorting, the checkbox would do nothing.
    $('#descending').on('change', restartShow);
    if (hasCustomOrder) {
        $('#descending').prop('disabled', true)
            .attr('title', 'The search has its own sorting');
    }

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
