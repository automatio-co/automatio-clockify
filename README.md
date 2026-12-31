# Automatio for Clockify

An add-on for [Clockify](https://clockify.me). It turns your tracked time into a written report, or gives an AI agent something to look up on the web.

[Automatio](https://automatio.ai) is one AI agent for automation, coding and research, in one chat. You describe a job in plain words, and it brings back the finished result.

## Use it

1. Install the add-on in your Clockify workspace and open **Automatio** in the sidebar.
2. Connect your own Automatio account once. It is free to start with 1,000 credits and no card. Make an API key at https://automatio.ai/integrations?tab=api-keys with **Agent runs** ticked, limit the agent to **Web & SEO**, set a spend budget, and paste the key into the page.
3. Write what you want, or press one of the examples.
4. Tick **Send my tracked time with it** when the task is about your time. Choose the days and the project. **See what is sent** shows the exact list.
5. Press **Ask Automatio**. You can leave the page: the answer is there when you come back.

## What it reads and sends

- It reads your own finished time entries, with the names of project, client and task. It asks Clockify only for read permissions and changes nothing in Clockify.
- It sends your words, and that list when the box is ticked, to Automatio. The hours are added up by the add-on, not by the AI.
- It has no server. The page runs in your browser. Your Automatio key is kept in this browser, for your Clockify user only.
- Tasks and answers are kept in your Automatio account until you delete them there. [Privacy policy](https://automatio.ai/privacy)

## Develop

The add-on is the static folder `public`, on GitHub Pages. `npm test` runs the tests (Node 20 or newer, no packages needed).

Help: support@automatio.ai. Licence: MIT.
