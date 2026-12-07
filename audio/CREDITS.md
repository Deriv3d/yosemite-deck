# Audio credits

The deck's sound comes from two places:

1. The 18 MP3 files in this folder. Each one is cut from a recording by the U.S. National Park Service (NPS), from Wikimedia Commons, or from PDSounds by way of Wikimedia Commons, as listed below.
2. Sounds that `js/audio.js` makes at runtime with Web Audio synthesis. These have no outside source. They are listed at the end.

## Credit lines for the references slide

- `surf.mp3` is the only file whose licence requires attribution (CC BY 3.0). Suggested line:
  Ocean surf: "Oceanwavescrushing.ogg" by Luftrum (freesound.org), CC BY 3.0, via Wikimedia Commons; trimmed and filtered.
- The NPS recordings are public domain. The NPS sound library pages ask for a credit to the National Park Service where appropriate. Suggested line:
  Natural sounds and the rockfall: U.S. National Park Service (Natural Sounds gallery, the Yellowstone and Rocky Mountain sound libraries, and Yosemite Nature Notes), public domain.
- `rain.mp3`, `weather_ticks.mp3` and `weather_trickle.mp3` are public domain and need no credit. An optional line: Stone sounds: stilgar, stephan and earthcalling (PDSounds), public domain.

## How every file was made

The script is `audio/_tools/build_audio.py` (needs ffmpeg). Its measurements are in `audio/_tools/build_report.json`.

Two sets of sources are kept in `audio/_src/`, because they can't simply be downloaded again: the NPS rockfall cut (`nps_yose_rockfall/`) and the three PDSounds stone recordings (`commons_wx/`). The other originals were deleted to save space (about 290 MB). To rebuild those files, download them again from the URLs below into `audio/_src/<folder>/` (the folder is named in each entry) and run the script.

- **Beds** (looped): cut to the segment shown, filtered as shown, levelled to -23 LUFS integrated (`mud_bubbling` to -26 LUFS), peak-limited at -1.5 dBFS, then encoded as MP3, 96 kbps CBR, 44.1 kHz. Their ends are not faded. `js/audio.js` loops each bed with a 2 s equal-power crossfade over the seam.
- **One-shots**: cut to the segment shown, filtered as shown, given a 15 ms fade at each end (`gust` and `rockfall` have their own long fades instead), peak-normalised to -1 dBFS, then encoded as MP3, 96 kbps CBR, 44.1 kHz.
- **Sprites** (`weather_ticks`, `weather_trickle`): several short sounds in one file, one per fixed-length slot. `js/audio.js` plays slot k from k x slot seconds. Each sound is cut, filtered, faded and levelled on its own, then padded with silence to the slot length. Mono, MP3 96 kbps CBR, 44.1 kHz.

"hp" and "lp" mean a high-pass or low-pass filter at that frequency. The gain is the total level change from the original.

## Beds

### forest_birds.mp3
- Plays: the valley today (flyover, today, annotated, rockfall, refs), faintly on the Half Dome slide, and on the lake slide as the forest returns.
- Source: "Forest Soundscape from Lawn Lake", Rocky Mountain National Park sound library, recorded 2016-05-26.
  File: https://www.nps.gov/nps-audiovideo/legacy/mp3/imr/avElement/romo-ForestAmbientNearLawnLakeROMO52616Final1.mp3
  Page: https://www.nps.gov/romo/learn/photosmultimedia/sounds-ambient-soundscapes.htm (`_src/nps_romo/`)
