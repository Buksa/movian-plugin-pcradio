var service = require('movian/service');
var page = require('movian/page');
var http = require('movian/http');
var fap = require('native/faprovider');
var popup = require('native/popup');  // notify + textDialog; movian/popup only wraps notify and needs 5.0.237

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
// M7 hands the variant to libavformat's own HTTP client; Movian Go (version 8+) fetches it with its own HTTP client,
// the same one, with the same User-Agent, as http.request here.
// shortcut: matches M7's bundled libavformat (ext/libav 4.4.7), update it when M7 updates libav.
var MASTER_HEADERS = parseInt(Core.currentVersionString, 10) >= 8 ? {} : { 'User-Agent': 'Lavf/58.76.100' };
// h.getradio.me speaks only TLS 1.3, which Movian's own HTTP client (polarssl) cannot, so its master is never
// read here. Its media playlist is the master URL plus a sid the server accepts from any client; libavformat
// (GnuTLS) fetches it. shortcut: relies on that undocumented getradio behaviour; drop it once the core has TLS 1.3.
function getradioVariant(url) {
    if (!/^https:\/\/h\.getradio\.me\//.test(url)) return null;
    var sid = '';
    for (var i = 0; i < 32; i++) sid += Math.floor(Math.random() * 16).toString(16);
    return url + (url.indexOf('?') < 0 ? '?' : '&') + 'sid=' + sid;
}

function paddedPlaylist(path) {
    var url = decodeURIComponent(path.replace(/\/live\.m3u8$/, ''));
    var lines = [], direct = getradioVariant(url);
    if (direct) url = direct;
    else lines = http.request(url, { headers: MASTER_HEADERS }).toString().split(/\r?\n/);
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

// Rail entries, as in the HDRezka plugin (views/catalog_rail.view reads page.model.navigation).
var MENU = [
    { key: 'search', title: 'Поиск', icon: 'ic_search' },
    { key: 'popular', title: 'Популярное', icon: 'ic_thumb_up', url: 'pcradio:start' },
    { key: 'listening-today', title: 'Слушают сегодня', icon: 'ic_audiotrack' },
    { key: 'editor-choice', title: 'Выбор редакции', icon: 'ic_favorite' },
    { key: 'new', title: 'Новые', icon: 'ic_add' },
    { key: 'genres', title: 'Жанры', icon: 'ic_album', url: 'pcradio:genres' },
    { key: 'countries', title: 'Страны', icon: 'ic_language', url: 'pcradio:countries' },
    { key: 'topics', title: 'Подборки', icon: 'ic_my_library_books', url: 'pcradio:topics' }
];

function railPage(page, activeKey, title) {
    page.type = 'raw';
    page.metadata.glwview = Plugin.path + 'views/grid_with_rail.view';
    page.metadata.icon = Plugin.path + 'logo.png';
    page.metadata.title = title;
    page.metadata.railFocus = activeKey;
    page.model.navigation = MENU.map(function(m) {
        return { key: m.key, title: m.title, icon: m.icon, url: m.url || 'pcradio:list:' + m.key, active: m.key === activeKey };
    });
    page.onEvent('PCRadioSearch', function() {
        var r = popup.textDialog('Название станции', true, true);
        var q = String(r.input || '').trim();
        if (!r.rejected && q) page.redirect('pcradio:search:' + encodeURIComponent(q));
    });
}

function addStation(page, st) {
    var url = streamUrl(st.streams);
    if (!url) return;
    page.appendItem(url, 'station', {
        station: st.name,
        title: st.name,
        description: st.description || '',
        icon: st.logo_url,
        album_art: st.logo_url
    });
}

// Pages through an API list of stations; returns a reload function for filter changes.
function stationList(page, path, args) {
    var pageNumber = 1, more = true;

    function loadPage() {
        if (!more) return;
        page.loading = true;
        args.page = pageNumber;
        try {
            var d = api(path, args);
            d.results.forEach(function(st) { addStation(page, st); });
            if (pageNumber === 1 && !d.results.length) popup.notify('Ничего не найдено', 3);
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

    page.asyncPaginator = loadPage;
    loadPage();
    return function() {
        pageNumber = 1;
        more = true;
        page.flush();
        loadPage();
    };
}

// Station list sorted by the page menu's Сортировка option.
function sortedList(page, args) {
    var reload;  // a persistent option calls back before the list exists
    args.sort = 'popular';
    page.options.createMultiOpt('orderBy', 'Сортировка', [
        ['popular', 'Популярные', true], ['new', 'Новые'], ['name', 'А-Я']
    ], function(v) {
        args.sort = v;
        if (reload) reload();
    }, true);
    reload = stationList(page, 'stations/browse/', args);
}

function addFolder(page, url, title, icon) {
    page.appendItem(url, 'directory', { title: title, icon: icon });
}

new page.Route("pcradio:start", function(page) {
    railPage(page, 'popular', 'Популярное');
    sortedList(page, {});
});

new page.Route("pcradio:genres", function(page) {
    railPage(page, 'genres', 'Жанры');
    api('home/', {}, 86400).genres.forEach(function(g) {
        addFolder(page, 'pcradio:genre:' + g.slug + ':' + encodeURIComponent(g.name), g.name);
    });
});

new page.Route("pcradio:countries", function(page) {
    railPage(page, 'countries', 'Страны');
    page.loading = true;
    allCountries().forEach(function(c) {
        addFolder(page, 'pcradio:country:' + c.slug + ':' + encodeURIComponent(c.name), c.name,
                  'https://media.pcradio.app/media/flags/countries/' + c.code.toLowerCase() + '/flag.png');
    });
    page.loading = false;
});

new page.Route("pcradio:(genre|country):([^:]+):(.*)", function(page, kind, slug, name) {
    railPage(page, kind === 'genre' ? 'genres' : 'countries', decodeURIComponent(name));
    var args = {};
    args[kind] = slug;
    sortedList(page, args);
});

new page.Route("pcradio:list:(listening-today|editor-choice|new)", function(page, key) {
    railPage(page, key, MENU.filter(function(m) { return m.key === key; })[0].title);
    stationList(page, 'stations/' + key + '/', {});
});

new page.Route("pcradio:topics", function(page) {
    railPage(page, 'topics', 'Подборки');
    page.loading = true;
    try {
        api('station-topics/', {}, 86400).results.forEach(function(t) {
            addFolder(page, 'pcradio:topic:' + t.slug + ':' + encodeURIComponent(t.name), t.name, t.image_url);
        });
    } catch (e) {
        popup.notify('PCRADIO: ' + e, 5);
    }
    page.loading = false;
});

new page.Route("pcradio:topic:([^:]+):(.*)", function(page, slug, name) {
    railPage(page, 'topics', decodeURIComponent(name));
    stationList(page, 'station-topics/' + slug + '/stations/', {});
});

new page.Route("pcradio:search:(.*)", function(page, query) {
    query = decodeURIComponent(query);
    railPage(page, 'search', 'Поиск: ' + query);
    stationList(page, 'stations/browse/', { query: query });
});
