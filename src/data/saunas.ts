// UK saunas for /sauna. Updated December 2026.
// Only saunas with their own website, booking page or social account are listed, and a link is
// only added once it has been seen for real. Closed or doubtful places stay off.
// Names waiting to be checked are in saunas-to-check.md.
// Pins are approximate (the town, beach or lake).
// [name, place, setting, lat, lng, links, note]
// setting: s = by the sea, w = lake or river, t = town or city, c = countryside
// lat/lng 0 = no fixed spot (listed, but not pinned)

export type Setting = 's' | 'w' | 't' | 'c';
export type Feature = 'cold' | 'wood' | 'float' | 'mobile' | 'community';
export type Links = { book?: string; web?: string; ig?: string; fb?: string };
type Row = [string, string, Setting, number, number, Links, string?];

const ig = (handle: string) => `https://www.instagram.com/${handle}/`;
const csb = { web: 'https://www.community-sauna.co.uk' };
const banya = { web: 'https://gobanya.co.uk' };
const saltwater = { web: 'https://www.thesaltwatersauna.com' };
const sawnaBach = { web: 'https://www.saunawales.co.uk/' };
const lunaHut = { web: 'https://www.lunahutsauna.co.uk/' };
const devonCommunity = { web: 'https://www.devoncommunitysauna.co.uk/' };

