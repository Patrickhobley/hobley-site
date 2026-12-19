import type { APIRoute } from 'astro';

// Old address. Links already sent to clients go to the new page, keeping ?for= and ?folder=.
export const prerender = false;
export const GET: APIRoute = ({ url }) => Response.redirect(new URL('/clients/vco' + url.search, url), 301);
