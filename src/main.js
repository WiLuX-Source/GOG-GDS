const globalConfig = {
	discord: {
		enabled: false, // webhook url is read from the "webhook" script property
		username: "GOG GDS",
		avatar_url: undefined, // optional, e.g. "https://i.imgur.com/xxxxx.png"
	},
	telegram: {
		enabled: true, // token and chat id are read from the "telegram_token" and "telegram_chat_id" script properties
	},
};
/* You can configure config from above rest is script code. */
const script_properties = PropertiesService.getScriptProperties();
const cookies = script_properties.getProperty("cookie");
const webhook_url = script_properties.getProperty("webhook");
const telegram_token = script_properties.getProperty("telegram_token");
const telegram_chat_id = script_properties.getProperty("telegram_chat_id");
const telegram_thread_id = script_properties.getProperty("telegram_thread_id"); // optional, topic id in groups with topics enabled
const claim_url = "https://www.gog.com/giveaway/claim";
const homepage_url = "https://www.gog.com/en/";
/** Waits between tries when GOG doesn't answer or is overloaded. */
const retry_delays_ms = [2000, 5000, 10000];
const user_agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/117.0.0.0 Safari/537.36";
/**
 * Log lines collected during the run, sent by sendLogs() at the end of the run.
 * @type {string[]}
 */
const log_buffer = [];
/** Set when at least one line of the run was logged with notify = true. */
let notify_run = false;
/**
 * Banner of the game claimed in this run, shown with the report.
 * @type {string | undefined}
 */
let banner_url;

/**
 * Logs a message to the execution log and queues it for the end-of-run report.
 * Telegram receives the report every run, silently unless notify = true was logged.
 * Discord only receives the report when notify = true was logged.
 * @param {string} message
 * @param {boolean} [notify=false] mark this run as worth a push notification
 */
function log_all(message, notify = false) {
	Logger.log(message);
	log_buffer.push(message);
	if (notify) notify_run = true;
}
/**
 * Sends everything collected with log_all() as a single message.
 */
function sendLogs() {
	if (log_buffer.length === 0) return;
	const message = log_buffer.join("\n");
	const notify = notify_run;
	log_buffer.length = 0;
	notify_run = false;
	sendMessage(message, notify, banner_url);
}
/**
 * Merges the cookies from a Set-Cookie header into the saved ones, so a cookie
 * GOG didn't send again (such as the login) is kept.
 * @param {string} savedCookies
 * @param {string | string[] | undefined} setCookieHeader a string when GOG sets only one cookie
 * @returns {string | undefined} undefined when GOG didn't send any cookies
 */
function mergeCookies(savedCookies, setCookieHeader) {
	if (!setCookieHeader || setCookieHeader.length === 0) return undefined;
	const jar = new Map([["csrf", "true"]]);
	const headers = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
	const pairs = [...savedCookies.split(";"), ...headers.map((header) => header.split(";")[0])];
	pairs.forEach((pair) => {
		const separator = pair.indexOf("=");
		if (separator < 1) return;
		jar.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
	});
	return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}
/**
 * Fetches a url, trying again when there is no answer or GOG is overloaded (429 or 5xx).
 * @param {string} url
 * @param {GoogleAppsScript.URL_Fetch.URLFetchRequestOptions} options
 * @returns {GoogleAppsScript.URL_Fetch.HTTPResponse}
 */
function fetchWithRetry(url, options) {
	for (let attempt = 0; ; attempt++) {
		const is_last = attempt >= retry_delays_ms.length;
		try {
			const response = UrlFetchApp.fetch(url, options);
			const code = response.getResponseCode();
			if (is_last || (code !== 429 && code < 500)) return response;
			Logger.log(`${url} answered ${code}, trying again.`);
		} catch (error) {
			if (is_last) throw error;
			Logger.log(`${url} didn't answer, trying again: ${error}`);
		}
		Utilities.sleep(retry_delays_ms[attempt]);
	}
}
/**
 * Reads the running giveaway from the data GOG embeds in its homepage.
 * @param {string} html
 * @returns {{ title: string, banner: string | undefined } | undefined}
 */
function parseGiveaway(html) {
	const match = /<script id="gogcom-store-state" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
	if (!match) return undefined;
	const entries = Object.entries(JSON.parse(match[1])).map(([key, value]) => ({ path: key.split("?")[0], body: value?.body }));
	const page = entries.find(({ path }) => /\/v1\/pages\/[^/]+$/.test(path));
	const section = page?.body?.sections?.find((item) => item.sectionType === "GIVEAWAY_SECTION");
	if (!section) return undefined;
	const giveaway = entries.find(({ path }) => path.endsWith(`/sections/${section.sectionId}`))?.body?.properties;
	if (!giveaway?.product?.title) return undefined;
	if (Date.parse(giveaway.endDate) <= Date.now()) return undefined; // an old giveaway still on the page
	return { title: giveaway.product.title, banner: giveaway.product.coverHorizontal };
}
/**
 * Looks up the running giveaway. Never throws: its title and banner are only a nicety.
 * @returns {{ title: string, banner: string | undefined } | undefined}
 */