const regions: Record<string, Row[]> = {
	London: [
		['Community Sauna Baths Hackney Wick', 'Hackney Wick', 't', 51.5434, -0.0252, { web: 'https://www.community-sauna.co.uk/hackney-wick-sauna' }, 'Not-for-profit community sauna with ice baths.'],
		['Community Sauna Baths Stratford', 'Stratford', 't', 51.5416, -0.0033, csb, 'Not-for-profit community sauna.'],
		['Community Sauna Baths Camberwell', 'Ruskin Park, Camberwell', 't', 51.466, -0.0935, csb, 'Not-for-profit community sauna.'],
		['Community Sauna Baths Walthamstow', 'Walthamstow', 't', 51.583, -0.0205, csb, 'Not-for-profit community sauna.'],
		['Rooftop Saunas Hackney', 'Netil House, London Fields', 't', 51.5399, -0.0596, { web: 'https://rooftopsaunas.com' }, 'Rooftop sauna with cold plunge barrels.'],
		['Rooftop Saunas Brixton', 'Brixton', 't', 51.462, -0.113, { web: 'https://rooftopsaunas.com/locations/brixton/' }, 'Rooftop sauna.'],
		['arvo sauna', 'Walthamstow', 't', 51.586, -0.019, { web: 'https://arvosauna.co.uk' }, 'Three cold plunge pools.'],
		['Banya No.1 Hoxton', 'Hoxton', 't', 51.5313, -0.083, banya, 'Russian-style banya.'],
		['Banya No.1 Chiswick', 'Chiswick', 't', 51.4925, -0.263, banya, 'Russian-style banya.'],
		['Sauna Social Club', 'Peckham', 't', 51.472, -0.069, { web: 'https://saunasocialclub.co.uk' }, 'Sauna and ice baths.'],
		['Sweheat Sauna', 'Royal Docks', 't', 51.508, 0.02, { web: 'https://www.sweheatsauna.co.uk/' }],
	],
	'South East': [
		['Beach Box', 'Madeira Drive, Brighton', 's', 50.817, -0.123, { book: 'https://beachboxspa.co.uk/book-now/', web: 'https://beachboxspa.co.uk/' }, 'Wood-fired saunas on the beach.'],
		['Luna Hut Sauna', 'Brighton', 's', 50.82, -0.146, lunaHut],
		['Luna Hut Sauna Eastbourne', 'Eastbourne', 's', 50.766, 0.29, lunaHut],
		['Sun of a Beach Sauna', '59 Church Road, Hove', 't', 50.828, -0.17, { ig: ig('sunofabeach.sauna') }],
		['Saltdean Lido Sauna', 'Saltdean Lido, Brighton', 'w', 50.802, -0.039, { ig: ig('saltdeanlidosauna') }],
		['The Wandering Wild Spa', 'Saltdean Lido, Brighton', 'w', 50.803, -0.036, { ig: ig('thewanderingwildspa') }],
		['South Downs Sauna', 'The Grain Store, near Lewes', 'c', 50.873, 0.0, { web: 'https://southdownssaunalewes.com/' }, 'Woodland sauna by the South Downs Way.'],
		['Wild Spa Wowo', 'near Uckfield', 'c', 50.99, 0.04, { web: 'https://wildspawowo.co.uk' }],
		['Sauna Yoku', 'Holmsted Farm, Haywards Heath', 'w', 51.006, -0.143, { web: 'https://www.saunayoku.com/' }, 'Wood-fired sauna, cold plunge and wild swimming.'],
		['Löyly Lindfield', 'Lindfield', 't', 51.01, -0.077, { book: 'https://www.loylylindfield.co.uk/book-a-sauna', web: 'https://www.loylylindfield.co.uk/' }, 'Shared sessions seven days a week, with a cold plunge.'],
		['Kindred Sauna', 'Knepp estate, Dial Post', 'w', 50.975, -0.36, { web: 'https://www.kindredsauna.com' }, 'Wood-fired Nordic sauna with a swimming pond.'],
		['Samphire Sauna', 'Hastings Pier', 's', 50.855, 0.573, { web: 'https://www.samphiresauna.co.uk/', ig: ig('samphire_sauna') }, 'Wood-fired sauna by the sea.'],
		['Fire, Salt & Sea', 'Worthing', 's', 50.81, -0.37, { web: 'https://firesaltsea.co.uk', ig: ig('fire_salt_sea_') }],
		['Rewild Sauna', 'Bracklesham Bay', 's', 50.762, -0.862, { ig: ig('rewild.sauna') }],
		['Sea Scrub Sauna Margate', 'Margate', 's', 51.388, 1.378, { web: 'https://www.seascrubsauna.co.uk/margate' }],
		['Sea Scrub Sauna Whitstable', 'Whitstable', 's', 51.362, 1.025, { web: 'https://seascrubsauna.co.uk/' }],
		['Sea Scrub Sauna Folkestone', 'Harbour Arm, Folkestone', 's', 51.077, 1.185, { book: 'https://seascrubsauna.co.uk/folkestone/', web: 'https://seascrubsauna.co.uk/' }],
		['Dulcie community sauna', 'Walpole Bay, Margate', 's', 51.391, 1.397, { ig: ig('peoplecareplanetcaresauna') }, 'Volunteer-run community sauna, free to use. Previously People Care Planet Care.'],
		['Rebels', 'Dover', 's', 51.124, 1.317, { ig: ig('rebels_dover') }],
		['Slomo (Slow Motion Sauna)', 'Freshwater Bay, Isle of Wight', 's', 50.669, -1.51, { web: 'https://slomo.me' }, 'Wood-fired saunas, ice baths and cold plunges.'],
		['Andark Lake sauna', 'near Southampton', 'w', 50.88, -1.29, { web: 'https://andarklake.co.uk/sauna' }],
		['Wild Sauna at The Yard', 'Chilton Candover', 'c', 51.135, -1.155, { web: 'https://wild-sauna.com/' }],
		['Leys Farm wild sauna', 'Swerford, near Chipping Norton', 'c', 51.98, -1.46, { web: 'https://leysfarmswerford.co.uk/wild-sauna/' }],
		['Farm Fit sauna', 'Oxfordshire', 'c', 0, 0, { web: 'https://farm-fit.co.uk/sauna/' }],
	],
	'South West': [
		['The Saltwater Sauna Sandbanks', 'Sandbanks Beach, Poole', 's', 50.683, -1.948, saltwater],
		['The Saltwater Sauna Avon Beach', 'Avon Beach, Christchurch', 's', 50.735, -1.735, saltwater],
		['Studland Sauna Hut', 'Studland', 's', 50.643, -1.945, { ig: ig('studlandsaunahut') }],
		['The Island Sauna', 'Portland', 's', 50.562, -2.44, { ig: ig('the_islandsauna') }],
		['Seaside Sauna Haus', 'Seatown Beach', 's', 50.722, -2.822, { web: 'http://seasidesaunahaus.co.uk' }],
		['Devon Community Sauna Teignmouth', 'Teignmouth seafront', 's', 50.547, -3.493, devonCommunity, 'Not-for-profit community sauna.'],
		['Devon Community Sauna Exmouth', 'Sideshore, Exmouth', 's', 50.613, -3.413, devonCommunity, 'Not-for-profit community sauna.'],
		['Shoreline Sauna', 'Lyme Regis', 's', 50.724, -2.935, { ig: ig('shorelinesauna') }],
		['Hálogi', 'Brixham', 's', 50.396, -3.515, { web: 'https://halogico.com' }],
		['Sea Sauna Saunton', 'Saunton, north Devon', 's', 51.118, -4.22, { web: 'https://www.seasauna.co.uk/', ig: ig('seasauna') }],
		['Ocean Soul Sauna', 'Bude', 's', 50.83, -4.551, { web: 'https://www.oceansoulsauna.co.uk/' }],
		['Olla Hiki Sauna', 'Newquay', 's', 50.417, -5.09, { book: 'https://ollahikisauna.as.me/schedule/fdaf5734/' }],
		['Saunas by the Sea', 'Polzeath', 's', 50.574, -4.916, { web: 'https://saunasbythesea.co.uk' }],
		['Kiln Sauna', 'Gyllyngvase Beach, Falmouth', 's', 50.143, -5.069, { web: 'https://www.kilnsauna.com/' }],
		['Rising Embers Sauna', 'Penzance', 's', 50.118, -5.533, { book: 'https://risingembers.com/products/1-hour-sauna-session' }],
		['Orchard Sauna', 'Bristol', 't', 51.455, -2.59, { book: 'https://www.orchardsauna.co.uk/book-in', web: 'https://www.orchardsauna.co.uk/' }],
		['Black Swan Sauna', 'Bradford-on-Avon', 't', 51.347, -2.251, { ig: ig('blackswansauna') }],
	],
	'East of England': [
		['Sauna Box', 'Norfolk and Suffolk coast', 's', 52.79, 1.604, { book: 'https://saunabox.co.uk/book', web: 'https://saunabox.co.uk' }, 'Moves around, so check the calendar before you go.'],
		['Sauna in the Woods', 'Norwich', 'w', 52.64, 1.28, { ig: ig('saunainthewoodsnr13') }],
		['Wonderwild', 'Woodbastwick, Norfolk Broads', 'w', 52.69, 1.45, { web: 'https://www.wewonderwild.com/' }],
		['The Roaming Sauna', 'West Stow, near Bury St Edmunds', 'c', 52.31, 0.64, { web: 'https://www.theroamingsauna.com/' }],
	],
	Midlands: [
		['Suku Sauna', 'Towcester', 'c', 52.133, -0.99, { web: 'https://www.sukusaunas.co.uk/' }],
	],
	'North West': [
		['Wyld Sauna', "Prince's Dock, Liverpool", 'w', 53.409, -2.998, { web: 'https://www.wyldsauna.com', ig: ig('wyldsauna') }, 'Floating sauna with a dock plunge and ice baths.'],
		['Mersea Sauna', 'Crosby Beach', 's', 53.485, -3.047, { web: 'https://merseasauna.com' }, 'Family-run sauna by the beach.'],
		['The Hot Place', 'Thurstaston, Wirral', 's', 53.345, -3.15, { web: 'https://thehotplace.co.uk' }, 'Converted horsebox, community and private sessions.'],
		['Detox Wirral', 'Leasowe Bay and West Kirby', 's', 53.413, -3.125, { web: 'https://detoxwirral.co.uk' }, 'Two spaces near the beach, with ice baths.'],
		['The Good Sauna', 'Manchester', 't', 53.475, -2.252, { web: 'https://thegoodsauna.co.uk' }, 'Wood-fired sauna with cold plunges.'],
		['Coald Club', 'Tarporley', 'c', 53.158, -2.668, { web: 'https://coaldclub.co.uk' }, '12-person sauna and ice bath.'],
		["La'al Sauna", 'Lake Coniston', 'w', 54.355, -3.072, { book: 'https://www.laalsauna.co.uk/product/laal-sauna/', web: 'https://www.laalsauna.co.uk', ig: ig('laalsauna') }, 'Wood-fired, on the lake shore.'],
		['Fellside Sauna', 'Derwentwater and Ullswater', 'w', 54.592, -3.165, { web: 'https://fellsidesauna.com' }, 'Sauna on wheels at Lingholm, plus one on Ullswater.'],
		['Wild Sauna Experience (Zen Den)', 'Lancashire', 'w', 0, 0, { web: 'https://zendenwellbeing.co.uk' }, 'Mobile wood-fired sauna at beaches and lakes.'],
	],
	'North East & Yorkshire': [
		['Steam + Salt', 'Longsands Beach, Tynemouth', 's', 55.024, -1.425, { web: 'https://steamandsalt.co.uk' }, 'Two wood-fired saunas overlooking the beach.'],
		['Earth Bond', 'South Shields', 's', 54.999, -1.418, { web: 'https://earthbond.uk' }, 'Beach sauna and sea dips.'],
		['Snug Sauna', 'Seaton Sluice', 's', 55.084, -1.474, { web: 'https://snugsauna.co.uk' }, 'Converted horsebox in the dunes.'],
		['Sauna Hetta', 'Druridge Bay', 's', 55.275, -1.565, { web: 'https://saunahetta.com' }, 'Seasonal wood-fired sessions with cold plunges.'],
		['Saela Sauna', 'Ouseburn, Newcastle', 't', 54.975, -1.591, { web: 'https://saelasauna.co.uk' }, 'Sauna and cold plunge.'],
		['Northumbria Sauna', 'near Ponteland', 'w', 55.05, -1.79, { web: 'https://northumbriansauna.co.uk' }, 'Sauna tents and a trailer, with a lake dip.'],
		['Riverdale Sauna', 'near Ripon', 'w', 54.15, -1.56, { web: 'https://riverdaleyorkshire.co.uk' }, 'Wood-fired, beside the River Ure.'],
		['Hilltop Sauna', 'Scarborough', 'c', 54.28, -0.43, { web: 'https://hilltopsauna.co.uk' }, 'Wood-fired sauna tents and a natural pond.'],
		['iglu sauna', 'Hebden Bridge', 't', 53.742, -2.012, { web: 'https://www.iglusauna.co.uk' }, 'Sauna and plunge. Also in Slaithwaite.'],
		['Roots & Rocks Sauna', 'Hardcastle Crags, Hebden Bridge', 'c', 53.762, -2.032, { web: 'https://rootsandrocks.co.uk' }, 'Woodland sauna.'],
		['Whitby Wellbeing', 'Whitby and the Yorkshire coast', 's', 54.487, -0.615, { web: 'https://whitbywellbeing.com' }, 'Mobile and riverside saunas.'],
		['Pool Bridge Farm', 'near York', 'w', 53.91, -0.98, { web: 'https://www.poolbridge.co.uk' }, 'Five lakeside wood-fired saunas.'],
		['Dip & Dales Co', 'Draughton, near Skipton', 'c', 53.96, -1.94, { web: 'https://thedipanddalesco.com' }, 'Horsebox sauna at a campsite.'],
		['Hewn', 'near Richmond', 'c', 54.4, -1.74, { web: 'https://hewnyorkshire.co.uk' }, 'Finnish-made sauna with a cold drench shower.'],
	],
	Scotland: [
		['Braan Sauna', 'The Taybank, Dunkeld', 'w', 56.565, -3.586, { web: 'https://www.thetaybank.co.uk/sauna' }],
		['Elie Seaside Sauna', 'Elie Harbour, Fife', 's', 56.186, -2.817, { book: 'https://www.elieseasidesauna.com/shore-sauna/', web: 'https://www.elieseasidesauna.com/' }],
		['St Andrews Seaside Sauna', 'St Andrews', 's', 56.343, -2.802, { web: 'https://standrewsseasidesauna.com/' }],
		['Cellardyke Seaside Sauna', 'Cellardyke Harbour, Fife', 's', 56.227, -2.69, { book: 'https://cellardykeseasidesauna.com/book/', web: 'https://www.cellardykeseasidesauna.com/', ig: ig('cellardykeseasidesauna'), fb: 'https://www.facebook.com/share/14Ves12quQ/' }],
		['Seaway Sauna', 'Monifieth', 's', 56.479, -2.817, { web: 'https://seawaysauna.co.uk/' }],
		['Largo Castaway Sauna', 'Lower Largo', 's', 56.213, -2.937, { web: 'https://largocastawaysauna.co.uk/' }],
		['Escape Sauna', 'North Berwick', 's', 56.058, -2.72, { web: 'https://escapesauna.co.uk/' }],
		['Hot & Bothy', 'Archerfield, East Lothian', 'c', 56.045, -2.82, { web: 'https://hotandbothysauna.co.uk/' }],
		['Puffin Sauna', 'Leith Links, Edinburgh', 't', 55.972, -3.163, { web: 'https://www.puffinsauna.co.uk/' }, 'Community-run, wood-fired, with a cold plunge.'],
		['SoulWater Sauna Granton', 'Granton, Edinburgh', 's', 55.983, -3.23, { web: 'https://soulwatersauna.com/', ig: ig('soulwatersauna_granton') }, 'Wood-fired sauna.'],
		['SoulWater Sauna Portobello', 'Portobello Beach, Edinburgh', 's', 55.955, -3.113, { web: 'https://soulwatersauna.com/', ig: ig('soulwatersauna') }, 'Wood-fired sauna.'],
		['SoulWater Sauna Dalkeith', 'Dalkeith', 't', 55.894, -3.068, { web: 'https://soulwatersauna.com/', ig: ig('soulwatersauna_dalkeith') }],
		['Spear Sauna', 'Lost Shore Surf Resort, Newbridge', 'w', 55.925, -3.41, { web: 'https://www.spearsauna.co.uk/' }, 'Wood-fired, beside the wave pool.'],
		['Glasgow Community Sauna', 'Glasgow', 't', 55.861, -4.25, { web: 'https://www.glasgowcommunitysauna.co.uk/' }],
		['Amberwave', 'Glasgow', 't', 55.864, -4.265, { web: 'https://www.amberwavesauna.com/' }],
		['The Wild Heat', 'Partick, Glasgow', 't', 55.87, -4.31, { web: 'https://www.thewildheat.co.uk/' }],
		['Hot Tottie', 'Luss, Loch Lomond and Mugdock', 'w', 56.101, -4.638, { book: 'https://hot-tottie.com/book-floating-sauna/', web: 'https://hot-tottie.com/' }, 'Includes a floating sauna.'],
		['West Coast Wellness', 'Loch Fyne', 'w', 56.1, -5.28, { book: 'https://www.westcoastwellnessuk.com/book-now', web: 'https://www.westcoastwellnessuk.com/' }],
		['Hot Box, Taymouth Marina', 'Kenmore, Loch Tay', 'w', 56.586, -4.0, { web: 'https://www.taymouthmarina.com/hot-box-spa/' }],
		['Sauna at the Kings', 'Cullen Beach', 's', 57.693, -2.825, { ig: ig('saunaatthekings') }],
		['Watershed Sauna', 'Findhorn Beach', 's', 57.662, -3.61, { web: 'https://watershedsauna.com' }],
		['Suilanu sauna', 'Isle of Skye', 'c', 57.41, -6.2, { web: 'https://suilanu.com/skye-stay-sauna/' }],
		['Saltbox Sauna', 'Isle of Lewis', 's', 58.21, -6.39, { web: 'https://saltboxsauna.co.uk/' }],
		['Haar Sauna', "St Ninian's Beach, Shetland", 's', 59.972, -1.34, { book: 'https://www.haarsauna.com/book', web: 'https://www.haarsauna.com/' }, 'Wood-fired sauna on wheels.'],
	],
	Wales: [
		['Sauna Flô', 'Penarth Marina', 'w', 51.45, -3.172, { web: 'https://saunaflo.co.uk' }, 'Floating sauna and ice bath.'],
		['The Outdoor Sauna', 'Bridgend', 't', 51.507, -3.577, { web: 'https://www.theoutdoorsauna.co.uk' }],
		['Tŷ Sawna', 'Oxwich Bay, Gower', 's', 51.555, -4.155, { web: 'https://www.tysawna.co.uk/', ig: ig('tysawna') }, 'Two wood-fired barrel saunas on the beach.'],
		['Y Sawna', "Keeper's Pond, Blaenavon", 'w', 51.79, -3.11, { web: 'https://www.sawna.co.uk' }],
		['Wildwater Sauna', 'North Pembrokeshire (moves around)', 's', 52.015, -4.905, { web: 'https://www.wildwatersauna.com/' }, 'Mobile sauna that moves between beaches.'],
		['Sawna Llosgi', 'Llangrannog', 's', 52.16, -4.47, { book: 'https://www.sawnallosgi.co.uk/book-a-sauna' }],
		['Sauna Môr', 'Aberdaron, Llŷn Peninsula', 's', 52.804, -4.712, { book: 'https://www.saunamor.co.uk/book', web: 'https://www.saunamor.co.uk', ig: ig('Sauna_mor'), fb: 'https://www.facebook.com/p/Sauna-M%C3%B4r-61560709349057/' }],
		['Sawna Criccieth', 'Criccieth', 's', 52.919, -4.233, { ig: ig('sawnacricciethsauna') }],
		['Sawna Bach Porth Tyn Tywyn', 'near Rhosneigr, Anglesey', 's', 53.215, -4.505, sawnaBach, 'Wood-fired, shared or private sessions.'],
		['Sawna Bach Llyn Padarn', 'Llanberis', 'w', 53.122, -4.117, sawnaBach, 'Wood-fired, shared or private sessions.'],
		['Brenig Sauna & Cold Dip', 'Llyn Brenig', 'w', 53.08, -3.525, { web: 'https://llynbrenig.com/sauna-and-cold-dip/' }, 'Lakeside sauna with a plunge pool.'],
	],
	'Northern Ireland': [
		['Sauna & Sea', 'Portstewart Strand', 's', 55.17, -6.735, { web: 'https://saunaandsea.co.uk/' }],
		['HotBox Sea Sauna', 'Benone Beach', 's', 55.166, -6.87, { web: 'https://www.hotboxseasauna.com/' }],
		['Galgorm Celtic Sauna', 'Galgorm, Ballymena', 'c', 54.85, -6.33, { web: 'https://www.galgorm.com/celtic-sauna.html' }],
		['The Wee Sauna', 'Portmuck', 's', 54.85, -5.73, { fb: 'https://www.facebook.com/theweesaunani/' }],
	],
};

