var service = require('movian/service');
var page = require('movian/page');
var http = require('movian/http');
var fap = require('native/faprovider');
var popup = require('movian/popup');

// pcradio.ru moved to pcradio.app (2026): the old HTML catalog is gone, the site now serves a JSON API.
var API = 'https://pcradio.app/api/site/v2/';

service.create("PCRADIO", "pcradio:start", "music", true, Plugin.path + "logo.png");

function api(path, args, cacheTime) {
    args.lang = 'ru';
    return JSON.parse(http.request(API + path, { args: args, cacheTime: cacheTime || 0 }).toString());
}

// Movian's own HLS engine plays only MPEG-TS segments and rejects packed-audio HLS (.aac segments) with
// "No video". It sniffs just the first 1 KiB for HLS tags, so pcradio-hls:// serves a master playlist padded
// past that: Movian then hands it to libavformat, which plays both kinds. Plain Icecast streams are preferred.
var HLS = 'pcradio-hls://';
function streamUrl(streams) {
    streams = streams.filter(function(s) { return s.url; });  // the API pads the list with empty urls
    if (!streams.length) return null;
    var isHls = function(s) { return /\.m3u8(\?|$)/.test(s.url); };
    var plain = streams.filter(function(s) { return !isHls(s); })[0];
    return plain ? 'icecast:' + plain.url : HLS + encodeURIComponent(streams[0].url) + '/live.m3u8';
}

function resolve(base, rel) {
    if (/^https?:\/\//.test(rel)) return rel;
    if (rel[0] === '/') return base.match(/^https?:\/\/[^/]+/)[0] + rel;
    return base.replace(/[?#].*$/, '').replace(/[^/]*$/, '') + rel;
}

// One variant only: given a master, libavformat downloads every variant at once.
// Hosts like hostingradio bind the variant's hlssid to the User-Agent, so ask as libavformat will.
// shortcut: matches the core's bundled libavformat (ext/libav 4.4.7), update it when the core updates libav.
var LAVF_UA = 'Lavf/58.76.100';
function paddedPlaylist(path) {
    var url = decodeURIComponent(path.replace(/\/live\.m3u8$/, ''));
    var lines = http.request(url, { headers: { 'User-Agent': LAVF_UA } }).toString().split(/\r?\n/);
    for (var i = 0; i + 1 < lines.length; i++) {
        if (lines[i].indexOf('#EXT-X-STREAM-INF:') === 0) { url = resolve(url, lines[i + 1].trim()); break; }
    }
    var text = '#EXTM3U\n#' + new Array(1025).join(' ') + '\n#EXT-X-STREAM-INF:BANDWIDTH=128000\n' + url + '\n';
    text = unescape(encodeURIComponent(text));  // UTF-8 bytes, one per char
    var bytes = new Uint8Array(text.length);
    for (var j = 0; j < text.length; j++) bytes[j] = text.charCodeAt(j);
    return bytes;
}

// Movian calls stat() then open() for one play: fetch the master once. Kept 10 s so a stale hlssid is never reused.
var last = {};
function playlist(path) {
    if (last.path !== path || Date.now() - last.time > 10000)
        last = { path: path, time: Date.now(), bytes: paddedPlaylist(path) };
    return last.bytes;
}

fap.register('pcradio-hls', {
    open: function(h, path) {
        try {
            var b = playlist(path);
            last = {};
            fap.setSize(h, b.length);
            fap.openRespond(h, true, b);
        } catch (e) {
            fap.openRespond(h, false, e.message);
        }
    },
    stat: function(h, path) {
        try {
            fap.statRespond(h, true, playlist(path).length, 'file', 0);
        } catch (e) {
            fap.statRespond(h, false, e.message);
        }
    },
    read: function(h, b, out, size, off) {
        var n = Math.max(0, Math.min(size, b.length - off));
        if (n) out.set(b.subarray(off, off + n));
        fap.readRespond(h, n);
    },
    close: function(h) { fap.closeRespond(h); }
});

function allCountries() {
    var list = [], p = 1, d;
    do {
        d = api('catalog/countries/search/', { page: p++, page_size: 60 }, 86400);
        list = list.concat(d.results);
    } while (d.next);
    return list;
}

new page.Route("pcradio:start", function(page) {
    page.type = "directory";
    page.model.contents = "grid";
    page.metadata.icon = Plugin.path + "logo.png";
    page.metadata.title = "PCRADIO";

    var args = { sort: 'popular' };
    var pageNumber, more;

    function loadPage() {
        if (!more) return;
        page.loading = true;
        args.page = pageNumber;
        try {
            var d = api('stations/browse/', args);
            d.results.forEach(function(st) {
                var url = streamUrl(st.streams);
                if (!url) return;
                page.appendItem(url, 'station', {
                    station: st.name,
                    title: st.name,
                    description: st.description || '',
                    icon: st.logo_url,
                    album_art: st.logo_url
                });
            });
            pageNumber++;
            more = pageNumber <= d.num_pages;
        } catch (e) {
            // asyncPaginator has no catch in movian/page.js: an uncaught error leaves the spinner forever
            console.error('pcradio: ' + e);
            popup.notify('PCRADIO: ' + e, 5);
            more = false;
        } finally {
            page.haveMore(more);
            page.loading = false;
        }
    }

    function reload() {
        pageNumber = 1;
        more = true;
        page.flush();
        loadPage();
    }

    function filter(key) {
        return function(v) {
            if (v !== 'all') args[key] = v; else delete args[key];
            if (page.asyncPaginator) reload();
        };
    }

    page.options.createMultiOpt('orderBy', 'Сортировка', [
        ['popular', 'Популярные', true], ['new', 'Новые'], ['name', 'А-Я']
    ], filter('sort'), true);

    page.options.createMultiOpt('genreFilter', 'Жанр', [['all', 'Все', true]].concat(
        api('home/', {}, 86400).genres.map(function(g) { return [g.slug, g.name]; })
    ), filter('genre'), true);

    page.options.createMultiOpt('countryFilter', 'Страна', [['all', 'Все', true]].concat(
        allCountries().map(function(c) { return [c.slug, c.name]; })
    ), filter('country'), true);

    pageNumber = 1;
    more = true;
    page.asyncPaginator = loadPage;
    loadPage();
});

