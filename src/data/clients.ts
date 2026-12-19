// Client pages live at hobley.me/clients/<slug>.
// To add a client: copy one entry below, give it a new slug and a Drive folder link, then push.
// A client with `page` set has its own hand-built page (like VCO); everyone else gets the standard page.
export interface Client {
	slug: string;
	name: string;
	/** One line about the job, shown on the client list and their page. */
	job: string;
	year?: string;
	/** Google Drive folder that holds the client's files (the standard page links to it). */
	drive?: string;
	/** Hand-built page, if the client has one. */
	page?: string;
	/** Swatch colour on the client list. */
	colour?: string;
}

export const clients: Client[] = [
	{
		slug: 'vco',
		name: 'Vegan Camp Out',
		job: 'Festival photography: artists, talks and life around the site',
		year: '2026',
		page: '/clients/vco',
		drive: 'https://drive.google.com/drive/folders/17zRFH8e8Vm2VdWdNC4SUXayExs7W1p09',
		colour: '#3bb273',
	},
	// {
	// 	slug: 'new-client',
	// 	name: 'New Client',
	// 	job: 'Interior photography',
	// 	year: '2027',
	// 	drive: 'https://drive.google.com/drive/folders/PASTE_FOLDER_ID',
	// 	colour: '#2e86ab',
	// },
];

export const clientUrl = (c: Client) => c.page ?? `/clients/${c.slug}`;