function lookUpGiveaway() {
	try {
		const response = fetchWithRetry(homepage_url, { headers: { "User-Agent": user_agent }, muteHttpExceptions: true });
		const giveaway = parseGiveaway(response.getContentText());
		if (giveaway) return giveaway;
		Logger.log("Couldn't find the giveaway on GOG's homepage.");
	} catch (error) {
		Logger.log("Couldn't look up the giveaway: " + error);
	}
	return undefined;
}
/**
 * Makes a request to claim url and logs the outcome.
 */
function fetchClaim() {
	/**
	 * @type {GoogleAppsScript.URL_Fetch.URLFetchRequestOptions}
	 */
	const options = {
		method: "get",
		headers: {
			Cookie: cookies,
			"User-Agent": user_agent,
		},
		muteHttpExceptions: true,
	};
	const response = fetchWithRetry(claim_url, options);
	let response_str = response.getContentText();
	let response_code = response.getResponseCode();
	let response_cookies = response.getAllHeaders()["Set-Cookie"];
	switch (response_code) {
		case 409:
			log_all("Already claimed.");
			break;
		case 404:
			log_all("No giveaway is present.");
			break;
		case 401:
			log_all("Got: `Unauthorized` response please reinput your tokens.", true);
			break;
		case 201: {
			const giveaway = lookUpGiveaway();
			banner_url = giveaway?.banner;
			log_all(`Claimed: ${giveaway?.title ?? "a game!"}`, true);
			toggleNewsletter();
			break;
		}
		default:
			log_all(`Got: \`Unexpected\` please report this issue at github repo\nCode: ${response_code}\nResponse: ${response_str.slice(0, 500)}`, true); // an error page can exceed Discord's 2000 character limit
			break;
	}
	// Any other answer may come with signed-out cookies, which would replace a working login.
	if (![201, 404, 409].includes(response_code)) return;
	let cookies_new = mergeCookies(cookies, response_cookies);
	if (!cookies_new) {
		log_all("Couldn't refresh cookies.");
		return;
	}
	script_properties.setProperty("cookie", cookies_new);
	log_all("Refreshed cookies successfully.");
}
/**
 * Returns true when discord is enabled and has a webhook url.
 * @returns {boolean}
 */
function isDiscordReady() {
	return Boolean(globalConfig.discord.enabled && webhook_url);
}
/**
 * Returns true when telegram is enabled and has both a token and a chat id.
 * @returns {boolean}
 */
function isTelegramReady() {
	return Boolean(globalConfig.telegram.enabled && telegram_token && telegram_chat_id);
}
/**
 * Sends a message to the enabled notification channels.
 * Telegram always receives it, silently (no sound) when notify is false.
 * Discord has no silent mode so it only receives it when notify is true.
 * Messages use Discord-style markdown; inline `code` spans are converted for Telegram.
 * @param {string} data
 * @param {boolean} [notify=true] whether the message should trigger a push notification
 * @param {string} [banner] url of an image to show with the message
 */
function sendMessage(data, notify = true, banner = undefined) {
	if (isDiscordReady() && notify) sendDiscordMessage(data, banner);
	if (isTelegramReady()) sendTelegramMessage(data, !notify, banner);
	return;
}
/**
 * Sends a message to discord webhook.
 * @param {string} data
 * @param {string} [banner] url of an image to show below the message
 */
function sendDiscordMessage(data, banner) {
	let payload = JSON.stringify({
		username: globalConfig.discord.username,
		avatar_url: globalConfig.discord.avatar_url,
		content: data,
		embeds: banner ? [{ image: { url: banner } }] : undefined,
	});
	/**
	 * @type {GoogleAppsScript.URL_Fetch.URLFetchRequestOptions}
	 */
	const options = {
		method: "post",
		contentType: "application/json",
		payload: payload,
		muteHttpExceptions: true,
	};
	const response = UrlFetchApp.fetch(webhook_url, options);
	if (response.getResponseCode() >= 400) {
		Logger.log("Discord request failed: " + response.getContentText());
	}
	return;
}
/**
 * Sends a message to a telegram chat via the bot api.
 * With a banner it is sent as a photo with a caption, or as plain text if telegram refuses the photo.
 * @param {string} data
 * @param {boolean} [silent=false] deliver without sound (telegram's disable_notification)
 * @param {string} [banner] url of an image to show above the message
 */
