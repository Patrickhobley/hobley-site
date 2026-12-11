// @ts-check
import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";

// Dark version of hobley.me, served from dark.hobley.me only.
export default defineConfig({
	site: "https://dark.hobley.me",
	adapter: cloudflare({
		platformProxy: {
			enabled: true,
		},
	}),
});
