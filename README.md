e6s
=======

A full screen E6 presentation or slide show.

https://berryshep.github.io/e6s/

Hotkeys
-------

* a - toggles auto-next (play/pause)
* t - collapse/uncollapse title
* c - collapse/uncollapse controls
* i - open image in a new tab
* r - open comments in a new tab 
* f - toggle full screen mode
* Arrow keys, pgup/pgdown, spacebar change slides
* Swipe gestures on phones

Features
--------

* Supports all tags, including order: date, count or name, rating: e, q, s and combining tags such as "wolf+rating:s"
  + You can search specific tags by specifying ?tags= in the URL e.g. /?tags=wolf&page=1&limit=10 /?tags=wolf+rating:s&page=1&limit=10 
  + You can skip to a specific page specifying ?page= in the URL e.g. /?tags=wolf&page=1&limit=10
  + You can specify how many images to load per cycle by specifying ?limit= in the URL e.g. /?tags=wolf&page=1&limit=10
* Number of items loaded per Ajax request can be changed for optimal performance on all internet connections.
* Ability to switch between NSFW and SFW content at a click of a button. (This relies on the images being tagged correctly on E621.net)

Running it locally
------------------

Opening index.html directly as a file (file://...) can leave you without pictures: the browser then doesn't tell e621's image server which page the request comes from, and the server refuses it.
Run a small web server instead. With Python installed, open a terminal in this folder and run:

    python -m http.server 8000 --bind 127.0.0.1

Then open http://127.0.0.1:8000/?tags=wolf in your browser. Press Ctrl+C in the terminal to stop the server.

Sources:
	* e621p - Made by SilentDeath1 - https://github.com/SilentDeath1/e621p (e6s is based on it)
	* RedditP - Made by Ubershmekel http://uberpython.wordpress.com/ - https://github.com/ubershmekel/redditp

