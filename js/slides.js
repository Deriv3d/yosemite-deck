// Slide content (shared by draft.html and the cinematic index.html). Edit text here.
// Fields: see draft.html. Cinematic beats live in js/beats.js, keyed by slide id.
// cues: the bare-bones version of the bullets that the cinematic deck shows (Ez talks the rest); draft.html keeps `bullets`.
export const PHOTO = { src: "img/tunnel-view.jpg", credit: "Tunnel View, Yosemite Valley. Photo: Jess Lee" };

export const SLIDES = [
{
  id: "title", layout: "title",
  title: "Yosemite Valley: Landscape Evolution",
  sub: "Ez | GEOL 101: Physical Geology | Cerritos College",
  live: { hold: "None. Plain on purpose." },
  camera: "None (flat slide).",
  duration: 5,
  notes: ``
},
{
  id: "photo", layout: "image",
  title: "Yosemite Valley",
  image: PHOTO,
  live: {
    timelapse: "On the click, the photo fills the screen, then cross-fades into the 3D model at the exact same viewpoint and holds on that still. The next click flies to the igneous stop.",
    hold: "Before the click: the photo sits still, like a normal slide."
  },
  camera: "3D camera starts locked to the photo's Tunnel View framing, lens and horizon matched.",
  cslo: [7], duration: 12,
  notes: ``
},
{
  id: "flyover", layout: "bullets",
  title: "One Rock of Each Type",
  bullets: [
    "Igneous: El Capitan Granite (El Capitan)",
    "- Intrusive; phaneritic (big, visible crystals); felsic: quartz, feldspar, biotite",
    "Sedimentary: sand and silt on the valley floor",
    "- Grains weathered out of granite; would become sandstone or siltstone if buried and cemented",
    "Metamorphic: Mount Dana",
    "- Old volcanic rock changed by heat and pressure; a roof pendant left above the granite"
  ],
  cues: ["Igneous: El Capitan granite", "Sedimentary: valley sand & silt", "Metamorphic: Mount Dana"],
  live: {
    timelapse: "Fly-through: from Tunnel View, swoop along El Capitan (label: IGNEOUS), drop to the valley floor and the Merced River (label: SEDIMENTARY), then climb east out of the valley over the high country to Mount Dana (label: METAMORPHIC). One label at a time.",
    hold: "At each stop, the camera slowly orbits the labeled rock while the label stays up."
  },
  camera: "Tunnel View → El Capitan face → valley floor → east over Tuolumne Meadows → Mount Dana.",
  cslo: [4], duration: 40,
  notes: ``
},
{
  id: "rockcycle", layout: "bullets", black: true,
  title: "The Rock Cycle",
  bullets: [
    "Magma cools → igneous rock (granite)",
    "Weathering and erosion → sediment",
    "Deposition and cementing → sedimentary rock",
    "Heat and pressure → metamorphic rock",
    "Melting → magma again"
  ],
  cues: ["Cooling → igneous", "Weathering → sediment", "Cementing → sedimentary", "Heat & pressure → metamorphic", "Melting → magma"],
  live: {
    timelapse: "Fade to black. A simple rock-cycle infographic draws itself: arrows link magma, igneous, sediment, sedimentary and metamorphic, each with a small icon.",
    hold: "A glowing dot keeps traveling around the cycle, lighting up each step; Yosemite's three rocks sit on their spots."
  },
  camera: "Flat 2D infographic on black.",
  cslo: [4], duration: 22,
  notes: ``
},
{
  id: "today", layout: "bullets",
  title: "Yosemite Valley Today",
  bullets: [
    "El Capitan: a huge granite cliff",
    "Half Dome: rounded on top, one sheer face",
    "Bridalveil Fall: drops out of a side valley high on the wall",
    "U-shaped valley: steep walls, flat floor",
    "Talus: piles of broken rock at the base of the cliffs",
    "How did it get like this?"
  ],
  cues: ["El Capitan", "Half Dome", "Bridalveil Fall", "U-shaped valley", "Talus", "How did it get like this?"],
  live: {
    timelapse: "Fade up from black straight into the Tunnel View point of view in 3D.",
    hold: "Real-time ambience: clouds drift, mist moves across the valley floor, Bridalveil Fall flows, trees sway slightly."
  },
  camera: "Tunnel View, matching slide 2.",
  cslo: [7], duration: 20,
  notes: ``
},
{
  id: "rewind", layout: "bullets",
  title: "Rewinding Time",
  bullets: [
    "Rewind about 500 million years",
    "Then play it forward to watch the valley get built"
  ],
  cues: ["Rewind 500 million years", "Then play it forward"],
  live: {
    timelapse: "Everything un-happens in reverse, about 15 seconds: trees vanish, the lake refills then drains, glaciers grow back and shrink, the valley closes into a V and then flattens, the range sinks, granite gets buried, volcanoes rise and sink, and the land drops under the sea. A clock counts back to 500 million years ago.",
    hold: "Gentle waves on an empty ancient sea."
  },
  camera: "Stays on Tunnel View, then rises slowly as the land sinks.",
  cslo: [7], duration: 18,
  notes: ``
},
{
  id: "seafloor", layout: "bullets",
  title: "An Ancient Seafloor",
  era: "About 500–400 million years ago",
  bullets: [
    "The future Yosemite area is under the sea",
    "Rivers carry sediment off the land into the ocean",
    "Sand and lime mud settle in layers → sandstone and limestone",
    "Much later, heat and pressure turn them into quartzite and marble"
  ],
  cues: ["Under the sea", "Sand & lime mud layers", "→ sandstone, limestone", "Later → quartzite, marble"],
  processes: { C: ["Deposition of sediment layers"], D: ["Weathering and erosion of the land that supplied the sediment"] },
  live: {
    timelapse: "Layers of sediment pile up on the seafloor, one band at a time, until there's a thick stack.",
    hold: "Light ripples through the water; fine sediment keeps drifting down."
  },
  camera: "Underwater, across the seabed.",
  cslo: [4, 7], duration: 20,
  notes: ``
},
{
  id: "subduction", layout: "bullets",
  title: "Subduction Builds Volcanoes",
  era: "Starting about 220 million years ago",
  bullets: [
    "The Farallon Plate (oceanic) sinks under the North American Plate",
    "Ocean–continent convergent boundary",
    "Water from the sinking plate helps the mantle melt",
    "Magma rises and builds composite volcanoes (stratovolcanoes), like the Andes",
    "- Not shield volcanoes or cinder cones: tall, steep, explosive, andesite lava",
    "Compression folds and faults the older rock"
  ],
  cues: ["Farallon Plate subducts", "Ocean–continent boundary", "Mantle melts", "Composite volcanoes", "Folding & faulting"],
  processes: { C: ["Volcanic activity", "Crustal deformation (folding, faulting)"], D: ["Erosion starts wearing the volcanoes down as soon as they form"] },
  live: {
    timelapse: "Cutaway: the oceanic plate slides under the continent, magma rises, and a chain of stratovolcanoes grows up out of the land.",
    hold: "The plate keeps creeping slowly; the volcanoes smoke and an occasional small eruption puffs ash."
  },
  camera: "Side-on cross-section, then rise to the volcano tops.",
  cslo: [5, 7], duration: 26,
  notes: ``
},
{
  id: "batholith", layout: "bullets",
  title: "Plutons Build a Batholith",
  era: "Mostly 105–85 million years ago",
  bullets: [
    "Most magma never erupts; it collects miles below the volcanoes",
    "Each body cools slowly into a pluton → coarse, phaneritic granite",
    "Pluton after pluton (about 35 in Yosemite) merge into the Sierra Nevada Batholith",
    "Same magma erupted vs. cooled: rhyolite ↔ granite, andesite ↔ diorite",
    "The heat bakes the rock around it (contact metamorphism)",
    "Subduction and granite-making stop about 65 million years ago"
  ],
  cues: ["Magma cools underground", "Plutons → granite", "Sierra Nevada Batholith", "Rhyolite ↔ granite", "Contact metamorphism", "Ends ~65 million years ago"],
  processes: { C: ["Igneous intrusion (plutons)", "Contact metamorphism"], D: ["Weathering and erosion of the volcanoes above"] },
  live: {
    timelapse: "Cutaway under the volcanoes: magma blobs rise one after another, glow orange, then cool to gray granite and lock together into one huge batholith. Meanwhile the volcanoes above slowly wear lower.",
    hold: "Last magma body still faintly glowing and pulsing; heat shimmer above it; volcanoes steam quietly."
  },
  camera: "X-ray / cutaway view straight through the mountains.",
  cslo: [4, 5, 7], duration: 30,
  notes: ``
},
{
  id: "unroofing", layout: "bullets",
  title: "Erosion Unroofs the Batholith",
  era: "About 85–15 million years ago",
  bullets: [
    "Weathering and erosion wear the volcanoes away",
    "The rock on top of the granite is stripped off",
    "Removing that weight lets the granite rise",
    "Eroded sediment is carried west and deposited in basins"
  ],
  cues: ["Volcanoes erode away", "Granite exposed", "Weight off → granite rises", "Sediment carried west"],
  processes: { D: ["Weathering", "Erosion"], C: ["Deposition of the eroded sediment to the west"] },
  live: {
    timelapse: "Volcanoes shrink layer by layer over tens of millions of years until pale granite domes break through the surface. Streams carry the debris off to the west.",
    hold: "Rain falls on the exposed granite; small streams keep running off toward the west."
  },
  camera: "Slow orbit as the surface lowers.",
  cslo: [6, 7], duration: 22,
  notes: ``
},
{
  id: "exfoliation", layout: "bullets",
  title: "Exfoliation and Weathering",
  bullets: [
    "With the weight gone, the granite expands and cracks in curved sheets (sheeting joints)",
    "The sheets peel off (exfoliation) → rounded domes",
    "Frost wedging: water freezes in cracks and widens them",
    "Chemical weathering: water breaks feldspar down into clay",
    "The loose grains wash downhill and pile up as sediment"
  ],
  cues: ["Sheeting joints", "Exfoliation → domes", "Frost wedging", "Feldspar → clay"],
  processes: { D: ["Physical weathering (exfoliation, frost wedging)", "Chemical weathering"], C: ["Deposition of the weathered grains"] },
  live: {
    timelapse: "Close on a granite dome: curved slabs crack and peel off one after another, rounding the dome.",
    hold: "Freeze-thaw cycle in real time: frost forms in a crack and melts; small grains trickle down the slope."
  },
  camera: "Low angle on a dome.",
  cslo: [6, 7], duration: 22,
  notes: ``
},
{
  id: "uplift", layout: "bullets",
  title: "Uplift and Tilt",
  era: "Starting about 20–10 million years ago",
  bullets: [
    "A fault system on the east side lets the Sierra Nevada rise as a block",
    "The block tilts toward the west",
    "Timing is debated: about 20 million years ago (NPS geology page) or about 10 (NPS Geodiversity Atlas, USGS)",
    "It's still rising: about 4 cm per 100 years at Mount Dana",
    "Volcanoes erupt here again 20–5 million years ago",
    "Steeper slopes make erosion faster"
  ],
  cues: ["Sierra rises as a block", "Tilts west", "~20 or ~10 million years ago", "Still rising", "Volcanoes again", "Steeper → faster erosion"],
  processes: { C: ["Tectonic uplift", "Crustal deformation (faulting, tilting)", "Volcanic activity"], D: ["Faster erosion on the steeper slopes"] },
  live: {
    timelapse: "Pull way out: the whole range lifts on the east side along the fault and tilts west like a trapdoor.",
    hold: "Small fault jolts every few seconds; dust shakes off the east-side cliffs."
  },
  camera: "Wide, from the south, so the tilt reads clearly.",
  cslo: [5, 7], duration: 24,
  notes: ``
},
{
  id: "river", layout: "bullets",
  title: "The Merced River Cuts a V-Shaped Canyon",
  bullets: [
    "The tilt makes the Merced River steeper and faster",
    "Faster water grinds its bed down (downcutting) → a narrow V-shaped canyon",
    "The river drops its sediment where it slows down, downstream and on bends",
    "Side streams cut smaller canyons into the walls"
  ],
  cues: ["Steeper, faster river", "Downcutting → V canyon", "Sediment dropped downstream", "Side canyons"],
  processes: { D: ["Stream erosion (V-shaped downcutting)"], C: ["Deposition of river sediment"] },
  live: {
    timelapse: "The river saws down into the granite and the V gets deeper; long enough (about 10 s) for viewers to see it happen.",
    hold: "Timelapse slows to real time: the Merced River just flows at the bottom of the finished V, carrying sand."
  },
  camera: "Looking straight down the canyon from the west.",
  cslo: [6, 7], duration: 25,
  notes: ``
},
{
  id: "glaciers", layout: "bullets",
  title: "Glaciers Carve a U",
  era: "About 2.6 million to 15,000 years ago",
  bullets: [
    "More than 40 cold–warm cycles since 2.6 million years ago",
    "Early glaciers filled the valley with ice up to 4,000 ft thick",
    "Plucking: ice freezes onto cracked rock and pulls blocks out",
    "Abrasion: rock-filled ice grinds and polishes the walls",
    "V-shaped canyon → U-shaped valley",
    "The last glacier (Tioga, largest about 18,000 years ago) ended near Bridalveil Meadow and left a moraine"
  ],
  cues: ["40+ glacial cycles", "Ice up to 4,000 ft", "Plucking", "Abrasion", "V → U", "Tioga moraine"],
  processes: { D: ["Glacial erosion (plucking, abrasion)"], C: ["Deposition of moraines and erratic boulders"] },
  live: {
    timelapse: "Ice fills the V, grinds it wider into a U, then melts back, dropping a moraine. Long and obvious (about 12 s).",
    hold: "Real time: the glacier's front creaks and calves small blocks into a meltwater stream; then the clip loops smoothly back to the V and runs again."
  },
  camera: "Cross-section view down the valley's length so the V-to-U change is obvious.",
  cslo: [6, 7], duration: 30,
  notes: ``
},
{
  id: "hanging", layout: "bullets",
  title: "Hanging Valleys and Waterfalls",
  bullets: [
    "The main glacier was thicker and cut deeper than the side glaciers",
    "When the ice melted, side valleys were left hanging high on the walls",
    "Hanging waterfalls: Bridalveil, Yosemite, Sentinel and Ribbon Falls",
    "Side streams build small fans of sediment where they reach the floor"
  ],
  cues: ["Main glacier cut deeper", "Side valleys left hanging", "Bridalveil, Yosemite, Sentinel, Ribbon Falls", "Sediment fans"],
  processes: { D: ["Glacial erosion"], C: ["Deposition of sediment fans below the falls"] },
  live: {
    timelapse: "The main glacier melts back, leaving the side valleys stranded high; Bridalveil Fall switches on.",
    hold: "Bridalveil Fall pours in real time with drifting spray; the camera drifts slowly in front of the fall and the hanging valley above it."
  },
  camera: "Down into the valley's west end, facing Bridalveil Fall with its hanging valley above.",
  cslo: [6, 7], duration: 20,
  notes: ``
},
{
  id: "halfdome", layout: "bullets",
  title: "Half Dome",
  bullets: [
    "Half Dome was not cut in half: glaciers scraped along a big vertical fracture",
    "Ice never covered its top; exfoliation rounded it"
  ],
  cues: ["Not cut in half", "Glaciers along a fracture", "Exfoliation rounds the top"],
  processes: { D: ["Glacial erosion", "Exfoliation"] },
  live: {
    timelapse: "Up the valley from Bridalveil Fall to Half Dome while the light turns gold.",
    hold: "Slow orbit of Half Dome."
  },
  camera: "Up the middle of the valley, then Half Dome in profile.",
  cslo: [6, 7], duration: 14,
  notes: ``
},
{
  id: "lake", layout: "bullets",
  title: "Lake Yosemite",
  era: "About 15,000 years ago",
  bullets: [
    "The glacier melts back; its moraine dams the valley",
    "Meltwater fills it: Lake Yosemite",
    "Rivers erode sediment upstream and dump it in the lake",
    "Sand and silt fill the lake (up to about 300 ft) → today's flat valley floor"
  ],
  cues: ["Moraine dams the valley", "Lake Yosemite", "Sediment fills it", "→ flat valley floor"],
  processes: { C: ["Deposition of lake sediment"], D: ["Erosion upstream that supplied the sediment"] },
  live: {
    timelapse: "Water fills the U behind the moraine; sediment builds up from the bottom until the lake is gone and meadow and forest take over.",
    hold: "Real time: the Merced River meanders across the new meadow; grass and trees move in the wind."
  },
  camera: "Low over the water, looking east toward Half Dome.",
  cslo: [7], duration: 22,
  notes: ``
},
{
  id: "rockfall", layout: "bullets",
  title: "Today: Rockfall and Talus",
  bullets: [
    "Rockfall is now the most active geologic process in the park",
    "More than 1,000 rockfalls recorded in the past 150 years",
    "Triggers: water, freezing, earthquakes, roots, heat (often no clear trigger)",
    "Broken rock piles up as talus at the base of the cliffs",
    "1996, Happy Isles: about 30,000 m³ fell from near Glacier Point",
    "2017: a series of rockfalls from El Capitan's southeast face"
  ],
  cues: ["Most active process today", "1,000+ rockfalls in 150 years", "Triggers: water, ice, quakes", "Talus", "1996 Happy Isles · 2017 El Capitan"],
  processes: { D: ["Mass wasting (rockfall)", "Weathering"], C: ["Talus piling up", "Ongoing uplift"] },
  live: {
    timelapse: "Sped-up centuries: slabs break off the walls one after another and the talus piles grow at the base.",
    hold: "Back to real time: an occasional pebble skitters down the talus; dust settles; the river keeps flowing."
  },
  camera: "Looking up a cliff from the talus slope.",
  cslo: [6, 7], duration: 24,
  notes: ``
},
{
  id: "annotated", layout: "annotated",
  title: "Reading the Landscape",
  image: PHOTO,
  pins: [
    { x: 24, y: 30, side: "r", text: "El Capitan<br>C: granite intrusion · D: glacial erosion" },
    { x: 47, y: 45, side: "b", text: "Half Dome<br>D: glacial erosion, exfoliation" },
    { x: 72, y: 60, side: "r", text: "Bridalveil Fall (hanging valley)<br>D: glacial erosion" },
    { x: 64, y: 46, side: "r", text: "Cathedral Rocks<br>C: granite intrusion, uplift" },
    { x: 18, y: 70, side: "r", text: "Talus slope<br>D: mass wasting · C: talus builds up" },
    { x: 62, y: 84, side: "b", text: "Flat valley floor<br>C: lake sediment deposition" },
    { x: 50, y: 66, side: "t", text: "U-shaped valley<br>D: glacial erosion" }
  ],
  caption: "Constructive processes made the granite and raised it; destructive processes carved it into this valley.",
  live: {
    timelapse: "Camera settles on the exact Tunnel View over the snow-covered 3D valley; dusk turns to dawn; labels pop in one at a time.",
    hold: "Clouds and mist keep drifting slowly in the 3D layer behind the labels."
  },
  camera: "Lands precisely on the photo's framing.",
  cslo: [7], duration: 28,
  notes: ``
},
{
  id: "refs", layout: "bullets",
  title: "References",
  bullets: [
    "National Park Service. Geology, Yosemite National Park. nps.gov/yose/learn/nature/geology.htm",
    "National Park Service. Granite. nps.gov/yose/learn/nature/granite.htm",
    "National Park Service. Rockfall. nps.gov/yose/learn/nature/rockfall.htm",
    "National Park Service. Researching Past Glaciers in Yosemite. nps.gov/yose/learn/nature/tiogaglaciers.htm",
    "National Park Service. Geology Tour: Formation of Half Dome. nps.gov/places/000/geology-tour-formation-of-half-dome-stop-4.htm",
    "National Park Service. NPS Geodiversity Atlas: Yosemite National Park. nps.gov",
    "National Park Service. Rockfall in Yosemite National Park (news release, Sept. 2017). nps.gov",
    "U.S. Geological Survey. Geology of Yosemite National Park. usgs.gov",
    "U.S. Geological Survey. Bulletin 1221-E (Mount Dana area). pubs.usgs.gov",
    "California Division of Mines and Geology. Bulletin 182 (Lake Yosemite). nps.gov/parkhistory",
    "Photo: Tunnel View, Yosemite Valley, by Jess Lee",
    "3D terrain: AWS Terrain Tiles (Mapzen; USGS 3DEP and other public elevation data) and a Yosemite Valley lidar elevation model",
    "Built with three.js (MIT License). Fonts: Fraunces, Inter Tight, JetBrains Mono (SIL Open Font License)",
    "Sounds: U.S. National Park Service, public domain. Ocean surf: \"Oceanwavescrushing.ogg\" by Luftrum (freesound.org), CC BY 3.0, via Wikimedia Commons; trimmed and filtered"
  ],
  bulletSize: 22,
  live: { hold: "Fade to white." },
  camera: "None.",
  duration: 10,
  notes: ``
}
];
