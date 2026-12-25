<p align="center">
    <img src="assets/logo.svg" width="128" alt="GOG GDS logo">
</p>

<h1 align="center">
    GOG GDS
</h1>

<p align="center">
    <img src="https://img.shields.io/github/license/WiLuX-Source/gog-gds?style=flat-square" alt="">
    <img src="https://img.shields.io/github/stars/WiLuX-Source/gog-gds?style=flat-square" alt="">
</p>

> [!IMPORTANT]
>
> There is always a risk when using automation software.
>
> No one is responsible if anything happens to your account.

## Features

- [x] Auto Claim Freebies.
- [x] Unsubscribe newsletter.
- [x] Discord notifications.
- [x] Telegram notifications.

## Setup

1. Go to [Google Apps Script](https://script.google.com/home/start) and create a new project with your custom name.
2. Select the editor and paste the content inside `src/main.js`
3. At the top of the script edit `globalConfig` to switch notification channels on or off. Both can be enabled at once.

   Each run's log is sent as one message. Telegram receives it every day, silently unless a game was claimed, your cookies expired or something failed.
   Discord has no silent mode, so it only receives the message on those occasions.

   ```js
   const globalConfig = {
   	discord: {
   		enabled: false,
   		username: "GOG GDS",
   		avatar_url: undefined, // optional
   	},
   	telegram: {
   		enabled: true,
   	},
   };
   ```

4. Open "Project Settings" (gear icon on the left) and add the following "Script Properties":

   | Property             | Required          | Description                                                   |
   | -------------------- | ----------------- | ------------------------------------------------------------- |
   | `cookie`             | Yes               | Your GOG cookies (copied from a logged-in browser session).   |
   | `webhook`            | If discord is on  | Discord webhook URL.                                          |
   | `telegram_token`     | If telegram is on | Telegram bot token from [@BotFather](https://t.me/BotFather). |
   | `telegram_chat_id`   | If telegram is on | Telegram chat ID that should receive notifications.           |
   | `telegram_thread_id` | Optional          | Topic ID, only for groups with topics enabled (see below).    |

   **Telegram setup:** message [@BotFather](https://t.me/BotFather), run `/newbot` and copy the token into `telegram_token`.
   Add the bot to your group (or send it a message directly), then open `https://api.telegram.org/bot<TOKEN>/getUpdates` in your browser.
   Copy the `chat.id` value from the response into `telegram_chat_id`. Group and channel IDs are negative and start with `-100`.
   If your group uses topics, also set `telegram_thread_id` to the topic's ID. It is the number after the group ID in a topic link, e.g. `4` in `https://t.me/c/1234567890/4`.
5. Select "main" and click the "Run" button at the top.
   Grant the necessary permissions and confirm that the configuration is correct (Execution started > completed).
6. Click the trigger button on the left side and add a new trigger.
   Select the function to run: main
   Select the event source: Time-driven
   Select the type of time based trigger: Day timer
   Select the time of day: recommended to choose any off-peak time between 09:00 to 15:00.