function sendTelegramMessage(data, silent = false, banner = undefined) {
	const telegram_url = `https://api.telegram.org/bot${telegram_token}/${banner ? "sendPhoto" : "sendMessage"}`;
	const text = toTelegramHtml(data);
	let payload = JSON.stringify({
		chat_id: telegram_chat_id,
		message_thread_id: telegram_thread_id ? Number(telegram_thread_id) : undefined,
		...(banner ? { photo: banner, caption: text } : { text: text, link_preview_options: { is_disabled: true } }),
		parse_mode: "HTML",
		disable_notification: silent,
	});
	/**
	 * @type {GoogleAppsScript.URL_Fetch.URLFetchRequestOptions}
	 */
	const options = {
		method: "post",
		contentType: "application/json",
		payload: payload,
		muteHttpExceptions: true,
	};
	const response = UrlFetchApp.fetch(telegram_url, options);
	if (response.getResponseCode() !== 200) {
		Logger.log("Telegram request failed: " + response.getContentText());
		if (banner) sendTelegramMessage(data, silent);
	}
	return;
}
/**
 * Escapes text for telegram's HTML parse mode, converts `code` spans and
 * trims to telegram's 4096 character message limit.
 * @param {string} data
 * @returns {string}
 */
function toTelegramHtml(data) {
	const max_length = 4096;
	let text = data.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
	text = text.replace(/`([^`\n]+)`/g, "<code>$1</code>");
	if (text.length > max_length) {
		text = text.slice(0, max_length - 1) + "…";
	}
	return text;
}
/**
 * Toggles newsletter subscription
 */
function toggleNewsletter() {
	const newsletter_urls = [
		"https://www.gog.com/account/save_newsletter_subscription/5353f0f4-3c06-11ee-b0fc-fa163ec9fc5f/0", // marketing
		"https://www.gog.com/account/save_newsletter_subscription/6c5a3004-18f1-11ea-92a9-00163e4e09cc/0", // wishlist
		"https://www.gog.com/account/save_newsletter_subscription/6c689b94-18f1-11ea-9c45-00163e4e09cc/0", // promotions and hot deals
		"https://www.gog.com/account/save_newsletter_subscription/6c6ab0f0-18f1-11ea-b12a-00163e4e09cc/0", // releases
	];
	// https://www.gog.com/account/switch_marketing_consent_switch was unreliable.
	/**
	 * @type {GoogleAppsScript.URL_Fetch.URLFetchRequest[]}
	 */
	const requests = newsletter_urls.map((url) => ({
		url: url,
		method: "post",
		muteHttpExceptions: true,
		headers: {
			cookie: cookies,
			"User-Agent": user_agent,
			Referer: "https://www.gog.com/en/account/settings/subscriptions",
			"Referrer-Policy": "strict-origin-when-cross-origin",
		},
	}));
	const responses = UrlFetchApp.fetchAll(requests);
	responses.forEach((response, index) => {
		if (response.getResponseCode() !== 200) log_all("There is a problem with newsletter subscription: " + index);
	});
	return;
}
/**
 * Sends a test notification to every enabled channel. Run this manually from the editor
 * to verify your webhook / telegram setup without waiting for a giveaway.
 * Shows the current giveaway's title and banner when there is one.
 */
function testNotification() {
	if (!isDiscordReady() && !isTelegramReady()) {
		Logger.log("No notification channel is ready, check globalConfig and your script properties.");
		return;
	}
	Logger.log("Sending test notification to: " + [isDiscordReady() && "discord", isTelegramReady() && "telegram"].filter(Boolean).join(", "));
	const giveaway = lookUpGiveaway();
	banner_url = giveaway?.banner;
	log_all(`Claimed: ${giveaway?.title ?? "a game!"} (this is a test message from \`testNotification\`)`, true);
	log_all("Refreshed cookies successfully. (test)");
	sendLogs();
	Logger.log("Done, check your chat.");
}
/**
 * Main function supposed to be run in triggers.
 */
function main() {
	if (globalConfig.discord.enabled && !isDiscordReady()) {
		log_all('Discord is enabled but the "webhook" script property is missing, skipping discord.');
	}
	if (globalConfig.telegram.enabled && !isTelegramReady()) {
		log_all('Telegram is enabled but the "telegram_token" or "telegram_chat_id" script property is missing, skipping telegram.');
	}
	if (!isDiscordReady() && !isTelegramReady()) {
		Logger.log("No notification channel is enabled, you will only see results in this log.");
	}

	try {
		if (!cookies) {
			log_all("You didn't specify cookies.", true);
			return;
		}
		fetchClaim();
	} catch (error) {
		log_all("Script failed: " + error, true);
		throw error;
	} finally {
		sendLogs();
	}
}