- Author: J. Job, National Park Service.
- Licence: public domain (stated on https://www.nps.gov/romo/learn/photosmultimedia/soundlibrary.htm).
- Changes: 900-950 s (50 s), stereo; hp 220 Hz, lp 12.5 kHz, gentle compression (2.5:1 above -34 dB); gain +10.4 dB.

### pines_wind.mp3
- Plays: wind in the valley's conifers on most landscape slides, including Half Dome; a muffled version on the rock-cycle slide.
- Source: "Soundscape - Lower Geyser Basin (Strong Wind)", Yellowstone National Park sound library, recorded 2015-03-21 (binaural).
  File: https://www.nps.gov/nps-audiovideo/legacy/mp3/imr/avElement/yell-040201LowerGeyserBasinWindInTreesBinaural01011.mp3
  Page: https://www.nps.gov/yell/learn/photosmultimedia/sounds-soundscapes.htm (`_src/nps_yell/`)
- Author: Peter Comley, National Park Service.
- Licence: public domain (stated on https://www.nps.gov/yell/learn/photosmultimedia/soundlibrary.htm).
- Changes: 140-185 s (45 s), stereo; hp 110 Hz, lp 9 kHz; gain +5.0 dB.

### river.mp3
- Plays: the Merced River (panned to where the river is on screen, louder near it) on the valley slides and the river slide. A second, filtered copy ("melt") is the runoff on the unroofing slide, the thaw trickle on Half Dome during exfoliation and the glaciers' meltwater.
- Source: "Stream Soundscape from the Black Canyon Trail", Rocky Mountain National Park sound library, recorded 2016-05-25.
  File: https://www.nps.gov/nps-audiovideo/legacy/mp3/imr/avElement/romo-StreamAmbientROMO52516BlackCanyonTrailFinal1.mp3
  Page: https://www.nps.gov/romo/learn/photosmultimedia/sounds-ambient-soundscapes.htm (`_src/nps_romo/`)
- Author: J. Job, National Park Service.
- Licence: public domain.
- Changes: 60-100 s (40 s), stereo; hp 45 Hz; gain +1.5 dB.

### alpine_wind.mp3
- Plays: high wind on Mount Dana, the uplift, exfoliation, unroofing and glacier slides, and high above the sea. On the exfoliation slide `js/audio.js` low-passes it at 3.5 kHz, so the faint ticks and grains can be heard above it.
- Source: "Wind Soundscape from Gem Lake", Rocky Mountain National Park sound library, recorded 2016-05-25.
  File: https://www.nps.gov/nps-audiovideo/legacy/mp3/imr/avElement/romo-WindAmbientGemLakeROMO52516Final1.mp3
  Page: https://www.nps.gov/romo/learn/photosmultimedia/sounds-ambient-soundscapes.htm (`_src/nps_romo/`)
- Author: J. Job, National Park Service.
- Licence: public domain.
- Changes: 96-141 s (45 s), stereo; hp 230 Hz (24 dB per octave), lp 8 kHz; peak-limited at -11 dBFS instead of -1.5, which takes out short low thumps where gusts hit the microphone (the worst at 11.6 s); gain +11.9 dB.

### surf.mp3
- Plays: the ancient shoreline (rewind end, seafloor, subduction); a muffled version under water.
- Source: "Oceanwavescrushing.ogg", close recording of waves on the shore of Kalundborg Fjord, Denmark, recorded 2008-02-16.
  File page: https://commons.wikimedia.org/wiki/File:Oceanwavescrushing.ogg (`_src/commons/`)
  Original: http://www.freesound.org/people/Luftrum/sounds/48412/
- Author: Luftrum.
- Licence: CC BY 3.0, https://creativecommons.org/licenses/by/3.0/ (attribution required, see the top of this file).
- Changes: 82-118 s (36 s), stereo; hp 50 Hz; notch filters at 272 Hz and 544 Hz to remove a distant vessel's hum; gain -1.8 dB.

### rain.mp3
- Plays: the unroofing slide (rain and runoff wearing the cover rock away).
- Source: "SV100344.ogg", rain recording.
  File page: https://commons.wikimedia.org/wiki/File:SV100344.ogg (`_src/commons/`)
- Author: Shizhao (uploader, own work, 2005).
- Licence: public domain (released by the author).
- Changes: 1-29 s (28 s), stereo; hp 90 Hz; gain +7.0 dB.

### lake_lapping.mp3
- Plays: the lake slide while Lake Yosemite is shown.
- Source: "Soundscape - Lake" (an autumn morning on the shore of Peale Island, Yellowstone Lake), Yellowstone National Park sound library, 2016-09-14.
  File: https://www.nps.gov/nps-audiovideo/legacy/mp3/imr/avElement/yell-YELLLakeSoundscape20160913T01ms.mp3
  Page: https://www.nps.gov/yell/learn/photosmultimedia/sounds-soundscapes.htm (`_src/nps_yell/`)
- Author: NPS and Montana State University Acoustic Atlas / Jennifer Jerrett.
- Licence: public domain.
- Changes: 162-207 s (45 s), stereo; hp 130 Hz, lp 12 kHz, compression (2:1 above -50 dB) to bring the quiet lapping forward; gain +33.5 dB.

### mud_bubbling.mp3
- Plays: the batholith slide (molten rock bubbling, fading as the plutons cool) and the start of unroofing.
- Source: "Artists Paintpots" (mud pots), Yellowstone National Park sound library, 2014-11-21.
  File: https://www.nps.gov/nps-audiovideo/legacy/mp3/imr/avElement/yell-YELLArtistPaintPots141124.mp3
  Page: https://www.nps.gov/yell/learn/photosmultimedia/sounds-artistpaintpots.htm (`_src/nps_yell/`)
- Author: NPS and Montana State University Acoustic Atlas / Jennifer Jerrett.
- Licence: public domain.
- Changes: 20-50 s (30 s), mixed to mono; hp 40 Hz, compression (3:1 above -36 dB); levelled to -26 LUFS; gain +22.9 dB. Played at 0.8x speed by `js/audio.js` (lower and thicker).

## One-shots

### rockfall.mp3
- Plays: the rockfall slide. It starts when the first rock of a fall reaches the ground, panned to that spot and kept there as the camera moves. A later, smaller fall gets a 6.5 s excerpt, 5 dB quieter. It plays at -27 dB with a distance low-pass, about 5 LU under the valley bed, so it reads as a distant event under the narration. `TRIM.rockfall` in `js/audio.js` raises it (+3 to +5 dB brings it forward).
- Source: "Yosemite Nature Notes - 10 - Rock Fall", Yosemite National Park (NPS), video uploaded 2010-07-08, https://www.youtube.com/watch?v=H0YhlqP1BgE. The deck's coordinator cut 3:00-3:16 of its soundtrack (16 s, 48 kHz stereo, no narration) with Ez's permission: `_src/nps_yose_rockfall/yose_nature_notes_10_rockfall_3m00-3m16.wav`.
- Author: National Park Service, Yosemite National Park.
- Licence: public domain (made by the NPS, so a work of the U.S. federal government).
- Changes: 5.9-16.0 s of the cut (3:05.9-3:16.0 in the video), stereo; hp 35 Hz; compression (3:1 above -26 dB) and a peak limiter, so the surge and the two sharp impacts don't jump out; 1.6 s fade-in (the sudden onset becomes a swell) and 2.5 s fade-out; gain +15.0 dB.

### gust.mp3
- Plays: once, at the breakout from the Tunnel View photo into the 3D flyover.
- Source: same recording as `pines_wind.mp3` ("Soundscape - Lower Geyser Basin (Strong Wind)", Peter Comley, NPS, public domain).
- Changes: 212.5-222 s (9.5 s), stereo; hp 120 Hz, lp 7 kHz; 3.2 s fade-in and 4 s fade-out; gain +13.0 dB.

### Bird calls
Played one at a time, panned and sometimes made distant, on the valley slides. In winter (snow, as in the Tunnel View photo) only year-round residents call: jay, nuthatch, raven, flicker. Without snow (for example on the lake slide) robin and hermit thrush join them.

All are from the NPS Natural Sounds gallery, credited to "NPS" with no copyright notice, so public domain as U.S. federal government works. Each was mixed to mono and peak-normalised; the high-pass removes wind and handling rumble. Files are at `https://www.nps.gov/nps-audiovideo/legacy/mp3/nri/avElement/<source file>` and pages at `https://www.nps.gov/subjects/sound/<page>` (`_src/nps_gallery/`).

| File | Bird | Source file | Page | Segment | Changes |
|---|---|---|---|---|---|
| bird_jay.mp3 | Steller's jay | nri-StellerJay2.mp3 | sounds-stellers-jay.htm | 0-4.06 s | hp 500 Hz; gain -0.5 dB |
| bird_raven.mp3 | Common raven (Grand Teton) | nri-CommonRavenGRTE.mp3 | sounds-common-raven.htm | 0-5.75 s | hp 200 Hz; gain +9.5 dB |
| bird_nuthatch.mp3 | Red-breasted nuthatch (Yosemite) | nri-RedbreastedNuthatchYOSE.mp3 | sounds-nuthatch.htm | 0-4.26 s | hp 600 Hz; gain +30.6 dB |
| bird_flicker.mp3 | Northern flicker (Yosemite) | nri-NorthernFlickerYOSE.mp3 | sounds-northern-flicker.htm | 0-4.26 s | hp 400 Hz; gain +15.8 dB |
| bird_robin.mp3 | American robin (Yellowstone) | nri-AmericanRobinYELL.mp3 | sounds-american-robin.htm | 0-3.53 s | hp 600 Hz; gain +20.1 dB |
| bird_thrush.mp3 | Hermit thrush (Yosemite) | nri-HermitThrushYOSE.mp3 | sounds-hermit-thrush.htm | 0-7.13 s | hp 700 Hz; gain +7.9 dB |

## Sprites: weathering on Half Dome

Both play only on the exfoliation slide, and all of it is faint, just above the wind: now and then a tick of granite cracking (thermal stress, or a sheet letting go), a duller tap as ice pries a joint open while it freezes, and a trickle of grains and small pebbles after sheets land. They come from PDSounds (pdsounds.org), a public-domain sound library, by way of the copies Wikimedia Commons keeps.

### weather_ticks.mp3 (6 sounds, one per 0.5 s slot)
- Source: "Grinding and tapping Rocks" (two stones tapped together), PDSounds record 617, recorded 2008-08-26.
  File page: https://commons.wikimedia.org/wiki/File:Grinding_and_tapping_ro.ogg (`_src/commons_wx/`)
  Original: http://www.pdsounds.org/sounds/grinding_and_tapping_ro
- Author: stilgar.
- Licence: public domain (PDSounds; Commons template PD-pds).
- Changes: single, isolated taps that are not clipped, 0.16 s each, mono: the taps at 29.92, 32.78, 10.87, 42.95, 40.42 and 23.55 s, hp 1.4 kHz at 48 dB per octave, so only the click is left. Each has a 2 ms fade-in and a 50 ms fade-out, and is peak-normalised to -3 dBFS. `js/audio.js` plays them at 0.92-1.12x speed as cracks, and at 0.78-0.88x speed through a 7 kHz low-pass as the frost taps. (Full-bodied knocks, hp 300 Hz, were tried for the frost taps and dropped: under the wind they could not be heard.)

### weather_trickle.mp3 (4 sounds, one per 2.5 s slot)
- Sources, all public domain (PDSounds; Commons template PD-pds), in `_src/commons_wx/`:
  - Slot 0: "Small pebbles on concrete" (a handful of pebbles scattered), PDSounds record 342, 2007-08-05, by earthcalling.
    File page: https://commons.wikimedia.org/wiki/File:Small_pebbles_on_concrete.ogg
    Used: 0.72-2.12 s; hp 1.2 kHz (24 dB per octave), lp 12 kHz.
  - Slots 1-3: "Assorted Gravel Rock and Stones" (pieces pushed down a 2 m heap of gravel and stones), PDSounds record 103, 2007-04-17, by stephan.
    File page: https://commons.wikimedia.org/wiki/File:Assorted_gravel_rock_and_stones.ogg
    Used: 3.35-4.80 s, 20.75-22.95 s and 30.40-32.00 s; hp 900 Hz (24 dB per octave), lp 12 kHz. The cuts leave out the birds heard in this recording.
- Changes: mixed to mono; 30-40 ms fade-in, 0.3-0.5 s fade-out; each levelled to -20 LUFS, then peak-limited at -1.5 dBFS.

## Made in js/audio.js (no outside source)

These are generated from noise, oscillators and filters when the page loads, with fixed random seeds, so they sound the same every time:

- Beds: deep rumble (subduction, batholith, uplift, glacier grinding, rewind), volcanic vent roar, the underwater hum, the waterfall roar (four falls, each panned and filtered by distance), gravel and grit (erosion on the unroofing slide, the river's bedload in the timelapse), and the rewind swell (rising filtered noise plus a low drone that resolves into a chord at 500 Ma).
- One-shots: ice cracks and thuds, a calving splash, eruption booms, fault jolts with rattling loose rock, bubbles under water, and the 500 Ma chord.

## Looked at but not used

- Glacier Bay National Park "Glaciers Soundscape Gallery" (calving, fractures, ice on the beach): https://www.nps.gov/glba/learn/nature/glaciers-soundscape-gallery.htm. The pages credit a named recordist but do not state a licence, so the ice sounds are synthesized instead.
- NPS Natural Sounds "Rockfall" (`nri-RockslideYOSE.mp3`, public domain) was used for the rockfall slide at first. Ez asked for the Yosemite Nature Notes recording instead.
