// Run: node test/feed.test.js — checks that repo.json (the feed Movian reads) matches plugin.json.
var assert = require('assert'), p = require('../plugin.json'), feed = require('../repo.json');

assert.strictEqual(feed.plugins.length, 1);
var entry = feed.plugins[0];
// Movian identifies a feed plugin by id and a hash of downloadURL: another address installs a second copy.
assert.strictEqual(entry.downloadURL,
    'https://github.com/Buksa/movian-plugin-pcradio/releases/latest/download/movian-plugin-pcradio.zip');
['id', 'version', 'type', 'apiversion', 'title', 'category', 'synopsis', 'author', 'homepage', 'icon', 'showtimeVersion']
    .forEach(function(k) { assert.deepStrictEqual(entry[k], p[k], 'repo.json ' + k + ' differs from plugin.json'); });
console.log('ok');
