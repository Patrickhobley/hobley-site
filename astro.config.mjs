// @ts-check
import { defineConfig } from "astro/config";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";

import cloudflare from "@astrojs/cloudflare";

// https://astro.build/config
export default defineConfig({
	site: "https://hobley.me",
	integrations: [mdx(), sitemap({ filter: (page) => !/\/(vco|real|clients)(\/|$)/i.test(page) })],
	adapter: cloudflare({
		platformProxy: {
			enabled: true,
		},
	}),
});
