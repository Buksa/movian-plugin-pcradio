// Run: node test/streams.test.js — loads index.js with stubbed Movian modules and checks the stream parsers.
var vm = require('vm'), fs = require('fs'), path = require('path'), assert = require('assert');

var master = '', routes = {}, failApi = false;
var stub = { create: function() {}, Route: function(re, cb) { routes[re] = cb; }, register: function() {},
             request: function(url) {
                 if (failApi && url.indexOf('stations/browse') > 0) throw new Error('network down');
                 return { toString: function() { return master; } };
             } };
var src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
function load(coreVersion) {
    var c = { require: function() { return stub; }, Plugin: { path: '' }, console: console, Core: { currentVersionString: coreVersion },
              unescape: unescape, encodeURIComponent: encodeURIComponent, Uint8Array: Uint8Array, Date: Date };
    vm.runInNewContext(src, c);
    return c;
}
var ctx = load('5.0.500');

// hlssid is bound to the User-Agent: fetch the master as the core will fetch the variant
// (M7: libavformat's own client; Movian Go: its default HTTP client, so no override).
[['5.0.500', 'Lavf/58.76.100'], ['8.4.6', undefined]].forEach(function(t) {
    var ua, req0 = stub.request;
    stub.request = function(url, opts) { ua = opts.headers['User-Agent']; return { toString: function() { return '#EXTM3U\n'; } }; };
    load(t[0]).paddedPlaylist('https%3A%2F%2Fh%2Fp.m3u8/live.m3u8');
    stub.request = req0;
    assert.equal(ua, t[1], t[0]);
});

var enc = 'pcradio-hls://https%3A%2F%2Fh%2Fc%2Fplaylist.m3u8%3Fk/live.m3u8';
assert.equal(ctx.streamUrl([{ url: 'https://h/c/playlist.m3u8?k' }, { url: '' }]), enc);
assert.equal(ctx.streamUrl([{ url: 'https://h/a.m3u8' }, { url: 'http://y/s.mp3' }]), 'icecast:http://y/s.mp3');
assert.equal(ctx.streamUrl([{ url: '' }, { url: '' }]), null);
assert.equal(ctx.streamUrl([]), null);

assert.equal(ctx.resolve('https://h/c/playlist.m3u8?x', '128/p.m3u8?s=1'), 'https://h/c/128/p.m3u8?s=1');
assert.equal(ctx.resolve('https://h/c/p.m3u8', '/abs/p.m3u8'), 'https://h/abs/p.m3u8');
assert.equal(ctx.resolve('https://h/c/p.m3u8', 'https://o/p.m3u8'), 'https://o/p.m3u8');

function text(bytes) { return decodeURIComponent(escape(String.fromCharCode.apply(null, bytes))); }
var path_ = enc.slice('pcradio-hls://'.length);

// A master playlist is reduced to its first variant, placed past the 1 KiB Movian sniffs.
master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n128/p.m3u8?hlssid=s\n#EXT-X-STREAM-INF:BANDWIDTH=2\n64/p.m3u8\n';
var out = text(ctx.paddedPlaylist(path_));
assert.ok(out.indexOf('#EXT-X-STREAM-INF') > 1024);
assert.ok(/\nhttps:\/\/h\/c\/128\/p\.m3u8\?hlssid=s\n$/.test(out));

// A media playlist is used as is; non-ASCII survives as UTF-8.
master = '#EXTM3U\n#EXTINF:6,\nseg.aac\n';
var cyr = 'pcradio-hls://' + encodeURIComponent('https://h/радио.m3u8') + '/live.m3u8';
assert.ok(/\nhttps:\/\/h\/радио\.m3u8\n$/.test(text(ctx.paddedPlaylist(cyr.slice(14)))));

// getradio: never fetched by the plugin (TLS 1.3 only); a client-made sid goes straight to libavformat.
var fetched = false, req0 = stub.request;
stub.request = function() { fetched = true; return req0.apply(null, arguments); };
var g = text(ctx.paddedPlaylist(encodeURIComponent('https://h.getradio.me/bestdeepfm/hls.m3u8') + '/live.m3u8'));
assert.ok(/\nhttps:\/\/h\.getradio\.me\/bestdeepfm\/hls\.m3u8\?sid=[0-9a-f]{32}\n$/.test(g), g.slice(-80));
assert.ok(!fetched);
stub.request = req0;
assert.equal(ctx.getradioVariant('https://hls-01-gpm.hostingradio.ru/x/playlist.m3u8'), null);

// An empty first page tells the user instead of showing a blank grid.
failApi = false;
master = JSON.stringify({ results: [], num_pages: 0 });
var notes = [], empty = { model: {}, metadata: {}, options: { createMultiOpt: function() {} },
    haveMore: function() {}, flush: function() {}, appendItem: function() {}, onEvent: function() {} };
stub.notify = function(m) { notes.push(m); };
routes['pcradio:search:(.*)'](empty, 'zzzzqqq');
assert.deepEqual(notes, ['Ничего не найдено']);

// A failed station request must stop the spinner and pagination instead of throwing out of asyncPaginator.
master = JSON.stringify({ genres: [], results: [], next: null, num_pages: 1 });
failApi = true;
var notified; stub.notify = function(m) { notified = m; };
var page = { model: {}, metadata: {}, options: { createMultiOpt: function() {} },
             haveMore: function(v) { page.more = v; }, flush: function() {}, appendItem: function() {},
             onEvent: function() {} };
ctx.console = { error: function() {} };
routes['pcradio:start'](page);
assert.equal(page.metadata.railFocus, 'popular');
assert.equal(page.model.navigation.filter(function(m) { return m.active; })[0].key, 'popular');
assert.strictEqual(page.loading, false);
assert.strictEqual(page.more, false);
assert.ok(/network down/.test(notified));

console.log('ok');
