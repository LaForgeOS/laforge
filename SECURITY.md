# Security

La Forge runs AI models with real tools: the desktop app's Code can read and edit files and run shell commands on your computer, its browser can act on web pages, and Connections hold OAuth tokens for your accounts. Security reports matter here.

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately:

- through GitHub: **Security › Report a vulnerability** on this repository, or
- by email to ben@laforgeos.com.

Include what you found, how to reproduce it, and what an attacker could do with it. You'll get a reply within a few days. We'll agree on a disclosure date with you, and credit you in the release notes unless you'd rather not be named.

## In scope

- the web app, the desktop app (Electron) and its local hosts (files, shell, browser, own API keys);
- the backend functions in this repository (the model proxy, OAuth flows, MCP gateway, page reader);
- how prompts, tool calls and web pages can steer the agent (prompt injection that leads to an action the user didn't approve).

Your own API keys never belong in an issue, a log or a pull request. If you've exposed one, revoke it with the provider first.
