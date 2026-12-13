# Changelog

## 0.2.0 — 2026-12-13

### Added
- A left rail menu, like in the HDRezka plugin: Search, Popular, Listening today, Editor's choice, New, Topics, Exit. Press Left on the first column to open it.
- Search asks for a station name and lists the matches.
- Topics: the site's 15 curated collections ("Хороший сон", "Работа в офисе", …), each opens its stations.

### Changed
- Sort, genre and country filters stay in the page menu (Right on the last column), on the Popular page.
- Requires Movian 5.0.182 or newer (0.1.0 needed 5.0.237).

## 0.1.0 — 2026-12-13

pcradio.ru moved to pcradio.app. The old station pages are gone, so 0.0.4 shows an empty list.

### Changed
- Stations come from the pcradio.app JSON API instead of the old HTML pages.
- Sort (Popular, New, A-Z), genre and country filters are loaded from the site. Genres and countries are cached for a day.
- Filters you saved in 0.0.4 are reset: the site uses new genre and country ids.
- Requires Movian 5.0.237 or newer.

### Fixed
- Stations whose API stream list has empty entries no longer get a broken link.
- Stations that only offer HLS with plain AAC segments now play (Comedy Radio, Юмор FM, DFM, Радио Известия and others). Before, Movian failed with "No video".
- A failed page load no longer leaves the spinner running forever: a notification shows the error.

### Known issues
- Stations on h.getradio.me (BEST DEEP FM, SOUNDPARK DEEP, Свое FM, RCM Deep FM) do not play: the host accepts only TLS 1.3, which Movian's HTTP client does not support.
- Радио СИ does not play: its `.adts` segments are not accepted by Movian's libavformat.
- HLS stations open in the video player, so the play time stays at 0:00.
