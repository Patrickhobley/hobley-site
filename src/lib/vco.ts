// VCO photos live in Google Drive. data/vco-photos.txt has one line per folder: "NAME:fileId fileId ...".
import list from '../data/vco-photos.txt?raw';

export const FOLDER = '17zRFH8e8Vm2VdWdNC4SUXayExs7W1p09';

const NAMES: Record<string, string> = {
	'AKALA': 'Akala', 'EARTHLING ED': 'Earthling Ed', 'FELDI': 'Feldi', 'GEORGE MONBIT': 'George Monbiot',
	'HIGH CONTRAST': 'High Contrast', 'HIGH CONTRAST VIDEOS': 'High Contrast videos', 'JME': 'JME', 'MACKA B': 'Macka B', 'McDERMOTT & NORTH': 'McDermott & North',
	'MIKE THE VEGAN': 'Mike the Vegan', 'MOBY': 'Moby', 'RENAME': 'More artists', 'TAYLOR T': 'Taylor T',
	'ZAC POLANSKI': 'Zac Polanski', 'OTHER': 'Around the festival',
};

const folders = list.trim().split('\n').map((line) => {
	const [key, ids] = line.split(':');
	return { name: NAMES[key] ?? key, ids: ids.trim().split(' '), video: key.endsWith('VIDEOS') };
});

// "Around the festival" goes first, then the artists.
export const groups = [...folders].sort((a, b) => Number(b.name === NAMES.OTHER) - Number(a.name === NAMES.OTHER));
