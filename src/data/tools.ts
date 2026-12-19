// Everything on hobley.me/other. Add a line here when a new sub-site or tool goes live.
export interface Tool {
	title: string;
	url: string;
	about: string;
}
export interface ToolGroup {
	title: string;
	colour: string;
	items: Tool[];
}

export const toolGroups: ToolGroup[] = [
	{
		title: 'Photo & print',
		colour: '#e4572e',
		items: [
			{ title: 'Gallery', url: '/gallery/', about: 'Festival, live music and protest photos in a scrolling feed.' },
			{ title: 'Photo book guide', url: '/book', about: 'Make a hand-sewn slot-in photo book, with videos and print templates.' },
		],
	},
	{
		title: 'Clients',
		colour: '#3bb273',
		items: [
			{ title: 'Client pages', url: '/clients', about: 'Private download pages for each client job.' },
			{ title: 'VCO photos', url: '/clients/vco', about: 'Vegan Camp Out 2026: browse and download every high-res photo.' },
		],
	},
	{
		title: 'Stream',
		colour: '#7768ae',
		items: [
			{ title: 'Soundboard', url: '/sounds', about: 'Play meme sounds, text-to-speech and voice notes live on stream.' },
			{ title: 'Donate', url: '/donate', about: 'Tip the stream. Donations get read out on screen.' },
			{ title: 'Alerts overlay', url: '/alerts', about: 'The stream overlay that plays sounds and reads donations (for OBS and IRL Pro).' },
		],
	},
	{
		title: 'Travel',
		colour: '#2e86ab',
		items: [
			{ title: 'London bus tracker', url: '/bus', about: 'Every London bus live on a map, with night services.' },
			{ title: 'Buses across England', url: '/mainbus', about: 'Live buses outside London. Use your location to find nearby routes.' },
			{ title: 'UK train times', url: '/mainline', about: 'Live National Rail departure boards for any station.' },
			{ title: 'Real time trains', url: '/real', about: 'Detailed live train tracking, built for mystery shopping trips.' },
		],
	},
	{
		title: 'Finders',
		colour: '#f2a900',
		items: [
			{ title: 'UK sauna finder', url: '/sauna', about: 'Saunas across the UK on a map, with booking and social links.' },
		],
	},
];