export const SETTINGS: Record<Setting, { label: string; colour: string }> = {
	s: { label: 'By the sea', colour: '#2e86ab' },
	w: { label: 'Lake or river', colour: '#3bb273' },
	t: { label: 'Town or city', colour: '#e4572e' },
	c: { label: 'Countryside', colour: '#f2a900' },
};

export const REGIONS = Object.keys(regions);

// Features are only what a sauna's own note says, so a missing tag means "not listed", not "not there".
export const FEATURES: Record<Feature, { label: string; test: RegExp }> = {
	cold: { label: 'Cold water', test: /plunge|ice bath|cold dip|cold drench|swimming pond|wild swimming|lake dip|sea dip|natural pond/i },
	wood: { label: 'Wood-fired', test: /wood-fired|wood fired/i },
	float: { label: 'Floating', test: /floating/i },
	mobile: { label: 'Moves around', test: /moves around|mobile|on wheels|roaming/i },
	community: { label: 'Community', test: /community|not-for-profit/i },
};

const slugOf = (name: string) =>
	name
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');

export const saunas = REGIONS.flatMap((region) =>
	regions[region].map(([name, place, setting, lat, lng, links, note]) => {
		const text = `${name} ${note ?? ''}`;
		return {
			name,
			slug: slugOf(name),
			place,
			region,
			setting,
			lat: lat || null,
			lng: lat ? lng : null,
			links,
			note: note || '',
			tags: (Object.keys(FEATURES) as Feature[]).filter((key) => FEATURES[key].test.test(text)),
		};
	}),
).sort((a, b) => a.name.localeCompare(b.name));
